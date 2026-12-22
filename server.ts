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
} from './src/utils/serverValidation';
import {
  FirestoreRestError,
  fsCommitWrite,
  fsDeleteDoc,
  fsGetDoc,
  fsListDocs,
  type FirestoreConfig,
} from './server/firestoreRest';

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

async function ensureUserProfileDoc(user: VerifiedUser): Promise<void> {
  const existing = await fsGetDoc(firebaseConfig, user.idToken, `users/${user.uid}`);
  if (existing) return;
  await fsCommitWrite(firebaseConfig, user.idToken, {
    docPath: `users/${user.uid}`,
    data: {
      uid: user.uid,
      displayName: user.displayName.slice(0, 120),
    },
    serverTimestampFields: ['createdAt', 'updatedAt'],
  });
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

function handleApiError(res: Response, err: unknown): void {
  if (err instanceof FirestoreRestError) {
    if (err.status === 401) {
      res.status(401).json({ error: 'Session expired. Please sign in again.' });
      return;
    }
    if (err.status === 403) {
      res.status(403).json({ error: 'Access denied.' });
      return;
    }
    if (err.status === 404) {
      res.status(404).json({ error: 'Resource not found.' });
      return;
    }
  }
  console.error('[reads-server] error:', err instanceof Error ? err.message : String(err));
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
      await ensureUserProfileDoc(user);
      res.json({
        uid: user.uid,
        displayName: user.displayName,
        email: user.email,
      });
    } catch (err) {
      handleApiError(res, err);
    }
  });

  // List authenticated user's cloud books
  app.get('/api/books', requireAuth, async (req: AuthedRequest, res) => {
    try {
      const user = req.user!;
      await ensureUserProfileDoc(user);
      const docs = await fsListDocs(firebaseConfig, user.idToken, `users/${user.uid}/books`, 100);
      const books = docs.map((d) => mapBookResponse(d.id, d.data));
      res.json({ books });
    } catch (err) {
      handleApiError(res, err);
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

        const saved = await fsGetDoc(firebaseConfig, user.idToken, `users/${user.uid}/books/${bookId}`);
        res.status(201).json({
          book: saved ? mapBookResponse(saved.id, saved.data) : mapBookResponse(bookId, metadata),
        });
      } catch (err) {
        if (tmpPath) await fsp.unlink(tmpPath).catch(() => undefined);
        if (targetPath) await fsp.unlink(targetPath).catch(() => undefined);
        handleApiError(res, err);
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

      await fsDeleteDoc(firebaseConfig, user.idToken, `users/${user.uid}/books/${bookId}`);
      const filePath = resolveConfinedPdfPath(DATA_ROOT, user.uid, bookId);
      await fsp.unlink(filePath).catch(() => undefined);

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

  // Handle unknown /api routes with JSON 404
  app.use('/api', (_req, res) => {
    res.status(404).json({ error: 'Not found.' });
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
