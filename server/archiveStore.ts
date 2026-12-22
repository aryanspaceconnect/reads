import crypto from 'node:crypto';
import fsp from 'node:fs/promises';
import path from 'node:path';
import { hashUidForPath, isValidResourceId } from '../src/utils/serverValidation.ts';

const SCRYPT_KEYLEN = 64;
const SESSION_TTL_MS = 15 * 60 * 1000; // 15 minutes
const LOCKOUT_AFTER_FIRST = 5;
const LOCKOUT_FIRST_MS = 60 * 1000;
const LOCKOUT_AFTER_SECOND = 10;
const LOCKOUT_SECOND_MS = 5 * 60 * 1000;

export interface ArchiveState {
  /** Salted scrypt password hash: null until user sets password */
  passwordSalt: string | null;
  passwordHash: string | null;
  /** Book IDs strictly hidden behind the archive password */
  archivedIds: string[];
  failedAttempts: number;
  lockedUntil: number;
}

interface ArchiveSession {
  uid: string;
  tokenHash: string;
  expiresAt: number;
}

// In-memory unlock sessions (revoked on lock, password change, or server restart)
const sessions = new Map<string, ArchiveSession>();

function hashSessionToken(token: string): string {
  return crypto.createHash('sha256').update(token).digest('hex');
}

function getUserDir(dataRoot: string, uid: string): string {
  if (!isValidResourceId(uid)) {
    throw new Error('Invalid user identifier');
  }
  const baseDir = path.resolve(dataRoot);
  const userDir = path.resolve(baseDir, 'users', hashUidForPath(uid));
  if (!userDir.startsWith(baseDir + path.sep)) {
    throw new Error('Resolved user directory escapes storage root');
  }
  return userDir;
}

export function getArchiveStatePath(dataRoot: string, uid: string): string {
  const userDir = getUserDir(dataRoot, uid);
  return path.resolve(userDir, 'archive-state.json');
}

export function resolveConfinedArchivePdfPath(dataRoot: string, uid: string, bookId: string): string {
  if (!isValidResourceId(uid) || !isValidResourceId(bookId)) {
    throw new Error('Invalid identifier');
  }
  const userDir = getUserDir(dataRoot, uid);
  const archiveDir = path.resolve(userDir, 'archive');
  if (!archiveDir.startsWith(userDir + path.sep)) {
    throw new Error('Archive directory escapes user directory');
  }
  const filePath = path.resolve(archiveDir, `${bookId}.pdf`);
  if (!filePath.startsWith(archiveDir + path.sep)) {
    throw new Error('Archive file path escapes archive directory');
  }
  return filePath;
}

export async function derivePasswordHash(password: string, saltHex: string): Promise<string> {
  const salt = Buffer.from(saltHex, 'hex');
  return new Promise((resolve, reject) => {
    crypto.scrypt(password, salt, SCRYPT_KEYLEN, { N: 16384, r: 8, p: 1 }, (err, key) => {
      if (err) reject(err);
      else resolve(key.toString('hex'));
    });
  });
}

export function constantTimeEqualHex(a: string, b: string): boolean {
  if (a.length !== b.length || a.length === 0) return false;
  const bufA = Buffer.from(a, 'hex');
  const bufB = Buffer.from(b, 'hex');
  if (bufA.length !== bufB.length) return false;
  return crypto.timingSafeEqual(bufA, bufB);
}

export async function readArchiveState(dataRoot: string, uid: string): Promise<ArchiveState> {
  const filePath = getArchiveStatePath(dataRoot, uid);
  try {
    const raw = await fsp.readFile(filePath, 'utf8');
    const parsed = JSON.parse(raw) as Partial<ArchiveState>;
    return {
      passwordSalt: typeof parsed.passwordSalt === 'string' ? parsed.passwordSalt : null,
      passwordHash: typeof parsed.passwordHash === 'string' ? parsed.passwordHash : null,
      archivedIds: Array.isArray(parsed.archivedIds)
        ? parsed.archivedIds.filter((id): id is string => typeof id === 'string' && isValidResourceId(id))
        : [],
      failedAttempts: typeof parsed.failedAttempts === 'number' ? parsed.failedAttempts : 0,
      lockedUntil: typeof parsed.lockedUntil === 'number' ? parsed.lockedUntil : 0,
    };
  } catch (err) {
    if ((err as NodeJS.ErrnoException)?.code === 'ENOENT') {
      return {
        passwordSalt: null,
        passwordHash: null,
        archivedIds: [],
        failedAttempts: 0,
        lockedUntil: 0,
      };
    }
    throw err;
  }
}

