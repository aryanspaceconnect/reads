import crypto from 'node:crypto';
import fs from 'node:fs';
import fsp from 'node:fs/promises';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import express, { type NextFunction, type Request, type Response } from 'express';
import { getApp, getApps, initializeApp } from 'firebase-admin/app';
import { getAuth } from 'firebase-admin/auth';
import {
  isValidResourceId,
  resolveConfinedPdfPath,
  sanitizeFileName,
  sanitizeOptionalAuthor,
  sanitizeTitle,
  validateBookPatchPayload,
  validatePdfBuffer,
  validatePreferencesPayload,
  MAX_PAGE_COUNT,
} from './src/utils/serverValidation.ts';
import { normalizeLookupQuery, performFreeLookup } from './server/lookupEngine.ts';
import {
  FirestoreRestError,
  fsCommitWrite,
  fsDeleteDoc,
  fsGetDoc,
  fsListDocs,
  type FirestoreConfig,
} from './server/firestoreRest.ts';
import {
  derivePasswordHash,
  issueArchiveSession,
  readArchiveState,
  resolveConfinedArchivePdfPath,
  revokeAllUserArchiveSessions,
  revokeArchiveSession,
  validateArchivePasswordFormat,
  verifyArchivePasswordAndUpdateLockout,
  verifyArchiveSession,
  writeArchiveState,
} from './server/archiveStore.ts';

const lookupRateMap = new Map<string, { count: number; resetAt: number }>();

function checkLookupRateLimit(key: string): boolean {
  const now = Date.now();
  const entry = lookupRateMap.get(key);
  if (!entry || entry.resetAt <= now) {
    lookupRateMap.set(key, { count: 1, resetAt: now + 60_000 });
    return true;
  }
  if (entry.count >= 40) return false;
  entry.count += 1;
  return true;
}

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);

const configPath = path.resolve(__dirname, 'firebase-applet-config.json');
const firebaseConfig = JSON.parse(fs.readFileSync(configPath, 'utf8')) as FirestoreConfig;

const adminApp = getApps().length
  ? getApp()
  : initializeApp({ projectId: firebaseConfig.projectId });
const adminAuth = getAuth(adminApp);

const DATA_ROOT = process.env.READS_DATA_DIR
  ? path.resolve(process.env.READS_DATA_DIR)
  : path.resolve(__dirname, '.data');

const PORT = Number(process.env.PORT || 3000);
const isProduction = process.env.NODE_ENV === 'production';

interface VerifiedUser {
  uid: string;
  email: string;
  displayName: string;
  idToken: string;
}

interface AuthedRequest extends Request {
  user?: VerifiedUser;
}

function decodeHeaderValue(raw: unknown): string {
  if (typeof raw !== 'string') return '';
  try {
    return decodeURIComponent(raw);
  } catch {
    return raw;
  }
}

const PROFILE_CACHE_TTL_MS = 10 * 60 * 1000;
const verifiedProfileUids = new Map<string, number>();

function isQuotaError(err: unknown): boolean {
  if (err instanceof FirestoreRestError) {
    return (
      err.status === 429 ||
      err.grpcStatus === 'RESOURCE_EXHAUSTED' ||
      /quota/i.test(err.message)
    );
  }
  return false;
}

async function ensureUserProfileDoc(user: VerifiedUser): Promise<void> {
  const now = Date.now();
  const cachedUntil = verifiedProfileUids.get(user.uid);
  if (cachedUntil && cachedUntil > now) return;

  const existing = await fsGetDoc(firebaseConfig, user.idToken, `users/${user.uid}`);
  if (existing) {
    if (verifiedProfileUids.size >= 500) verifiedProfileUids.clear();
    verifiedProfileUids.set(user.uid, now + PROFILE_CACHE_TTL_MS);
    return;
  }
  await fsCommitWrite(firebaseConfig, user.idToken, {
    docPath: `users/${user.uid}`,
    data: {
      uid: user.uid,
      displayName: user.displayName.slice(0, 120),
    },
    serverTimestampFields: ['createdAt', 'updatedAt'],
  });
  if (verifiedProfileUids.size >= 500) verifiedProfileUids.clear();
  verifiedProfileUids.set(user.uid, now + PROFILE_CACHE_TTL_MS);
}

