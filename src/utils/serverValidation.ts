import crypto from 'node:crypto';
import path from 'node:path';

export const MAX_PDF_BYTES = 25 * 1024 * 1024; // 25 MiB
export const MAX_PAGE_COUNT = 10_000;
export const MAX_BOOKMARKS = 200;

const ID_RE = /^[a-zA-Z0-9_-]{1,128}$/;
const SHA256_RE = /^[a-f0-9]{64}$/;

const THEMES = new Set(['night', 'charcoal', 'paper', 'sepia']);
const VIEW_MODES = new Set(['page', 'text']);
const PDF_INK_MODES = new Set(['tone', 'color', 'original']);
const FIT_MODES = new Set(['page', 'width']);
const FONTS = new Set(['serif', 'sans']);
const LINE_SPACINGS = new Set(['compact', 'normal', 'airy']);
const MARGINS = new Set(['narrow', 'medium', 'wide']);

export function isValidResourceId(id: string): boolean {
  return typeof id === 'string' && ID_RE.test(id);
}

export function isValidSha256Hex(value: string): boolean {
  return typeof value === 'string' && SHA256_RE.test(value);
}

export function hashUidForPath(uid: string): string {
  return crypto.createHash('sha256').update(uid).digest('hex');
}

export function sanitizeFileName(raw: string): string {
  const base = raw
    .replace(/[\x00-\x1f\x7f]/g, '')
    .replace(/[\\/:"*?<>|]+/g, '_')
    .trim();
  const safe = base.length > 0 ? base : 'document.pdf';
  const withExt = safe.toLowerCase().endsWith('.pdf') ? safe : `${safe}.pdf`;
  if (withExt.length <= 255) return withExt;
  return `${withExt.slice(0, 251)}.pdf`;
}

export function sanitizeTitle(raw: string, fallback: string): string {
  const cleaned = raw.replace(/[\x00-\x1f\x7f]/g, '').trim();
  const value = cleaned.length > 0 ? cleaned : fallback.replace(/\.pdf$/i, '').trim() || 'Untitled';
  return value.slice(0, 200);
}

export function sanitizeOptionalAuthor(raw: unknown): string | undefined {
  if (typeof raw !== 'string') return undefined;
  const cleaned = raw.replace(/[\x00-\x1f\x7f]/g, '').trim();
  if (!cleaned) return undefined;
  return cleaned.slice(0, 160);
}

export function resolveConfinedPdfPath(dataRootDir: string, uid: string, bookId: string): string {
  if (!isValidResourceId(uid) || !isValidResourceId(bookId)) {
    throw new Error('Invalid identifier');
  }
  const baseDir = path.resolve(dataRootDir);
  const userPdfDir = path.resolve(baseDir, 'users', hashUidForPath(uid), 'pdfs');
  if (!userPdfDir.startsWith(baseDir + path.sep)) {
    throw new Error('Resolved user directory escapes storage root');
  }
  const filePath = path.resolve(userPdfDir, `${bookId}.pdf`);
  if (!filePath.startsWith(userPdfDir + path.sep)) {
    throw new Error('Resolved file path escapes user directory');
  }
  return filePath;
}

export function validatePdfBuffer(buf: Buffer): { ok: true; sha256: string } | { ok: false; error: string } {
  if (!Buffer.isBuffer(buf) || buf.byteLength < 8) {
    return { ok: false, error: 'Uploaded file is empty or too small to be a PDF.' };
  }
  if (buf.byteLength > MAX_PDF_BYTES) {
    return { ok: false, error: 'PDF exceeds the 25 MB upload limit.' };
  }
  const header = buf.subarray(0, 5).toString('latin1');
  if (header !== '%PDF-') {
    return { ok: false, error: 'File does not have a valid PDF header.' };
  }
  const sha256 = crypto.createHash('sha256').update(buf).digest('hex');
  return { ok: true, sha256 };
}

export function validateBookmarksArray(raw: unknown, pageCount: number): number[] | null {
  if (!Array.isArray(raw)) return null;
  if (raw.length > MAX_BOOKMARKS) return null;
  const deduped = new Set<number>();
  for (const item of raw) {
    if (typeof item !== 'number' || !Number.isInteger(item)) return null;
    if (item < 1 || item > pageCount) return null;
    deduped.add(item);
  }
  return Array.from(deduped).sort((a, b) => a - b);
}

export interface BookPatchResult {
  action: 'progress' | 'bookmarks' | 'opened' | 'metadata';
  fields: {
    currentPage?: number;
    reflowOffset?: number;
    bookmarks?: number[];
    title?: string;
    author?: string;
  };
}

const ALLOWED_PATCH_KEYS = new Set(['currentPage', 'reflowOffset', 'bookmarks', 'title', 'author', 'opened']);

export function validateBookPatchPayload(
  raw: unknown,
  pageCount: number
): { ok: true; patch: BookPatchResult } | { ok: false; error: string } {
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) {
    return { ok: false, error: 'Invalid request body.' };
  }
  const body = raw as Record<string, unknown>;
  const keys = Object.keys(body);
  if (keys.length === 0) {
    return { ok: false, error: 'No fields provided to update.' };
  }
  for (const k of keys) {
    if (!ALLOWED_PATCH_KEYS.has(k)) {
      return { ok: false, error: `Unsupported field: ${k}` };
    }
  }

  if (keys.includes('bookmarks')) {
    if (!keys.every((k) => k === 'bookmarks')) {
      return { ok: false, error: 'Bookmarks must be updated independently.' };
    }
    const bookmarks = validateBookmarksArray(body.bookmarks, pageCount);
    if (!bookmarks) {
      return { ok: false, error: 'Invalid bookmarks array.' };
    }
    return { ok: true, patch: { action: 'bookmarks', fields: { bookmarks } } };
  }

  if (keys.includes('currentPage') || keys.includes('reflowOffset')) {
    if (!keys.every((k) => k === 'currentPage' || k === 'reflowOffset' || k === 'opened')) {
      return { ok: false, error: 'Progress fields must be updated together without unrelated fields.' };
    }
    if (
      typeof body.currentPage !== 'number' ||
      !Number.isInteger(body.currentPage) ||
      body.currentPage < 1 ||
      body.currentPage > pageCount
    ) {
      return { ok: false, error: 'Invalid currentPage value.' };
    }
    if (
      typeof body.reflowOffset !== 'number' ||
      !Number.isFinite(body.reflowOffset) ||
      body.reflowOffset < 0 ||
      body.reflowOffset > 1
    ) {
      return { ok: false, error: 'Invalid reflowOffset value.' };
    }
    return {
      ok: true,
      patch: {
        action: 'progress',
        fields: { currentPage: body.currentPage, reflowOffset: body.reflowOffset },
      },
    };
  }

  if (keys.length === 1 && keys[0] === 'opened') {
    if (body.opened !== true) {
      return { ok: false, error: 'Invalid opened value.' };
    }
    return { ok: true, patch: { action: 'opened', fields: {} } };
  }

  if (!keys.every((k) => k === 'title' || k === 'author')) {
    return { ok: false, error: 'Invalid metadata update.' };
  }
  const fields: BookPatchResult['fields'] = {};
  if ('title' in body) {
    if (typeof body.title !== 'string' || body.title.trim().length < 1 || body.title.trim().length > 200) {
      return { ok: false, error: 'Title must be 1 to 200 characters.' };
    }
    fields.title = body.title.replace(/[\x00-\x1f\x7f]/g, '').trim();
  }
  if ('author' in body) {
    if (typeof body.author !== 'string' || body.author.trim().length > 160) {
      return { ok: false, error: 'Author must be at most 160 characters.' };
    }
    fields.author = body.author.replace(/[\x00-\x1f\x7f]/g, '').trim();
  }
  return { ok: true, patch: { action: 'metadata', fields } };
}

export interface ValidatedPreferences {
  theme: string;
  viewMode: string;
  pdfInkMode: string;
  fitMode: string;
  zoom: number;
  font: string;
  fontSize: number;
  lineSpacing: string;
  margin: string;
}

const PREF_KEYS = new Set([
  'theme',
  'viewMode',
  'pdfInkMode',
  'fitMode',
  'zoom',
  'font',
  'fontSize',
  'lineSpacing',
  'margin',
]);

export function validatePreferencesPayload(
  raw: unknown
): { ok: true; prefs: ValidatedPreferences } | { ok: false; error: string } {
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) {
    return { ok: false, error: 'Invalid preferences body.' };
  }
  const body = raw as Record<string, unknown>;
  for (const key of Object.keys(body)) {
    if (!PREF_KEYS.has(key)) {
      return { ok: false, error: `Unexpected preference field: ${key}` };
    }
  }
  for (const required of PREF_KEYS) {
    if (!(required in body)) {
      return { ok: false, error: `Missing preference field: ${required}` };
    }
  }
  if (typeof body.theme !== 'string' || !THEMES.has(body.theme)) {
    return { ok: false, error: 'Invalid theme.' };
  }
  if (typeof body.viewMode !== 'string' || !VIEW_MODES.has(body.viewMode)) {
    return { ok: false, error: 'Invalid viewMode.' };
  }
  if (typeof body.pdfInkMode !== 'string' || !PDF_INK_MODES.has(body.pdfInkMode)) {
    return { ok: false, error: 'Invalid pdfInkMode.' };
  }
  if (typeof body.fitMode !== 'string' || !FIT_MODES.has(body.fitMode)) {
    return { ok: false, error: 'Invalid fitMode.' };
  }
  if (typeof body.zoom !== 'number' || !Number.isFinite(body.zoom) || body.zoom < 0.7 || body.zoom > 2.2) {
    return { ok: false, error: 'Invalid zoom value.' };
  }
  if (typeof body.font !== 'string' || !FONTS.has(body.font)) {
    return { ok: false, error: 'Invalid font.' };
  }
  if (
    typeof body.fontSize !== 'number' ||
    !Number.isInteger(body.fontSize) ||
    body.fontSize < 14 ||
    body.fontSize > 30
  ) {
    return { ok: false, error: 'Invalid fontSize.' };
  }
  if (typeof body.lineSpacing !== 'string' || !LINE_SPACINGS.has(body.lineSpacing)) {
    return { ok: false, error: 'Invalid lineSpacing.' };
  }
  if (typeof body.margin !== 'string' || !MARGINS.has(body.margin)) {
    return { ok: false, error: 'Invalid margin.' };
  }
  return {
    ok: true,
    prefs: {
      theme: body.theme,
      viewMode: body.viewMode,
      pdfInkMode: body.pdfInkMode,
      fitMode: body.fitMode,
      zoom: Number(body.zoom.toFixed(2)),
      font: body.font,
      fontSize: body.fontSize,
      lineSpacing: body.lineSpacing,
      margin: body.margin,
    },
  };
}