export async function writeArchiveState(dataRoot: string, uid: string, state: ArchiveState): Promise<void> {
  const filePath = getArchiveStatePath(dataRoot, uid);
  await fsp.mkdir(path.dirname(filePath), { recursive: true, mode: 0o700 });
  const tmpPath = `${filePath}.${crypto.randomBytes(4).toString('hex')}.tmp`;
  await fsp.writeFile(tmpPath, JSON.stringify(state, null, 2), { mode: 0o600 });
  await fsp.rename(tmpPath, filePath);
}

export function issueArchiveSession(uid: string): string {
  const now = Date.now();
  // Clean expired sessions opportunistically
  for (const [k, s] of sessions.entries()) {
    if (s.expiresAt <= now) sessions.delete(k);
  }
  const token = crypto.randomBytes(32).toString('base64url');
  const tokenHash = hashSessionToken(token);
  sessions.set(tokenHash, {
    uid,
    tokenHash,
    expiresAt: now + SESSION_TTL_MS,
  });
  return token;
}

export function verifyArchiveSession(uid: string, rawToken: unknown): boolean {
  if (typeof rawToken !== 'string' || rawToken.length < 20 || rawToken.length > 256) {
    return false;
  }
  const tokenHash = hashSessionToken(rawToken);
  const session = sessions.get(tokenHash);
  if (!session) return false;
  if (session.expiresAt <= Date.now()) {
    sessions.delete(tokenHash);
    return false;
  }
  if (session.uid !== uid) return false;
  // Refresh sliding TTL while actively used
  session.expiresAt = Date.now() + SESSION_TTL_MS;
  return true;
}

export function revokeArchiveSession(uid: string, rawToken?: unknown): void {
  if (typeof rawToken === 'string' && rawToken.length > 0) {
    const tokenHash = hashSessionToken(rawToken);
    const existing = sessions.get(tokenHash);
    if (existing && existing.uid === uid) {
      sessions.delete(tokenHash);
    }
    return;
  }
  for (const [k, s] of sessions.entries()) {
    if (s.uid === uid) sessions.delete(k);
  }
}

export function revokeAllUserArchiveSessions(uid: string): void {
  for (const [k, s] of sessions.entries()) {
    if (s.uid === uid) sessions.delete(k);
  }
}

export function validateArchivePasswordFormat(password: unknown): { ok: true; value: string } | { ok: false; error: string } {
  if (typeof password !== 'string') {
    return { ok: false, error: 'Password must be text.' };
  }
  if (password.length < 6) {
    return { ok: false, error: 'Use at least 6 characters.' };
  }
  if (password.length > 128) {
    return { ok: false, error: 'Password is too long.' };
  }
  return { ok: true, value: password };
}

export async function verifyArchivePasswordAndUpdateLockout(
  dataRoot: string,
  uid: string,
  password: string
): Promise<{ ok: true } | { ok: false; status: number; error: string; retryAfterSec?: number }> {
  const state = await readArchiveState(dataRoot, uid);
  if (!state.passwordHash || !state.passwordSalt) {
    return { ok: false, status: 400, error: 'Archive password has not been set yet.' };
  }

  const now = Date.now();
  if (state.lockedUntil > now) {
    const retryAfterSec = Math.ceil((state.lockedUntil - now) / 1000);
    return {
      ok: false,
      status: 429,
      error: `Too many attempts. Try again in ${retryAfterSec}s.`,
      retryAfterSec,
    };
  }

  const candidate = await derivePasswordHash(password, state.passwordSalt);
  if (!constantTimeEqualHex(candidate, state.passwordHash)) {
    const failedAttempts = state.failedAttempts + 1;
    let lockedUntil = 0;
    if (failedAttempts >= LOCKOUT_AFTER_SECOND) {
      lockedUntil = now + LOCKOUT_SECOND_MS;
    } else if (failedAttempts >= LOCKOUT_AFTER_FIRST) {
      lockedUntil = now + LOCKOUT_FIRST_MS;
    }
    await writeArchiveState(dataRoot, uid, { ...state, failedAttempts, lockedUntil });
    if (lockedUntil > now) {
      const retryAfterSec = Math.ceil((lockedUntil - now) / 1000);
      return {
        ok: false,
        status: 429,
        error: `Too many attempts. Try again in ${retryAfterSec}s.`,
        retryAfterSec,
      };
    }
    return { ok: false, status: 403, error: 'Incorrect password.' };
  }

  if (state.failedAttempts !== 0 || state.lockedUntil !== 0) {
    await writeArchiveState(dataRoot, uid, { ...state, failedAttempts: 0, lockedUntil: 0 });
  }
  return { ok: true };
}