async function requireAuth(req: AuthedRequest, res: Response, next: NextFunction): Promise<void> {
  res.setHeader('Cache-Control', 'private, no-store');
  res.setHeader('X-Content-Type-Options', 'nosniff');

  const authHeader = req.headers.authorization;
  if (!authHeader || !authHeader.startsWith('Bearer ')) {
    res.status(401).json({ error: 'Authentication required.' });
    return;
  }

  const idToken = authHeader.slice('Bearer '.length).trim();
  if (!idToken || idToken.length > 8192) {
    res.status(401).json({ error: 'Invalid authentication token.' });
    return;
  }

  try {
    const decoded = await adminAuth.verifyIdToken(idToken);
    if (!decoded.email_verified) {
      res.status(403).json({ error: 'A verified email account is required.' });
      return;
    }
    req.user = {
      uid: decoded.uid,
      email: decoded.email ?? '',
      displayName: decoded.name ?? (decoded.email ? decoded.email.split('@')[0] : 'Reader'),
      idToken,
    };
    next();
  } catch {
    res.status(401).json({ error: 'Invalid or expired session. Please sign in again.' });
  }
}

function handleApiError(res: Response, err: unknown, context = 'request'): void {
  if (err instanceof FirestoreRestError) {
    if (err.status === 401) {
      res.status(401).json({ error: 'Session expired. Please sign in again.' });
      return;
    }
    if (err.status === 403) {
      console.error(`[reads-server] 403 ${context}:`, err.message);
      res.status(403).json({ error: 'Access denied.' });
      return;
    }
    if (err.status === 404) {
      res.status(404).json({ error: 'Resource not found.' });
      return;
    }
    if (isQuotaError(err)) {
      console.error(`[reads-server] 429 ${context}:`, err.message);
      const isDailyQuota = /free daily|per day/i.test(err.message);
      res.status(429).json({
        error: isDailyQuota
          ? 'Cloud daily storage quota reached. Resets at midnight Pacific.'
          : 'Cloud storage limit reached right now. Please try again shortly.',
      });
      return;
    }
    if (err.status === 400) {
      console.error(`[reads-server] 400 ${context}:`, err.message);
      res.status(400).json({ error: 'Could not save this request to cloud storage.' });
      return;
    }
    if (err.status === 409) {
      console.error(`[reads-server] 409 ${context}:`, err.message);
      res.status(409).json({ error: 'Cloud record conflicted. Please retry.' });
      return;
    }
    if (err.status === 503) {
      console.error(`[reads-server] 503 ${context}:`, err.message);
      res.status(503).json({ error: 'Cloud storage is temporarily unavailable.' });
      return;
    }
    console.error(`[reads-server] ${err.status} ${context}:`, err.message);
    res.status(502).json({ error: 'Cloud storage request failed. Please try again.' });
    return;
  }

  const fsCode = (err as NodeJS.ErrnoException)?.code;
  if (fsCode === 'ENOSPC') {
    console.error(`[reads-server] ENOSPC ${context}:`, err instanceof Error ? err.message : String(err));
    res.status(507).json({ error: 'Server storage is full right now.' });
    return;
  }
  if (fsCode === 'EROFS' || fsCode === 'EACCES' || fsCode === 'EPERM') {
    console.error(`[reads-server] ${fsCode} ${context}:`, err instanceof Error ? err.message : String(err));
    res.status(500).json({ error: 'Server storage is not writable right now.' });
    return;
  }

  console.error(`[reads-server] error ${context}:`, err instanceof Error ? err.message : String(err));
  res.status(500).json({ error: 'Server error while processing request.' });
}

function mapBookResponse(id: string, data: Record<string, unknown>) {
  const bookmarksRaw = Array.isArray(data.bookmarks) ? data.bookmarks : [];
  const addedAt = typeof data.addedAt === 'number' ? data.addedAt : Date.now();
  const lastOpenedAt = typeof data.lastOpenedAt === 'number' ? data.lastOpenedAt : 0;
  return {
    id,
    title: typeof data.title === 'string' ? data.title : 'Untitled',
    author: typeof data.author === 'string' ? data.author : undefined,
    fileName: typeof data.fileName === 'string' ? data.fileName : 'document.pdf',
    fileSize: typeof data.fileSize === 'number' ? data.fileSize : 0,
    pageCount: typeof data.pageCount === 'number' ? data.pageCount : 1,
    currentPage: typeof data.currentPage === 'number' ? data.currentPage : 1,
    reflowOffset: typeof data.reflowOffset === 'number' ? data.reflowOffset : 0,
    addedAt,
    lastOpenedAt,
    bookmarks: bookmarksRaw
      .filter((p): p is number => typeof p === 'number' && Number.isInteger(p))
      .map((page) => ({ page, createdAt: addedAt })),
    isCloud: true,
  };
}

async function startServer() {
  const app = express();
  app.disable('x-powered-by');

  app.use((_req, res, next) => {
    res.setHeader('X-Content-Type-Options', 'nosniff');
    res.setHeader('Referrer-Policy', 'strict-origin-when-cross-origin');
    next();
  });

  app.get('/api/health', (_req, res) => {
    res.json({ ok: true });
  });

  // Verify token and ensure user profile doc exists in Firestore
  app.get('/api/auth/me', requireAuth, async (req: AuthedRequest, res) => {
    try {
      const user = req.user!;
      try {
        await ensureUserProfileDoc(user);
      } catch (err) {
        if (!isQuotaError(err)) throw err;
        console.error('[reads-server] 429 GET /api/auth/me profile init:', err instanceof Error ? err.message : String(err));
      }
      res.json({
        uid: user.uid,
        displayName: user.displayName,
        email: user.email,
      });
    } catch (err) {
      handleApiError(res, err, 'GET /api/auth/me');
    }
  });

  // List authenticated user's active (non-archived) cloud books
  app.get('/api/books', requireAuth, async (req: AuthedRequest, res) => {
    try {
      const user = req.user!;
      const [docs, archiveState] = await Promise.all([
        fsListDocs(firebaseConfig, user.idToken, `users/${user.uid}/books`, 100),
        readArchiveState(DATA_ROOT, user.uid),
      ]);
      const archivedSet = new Set(archiveState.archivedIds);
      const books = docs
        .filter((d) => !archivedSet.has(d.id))
        .map((d) => mapBookResponse(d.id, d.data));
      res.json({ books });
    } catch (err) {
      handleApiError(res, err, 'GET /api/books');
    }
  });

  // Upload a PDF binary securely to server storage + record metadata in Firestore
  app.post(
    '/api/books',
    requireAuth,
    express.raw({
      type: ['application/pdf', 'application/octet-stream'],
      limit: '26mb',
    }),
    async (req: AuthedRequest, res) => {
      const user = req.user!;
      const body = req.body as Buffer;
      const pdfCheck = validatePdfBuffer(body);
      if (!pdfCheck.ok) {
        res.status(400).json({ error: pdfCheck.error });
        return;
      }

      const rawName = decodeHeaderValue(req.headers['x-book-filename']);
      const fileName = sanitizeFileName(rawName || 'document.pdf');
      const title = sanitizeTitle(decodeHeaderValue(req.headers['x-book-title']), fileName);
      const author = sanitizeOptionalAuthor(decodeHeaderValue(req.headers['x-book-author']));
      const pageCountRaw = Number(req.headers['x-book-page-count']);
      const pageCount =
        Number.isInteger(pageCountRaw) && pageCountRaw >= 1 && pageCountRaw <= MAX_PAGE_COUNT
          ? pageCountRaw
          : 1;

      const bookId = `b_${Date.now()}_${crypto.randomBytes(6).toString('hex')}`;
      let targetPath = '';
      let tmpPath = '';

      try {
        await ensureUserProfileDoc(user);
        targetPath = resolveConfinedPdfPath(DATA_ROOT, user.uid, bookId);
        await fsp.mkdir(path.dirname(targetPath), { recursive: true, mode: 0o700 });
        tmpPath = `${targetPath}.${crypto.randomBytes(4).toString('hex')}.tmp`;
        await fsp.writeFile(tmpPath, body, { mode: 0o600 });
        await fsp.rename(tmpPath, targetPath);
        tmpPath = '';

        const metadata: Record<string, unknown> = {
          ownerId: user.uid,
          title,
          fileName,
          fileSize: body.byteLength,
          sha256: pdfCheck.sha256,
          pageCount,
          currentPage: 1,
          reflowOffset: 0,
          bookmarks: [],
        };
        if (author) {
          metadata.author = author;
        }

        await fsCommitWrite(firebaseConfig, user.idToken, {
          docPath: `users/${user.uid}/books/${bookId}`,
          data: metadata,
          serverTimestampFields: ['addedAt', 'lastOpenedAt', 'updatedAt'],
        });

        const now = Date.now();
        res.status(201).json({
          book: mapBookResponse(bookId, {
            ...metadata,
            addedAt: now,
            lastOpenedAt: now,
          }),
        });
      } catch (err) {
        if (tmpPath) await fsp.unlink(tmpPath).catch(() => undefined);
        if (targetPath) await fsp.unlink(targetPath).catch(() => undefined);
        handleApiError(res, err, 'POST /api/books');
      }
    }
  );

  // Stream a user's stored PDF binary after verifying ownership and integrity
  app.get('/api/books/:id/file', requireAuth, async (req: AuthedRequest, res) => {
    try {
      const user = req.user!;
      const bookId = String(req.params.id ?? '');
      if (!isValidResourceId(bookId)) {
        res.status(400).json({ error: 'Invalid book ID.' });
        return;
      }

      const doc = await fsGetDoc(firebaseConfig, user.idToken, `users/${user.uid}/books/${bookId}`);
      if (!doc || doc.data.ownerId !== user.uid) {
        res.status(404).json({ error: 'Book not found.' });
        return;
      }

      const archiveState = await readArchiveState(DATA_ROOT, user.uid);
      if (archiveState.archivedIds.includes(bookId)) {
        res.status(403).json({ error: 'This book is locked in Archive.' });
        return;
      }

      const filePath = resolveConfinedPdfPath(DATA_ROOT, user.uid, bookId);
      const stat = await fsp.stat(filePath).catch(() => null);
      if (!stat || !stat.isFile()) {
        res.status(404).json({ error: 'Stored PDF file not found.' });
        return;
      }

      const safeDownloadName = sanitizeFileName(String(doc.data.fileName ?? 'document.pdf')).replace(/"/g, '');
      res.setHeader('Content-Type', 'application/pdf');
      res.setHeader('Content-Length', String(stat.size));
      res.setHeader('Content-Disposition', `inline; filename="${safeDownloadName}"`);
      res.setHeader('X-Content-Type-Options', 'nosniff');
      res.setHeader('Cache-Control', 'private, no-store');

      const stream = fs.createReadStream(filePath);
      stream.on('error', () => {
        if (!res.headersSent) res.status(500).json({ error: 'Failed to read stored PDF.' });
        else res.end();
      });
      stream.pipe(res);
    } catch (err) {
      handleApiError(res, err);
    }
  });

  // Update reading progress, bookmarks, opened time, or metadata
  app.patch('/api/books/:id', requireAuth, express.json({ limit: '64kb' }), async (req: AuthedRequest, res) => {
    try {
      const user = req.user!;
      const bookId = String(req.params.id ?? '');
      if (!isValidResourceId(bookId)) {
        res.status(400).json({ error: 'Invalid book ID.' });
        return;
      }

      const doc = await fsGetDoc(firebaseConfig, user.idToken, `users/${user.uid}/books/${bookId}`);
      if (!doc || doc.data.ownerId !== user.uid) {
        res.status(404).json({ error: 'Book not found.' });
        return;
      }

      const archiveState = await readArchiveState(DATA_ROOT, user.uid);
      if (
        archiveState.archivedIds.includes(bookId) &&
        !verifyArchiveSession(user.uid, req.headers['x-archive-token'])
      ) {
        res.status(403).json({ error: 'Unlock Archive to modify this book.' });
        return;
      }

      const pageCount = typeof doc.data.pageCount === 'number' ? doc.data.pageCount : 1;
      const checked = validateBookPatchPayload(req.body, pageCount);
      if (!checked.ok) {
        res.status(400).json({ error: checked.error });
        return;
      }

      const { action, fields } = checked.patch;
      const updateMaskFields: string[] = [];
      const serverTimestampFields: string[] = ['updatedAt'];

      if (action === 'progress') {
        updateMaskFields.push('currentPage', 'reflowOffset');
        serverTimestampFields.push('lastOpenedAt');
      } else if (action === 'bookmarks') {
        updateMaskFields.push('bookmarks');
      } else if (action === 'opened') {
        serverTimestampFields.push('lastOpenedAt');
      } else if (action === 'metadata') {
        if ('title' in fields) updateMaskFields.push('title');
        if ('author' in fields) updateMaskFields.push('author');
      }

      await fsCommitWrite(firebaseConfig, user.idToken, {
        docPath: `users/${user.uid}/books/${bookId}`,
        data: fields,
        updateMaskFields,
        serverTimestampFields,
      });

      res.json({ ok: true });
    } catch (err) {
      handleApiError(res, err);
    }
  });

  // Delete book metadata and server PDF file
  app.delete('/api/books/:id', requireAuth, async (req: AuthedRequest, res) => {
    try {
      const user = req.user!;
      const bookId = String(req.params.id ?? '');
      if (!isValidResourceId(bookId)) {
        res.status(400).json({ error: 'Invalid book ID.' });
        return;
      }

      const doc = await fsGetDoc(firebaseConfig, user.idToken, `users/${user.uid}/books/${bookId}`);
      if (!doc || doc.data.ownerId !== user.uid) {
        res.status(404).json({ error: 'Book not found.' });
        return;
      }

      const archiveState = await readArchiveState(DATA_ROOT, user.uid);
      const isArchived = archiveState.archivedIds.includes(bookId);
      if (isArchived && !verifyArchiveSession(user.uid, req.headers['x-archive-token'])) {
        res.status(403).json({ error: 'Unlock Archive to delete this book.' });
        return;
      }

      await fsDeleteDoc(firebaseConfig, user.idToken, `users/${user.uid}/books/${bookId}`);
      const activePath = resolveConfinedPdfPath(DATA_ROOT, user.uid, bookId);
      const archivePath = resolveConfinedArchivePdfPath(DATA_ROOT, user.uid, bookId);
      await fsp.unlink(activePath).catch(() => undefined);
      await fsp.unlink(archivePath).catch(() => undefined);

      if (isArchived) {
        await writeArchiveState(DATA_ROOT, user.uid, {
          ...archiveState,
          archivedIds: archiveState.archivedIds.filter((id) => id !== bookId),
        });
      }

      res.json({ ok: true });
    } catch (err) {
      handleApiError(res, err);
    }
  });

  // Get synced reading preferences
  app.get('/api/preferences', requireAuth, async (req: AuthedRequest, res) => {
    try {
      const user = req.user!;
      const doc = await fsGetDoc(firebaseConfig, user.idToken, `users/${user.uid}/preferences/reader`);
      if (!doc) {
        res.json({ preferences: null });
        return;
      }
      const { ownerId: _o, updatedAt: _u, ...prefs } = doc.data;
      res.json({ preferences: prefs });
    } catch (err) {
      handleApiError(res, err);
    }
  });

  // Save synced reading preferences
  app.put('/api/preferences', requireAuth, express.json({ limit: '16kb' }), async (req: AuthedRequest, res) => {
    try {
      const user = req.user!;
      const checked = validatePreferencesPayload(req.body);
      if (!checked.ok) {
        res.status(400).json({ error: checked.error });
        return;
      }
      await ensureUserProfileDoc(user);
      await fsCommitWrite(firebaseConfig, user.idToken, {
        docPath: `users/${user.uid}/preferences/reader`,
        data: {
          ownerId: user.uid,
          ...checked.prefs,
        },
        serverTimestampFields: ['updatedAt'],
      });
      res.json({ ok: true });
    } catch (err) {
      handleApiError(res, err);
    }
  });

  // --- Password-Protected Server Archive (zero backdoor) ---

  app.get('/api/archive/status', requireAuth, async (req: AuthedRequest, res) => {
    try {
      const user = req.user!;
      const state = await readArchiveState(DATA_ROOT, user.uid);
      const unlocked = verifyArchiveSession(user.uid, req.headers['x-archive-token']);
      res.json({
        configured: Boolean(state.passwordHash && state.passwordSalt),
        unlocked,
        count: state.archivedIds.length,
      });
    } catch (err) {
      handleApiError(res, err);
    }
  });

  app.post('/api/archive/setup', requireAuth, express.json({ limit: '8kb' }), async (req: AuthedRequest, res) => {
    try {
      const user = req.user!;
      const state = await readArchiveState(DATA_ROOT, user.uid);
      if (state.passwordHash && state.passwordSalt) {
        res.status(409).json({ error: 'Archive password is already set.' });
        return;
      }
      const checked = validateArchivePasswordFormat(req.body?.password);
      if (!checked.ok) {
        res.status(400).json({ error: checked.error });
        return;
      }
      const salt = crypto.randomBytes(16).toString('hex');
      const hash = await derivePasswordHash(checked.value, salt);
      await writeArchiveState(DATA_ROOT, user.uid, {
        ...state,
        passwordSalt: salt,
        passwordHash: hash,
        failedAttempts: 0,
        lockedUntil: 0,
      });
      const archiveToken = issueArchiveSession(user.uid);
      res.status(201).json({ archiveToken });
    } catch (err) {
      handleApiError(res, err);
    }
  });

  app.post('/api/archive/unlock', requireAuth, express.json({ limit: '8kb' }), async (req: AuthedRequest, res) => {
    try {
      const user = req.user!;
      const password = typeof req.body?.password === 'string' ? req.body.password : '';
      if (!password) {
        res.status(400).json({ error: 'Enter your archive password.' });
        return;
      }
      const result = await verifyArchivePasswordAndUpdateLockout(DATA_ROOT, user.uid, password);
      if (!result.ok) {
        res.status(result.status).json({ error: result.error, retryAfterSec: result.retryAfterSec });
        return;
      }
      const archiveToken = issueArchiveSession(user.uid);
      res.json({ archiveToken });
    } catch (err) {
      handleApiError(res, err);
    }
  });

  app.post('/api/archive/lock', requireAuth, (req: AuthedRequest, res) => {
    const user = req.user!;
    revokeArchiveSession(user.uid, req.headers['x-archive-token']);
    res.json({ ok: true });
  });

  app.post('/api/archive/password', requireAuth, express.json({ limit: '8kb' }), async (req: AuthedRequest, res) => {
    try {
      const user = req.user!;
      const currentPassword = typeof req.body?.currentPassword === 'string' ? req.body.currentPassword : '';
      const verified = await verifyArchivePasswordAndUpdateLockout(DATA_ROOT, user.uid, currentPassword);
      if (!verified.ok) {
        res.status(verified.status).json({ error: verified.error, retryAfterSec: verified.retryAfterSec });
        return;
      }
      const checked = validateArchivePasswordFormat(req.body?.newPassword);
      if (!checked.ok) {
        res.status(400).json({ error: checked.error });
        return;
      }
      const state = await readArchiveState(DATA_ROOT, user.uid);
      const salt = crypto.randomBytes(16).toString('hex');
      const hash = await derivePasswordHash(checked.value, salt);
      await writeArchiveState(DATA_ROOT, user.uid, {
        ...state,
        passwordSalt: salt,
        passwordHash: hash,
        failedAttempts: 0,
        lockedUntil: 0,
      });
      revokeAllUserArchiveSessions(user.uid);
      const archiveToken = issueArchiveSession(user.uid);
      res.json({ archiveToken });
    } catch (err) {
      handleApiError(res, err);
    }
  });

  // List archived books (strictly requires verified unlocked archive token)
  app.get('/api/archive/books', requireAuth, async (req: AuthedRequest, res) => {
    try {
      const user = req.user!;
      if (!verifyArchiveSession(user.uid, req.headers['x-archive-token'])) {
        res.status(403).json({ error: 'Archive is locked.' });
        return;
      }
      const [docs, state] = await Promise.all([
        fsListDocs(firebaseConfig, user.idToken, `users/${user.uid}/books`, 100),
        readArchiveState(DATA_ROOT, user.uid),
      ]);
      const archivedSet = new Set(state.archivedIds);
      const books = docs
        .filter((d) => archivedSet.has(d.id))
        .map((d) => ({ ...mapBookResponse(d.id, d.data), isArchived: true }));
      res.json({ books });
    } catch (err) {
      handleApiError(res, err);
    }
  });

  // Move an active cloud book into the locked server Archive (moves binary into /archive/)
  app.post('/api/archive/books/:id', requireAuth, async (req: AuthedRequest, res) => {
    try {
      const user = req.user!;
      const bookId = String(req.params.id ?? '');
      if (!isValidResourceId(bookId)) {
        res.status(400).json({ error: 'Invalid book ID.' });
        return;
      }
      const state = await readArchiveState(DATA_ROOT, user.uid);
      if (!state.passwordHash || !state.passwordSalt) {
        res.status(409).json({ error: 'Set an archive password first.' });
        return;
      }
      if (!verifyArchiveSession(user.uid, req.headers['x-archive-token'])) {
        res.status(403).json({ error: 'Unlock Archive before moving books.' });
        return;
      }
      const doc = await fsGetDoc(firebaseConfig, user.idToken, `users/${user.uid}/books/${bookId}`);
      if (!doc || doc.data.ownerId !== user.uid) {
        res.status(404).json({ error: 'Book not found.' });
        return;
      }

      const activePath = resolveConfinedPdfPath(DATA_ROOT, user.uid, bookId);
      const archivePath = resolveConfinedArchivePdfPath(DATA_ROOT, user.uid, bookId);
      await fsp.mkdir(path.dirname(archivePath), { recursive: true, mode: 0o700 });

      const activeExists = await fsp.stat(activePath).then((s) => s.isFile()).catch(() => false);
      if (activeExists) {
        await fsp.rename(activePath, archivePath);
      }

      if (!state.archivedIds.includes(bookId)) {
        await writeArchiveState(DATA_ROOT, user.uid, {
          ...state,
          archivedIds: [...state.archivedIds, bookId],
        });
      }
      res.json({ ok: true });
    } catch (err) {
      handleApiError(res, err);
    }
  });

  // Restore an archived book back to the regular library
  app.post('/api/archive/restore/:id', requireAuth, async (req: AuthedRequest, res) => {
    try {
      const user = req.user!;
      if (!verifyArchiveSession(user.uid, req.headers['x-archive-token'])) {
        res.status(403).json({ error: 'Archive is locked.' });
        return;
      }
      const bookId = String(req.params.id ?? '');
      if (!isValidResourceId(bookId)) {
        res.status(400).json({ error: 'Invalid book ID.' });
        return;
      }
      const state = await readArchiveState(DATA_ROOT, user.uid);
      if (!state.archivedIds.includes(bookId)) {
        res.status(404).json({ error: 'Archived book not found.' });
        return;
      }

      const activePath = resolveConfinedPdfPath(DATA_ROOT, user.uid, bookId);
      const archivePath = resolveConfinedArchivePdfPath(DATA_ROOT, user.uid, bookId);
      await fsp.mkdir(path.dirname(activePath), { recursive: true, mode: 0o700 });

      const archivedExists = await fsp.stat(archivePath).then((s) => s.isFile()).catch(() => false);
      if (archivedExists) {
        await fsp.rename(archivePath, activePath);
      }

      await writeArchiveState(DATA_ROOT, user.uid, {
        ...state,
        archivedIds: state.archivedIds.filter((id) => id !== bookId),
      });
      res.json({ ok: true });
    } catch (err) {
      handleApiError(res, err);
    }
  });

  // Stream an archived PDF binary ONLY when archive session token is verified
  app.get('/api/archive/books/:id/file', requireAuth, async (req: AuthedRequest, res) => {
    try {
      const user = req.user!;
      if (!verifyArchiveSession(user.uid, req.headers['x-archive-token'])) {
        res.status(403).json({ error: 'Archive is locked.' });
        return;
      }
      const bookId = String(req.params.id ?? '');
      if (!isValidResourceId(bookId)) {
        res.status(400).json({ error: 'Invalid book ID.' });
        return;
      }
      const state = await readArchiveState(DATA_ROOT, user.uid);
      if (!state.archivedIds.includes(bookId)) {
        res.status(404).json({ error: 'Archived book not found.' });
        return;
      }
      const doc = await fsGetDoc(firebaseConfig, user.idToken, `users/${user.uid}/books/${bookId}`);
      if (!doc || doc.data.ownerId !== user.uid) {
        res.status(404).json({ error: 'Archived book not found.' });
        return;
      }
      const archivePath = resolveConfinedArchivePdfPath(DATA_ROOT, user.uid, bookId);
      const stat = await fsp.stat(archivePath).catch(() => null);
      if (!stat || !stat.isFile()) {
        res.status(404).json({ error: 'Archived PDF file not found.' });
        return;
      }
      const safeDownloadName = sanitizeFileName(String(doc.data.fileName ?? 'document.pdf')).replace(/"/g, '');
      res.setHeader('Content-Type', 'application/pdf');
      res.setHeader('Content-Length', String(stat.size));
      res.setHeader('Content-Disposition', `inline; filename="${safeDownloadName}"`);
      res.setHeader('X-Content-Type-Options', 'nosniff');
      res.setHeader('Cache-Control', 'private, no-store');

      const stream = fs.createReadStream(archivePath);
      stream.on('error', () => {
        if (!res.headersSent) res.status(500).json({ error: 'Failed to read archived PDF.' });
        else res.end();
      });
      stream.pipe(res);
    } catch (err) {
      handleApiError(res, err);
    }
  });

  // --- Minimal Phrase Lookup (zero-API-key: Dictionary, Wikipedia, DuckDuckGo) ---
  app.post('/api/lookup', express.json({ limit: '8kb' }), async (req, res) => {
    const rateKey = String(req.headers['x-forwarded-for'] || req.socket.remoteAddress || 'anon').split(',')[0].trim();
    if (!checkLookupRateLimit(rateKey)) {
      res.status(429).json({ error: 'Too many lookups. Wait a moment.' });
      return;
    }

    const query = normalizeLookupQuery(req.body?.query);
    if (!query) {
      res.status(400).json({ error: 'Select a word or phrase to look up.' });
      return;
    }

    try {
      const result = await performFreeLookup(query);
      res.json(result);
    } catch (err) {
      console.error('[reads-server] lookup error:', err instanceof Error ? err.message : String(err));
      res.status(502).json({ error: 'Search lookup failed. Please try again.' });
    }
  });

  // Handle unknown /api routes with JSON 404
  app.use('/api', (_req, res) => {
    res.status(404).json({ error: 'Not found.' });
  });

  // Return clean JSON errors for Express body-parser failures (e.g., 413 payload too large, 400 malformed JSON)
  app.use((err: unknown, req: Request, res: Response, next: NextFunction) => {
    if (!req.path.startsWith('/api')) {
      next(err);
      return;
    }
    const typed = err as { type?: string; status?: number; message?: string };
    if (typed?.type === 'entity.too.large' || typed?.status === 413) {
      res.status(413).json({ error: 'PDF exceeds the 25 MB upload limit.' });
      return;
    }
    if (typed?.type === 'entity.parse.failed' || typed?.status === 400) {
      res.status(400).json({ error: 'Invalid request payload.' });
      return;
    }
    console.error(`[reads-server] middleware error ${req.method} ${req.path}:`, typed?.message || String(err));
    if (!res.headersSent) {
      res.status(500).json({ error: 'Server error while processing request.' });
    }
  });

  // Mount Vite middleware in dev, static dist in production
  if (!isProduction) {
    const { createServer: createViteServer } = await import('vite');
    const vite = await createViteServer({
      server: { middlewareMode: true },
      appType: 'spa',
    });
    app.use(vite.middlewares);
  } else {
    const distDir = path.resolve(__dirname, 'dist');
    app.use(express.static(distDir));
    app.get('*', (_req, res) => {
      res.sendFile(path.join(distDir, 'index.html'));
    });
  }

  app.listen(PORT, '0.0.0.0', () => {
    console.log(`reads server listening on http://localhost:${PORT}`);
  });
}

startServer().catch((err) => {
  console.error('Failed to start reads server:', err);
  process.exit(1);
});
