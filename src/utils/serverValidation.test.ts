import test from 'node:test';
import assert from 'node:assert/strict';
import path from 'node:path';
import {
  isValidResourceId,
  resolveConfinedPdfPath,
  sanitizeFileName,
  validateBookPatchPayload,
  validatePdfBuffer,
  validatePreferencesPayload,
} from './serverValidation';
import {
  constantTimeEqualHex,
  derivePasswordHash,
  issueArchiveSession,
  resolveConfinedArchivePdfPath,
  revokeArchiveSession,
  validateArchivePasswordFormat,
  verifyArchiveSession,
} from '../../server/archiveStore';

test('isValidResourceId blocks path traversal and oversized IDs', () => {
  assert.equal(isValidResourceId('book_123-abc'), true);
  assert.equal(isValidResourceId('../secret'), false);
  assert.equal(isValidResourceId('a/b'), false);
  assert.equal(isValidResourceId('a'.repeat(129)), false);
  assert.equal(isValidResourceId(''), false);
});

test('resolveConfinedPdfPath hashes UID and confines path strictly under base dir', () => {
  const base = path.resolve('/tmp/reads-test-root');
  const resolved = resolveConfinedPdfPath(base, 'user_abc', 'book_123');
  assert.ok(resolved.startsWith(base + path.sep));
  assert.equal(resolved.includes('user_abc'), false);
  assert.ok(resolved.endsWith(`${path.sep}book_123.pdf`));
  assert.throws(() => resolveConfinedPdfPath(base, 'user_abc', '../escape'));
});

test('sanitizeFileName strips path separators and ensures .pdf suffix', () => {
  assert.equal(sanitizeFileName('../../evil/book.pdf'), '.._.._evil_book.pdf');
  assert.equal(sanitizeFileName('notes'), 'notes.pdf');
  assert.equal(sanitizeFileName('a'.repeat(300)).length, 255);
});

test('validatePdfBuffer enforces PDF header and size caps', () => {
  const good = Buffer.from('%PDF-1.4\n1 0 obj\nendobj\n%%EOF');
  const res = validatePdfBuffer(good);
  assert.equal(res.ok, true);
  if (res.ok) assert.equal(res.sha256.length, 64);

  const fake = Buffer.from('<html><script>alert(1)</script></html>');
  assert.equal(validatePdfBuffer(fake).ok, false);
  assert.equal(validatePdfBuffer(Buffer.alloc(0)).ok, false);
});

test('validateBookPatchPayload enforces action scoping and blocks shadow fields', () => {
  assert.equal(validateBookPatchPayload({ currentPage: 3, reflowOffset: 0.4 }, 10).ok, true);
  assert.equal(validateBookPatchPayload({ bookmarks: [5, 2, 5] }, 10).ok, true);
  // Shadow field injection blocked
  assert.equal(validateBookPatchPayload({ currentPage: 2, reflowOffset: 0.1, isAdmin: true }, 10).ok, false);
  // Out-of-bounds page blocked
  assert.equal(validateBookPatchPayload({ currentPage: 99, reflowOffset: 0.1 }, 10).ok, false);
  // Bad bookmarks blocked
  assert.equal(validateBookPatchPayload({ bookmarks: [0] }, 10).ok, false);
  assert.equal(validateBookPatchPayload({ bookmarks: ['2'] }, 10).ok, false);
  // Mixed actions blocked
  assert.equal(validateBookPatchPayload({ currentPage: 2, reflowOffset: 0.2, bookmarks: [1] }, 10).ok, false);
});

test('validatePreferencesPayload strictly checks enums, bounds, and unknown keys', () => {
  const valid = {
    theme: 'night',
    viewMode: 'page',
    pdfInkMode: 'tone',
    fitMode: 'page',
    zoom: 1,
    font: 'serif',
    fontSize: 19,
    lineSpacing: 'normal',
    margin: 'medium',
  };
  assert.equal(validatePreferencesPayload(valid).ok, true);
  assert.equal(validatePreferencesPayload({ ...valid, theme: 'purple-neon' }).ok, false);
  assert.equal(validatePreferencesPayload({ ...valid, fontSize: 100 }).ok, false);
  assert.equal(validatePreferencesPayload({ ...valid, extra: true }).ok, false);
});

test('validateArchivePasswordFormat enforces min/max length and type', () => {
  assert.equal(validateArchivePasswordFormat(123456).ok, false);
  assert.equal(validateArchivePasswordFormat('12345').ok, false);
  assert.equal(validateArchivePasswordFormat('a'.repeat(129)).ok, false);
  assert.equal(validateArchivePasswordFormat('quiet-shelf').ok, true);
});

test('derivePasswordHash and constantTimeEqualHex distinguish matching and non-matching passwords', async () => {
  const salt = '0123456789abcdef0123456789abcdef';
  const hashA = await derivePasswordHash('quiet-shelf', salt);
  const hashSame = await derivePasswordHash('quiet-shelf', salt);
  const hashWrong = await derivePasswordHash('wrong-shelf', salt);
  assert.equal(constantTimeEqualHex(hashA, hashSame), true);
  assert.equal(constantTimeEqualHex(hashA, hashWrong), false);
  assert.equal(constantTimeEqualHex(hashA, ''), false);
});

test('resolveConfinedArchivePdfPath hashes UID and blocks path traversal', () => {
  const base = path.resolve('/tmp/reads-archive-root');
  const resolved = resolveConfinedArchivePdfPath(base, 'uid_reader_1', 'book_99');
  assert.ok(resolved.startsWith(base + path.sep));
  assert.equal(resolved.includes('uid_reader_1'), false);
  assert.ok(resolved.endsWith(`${path.sep}archive${path.sep}book_99.pdf`));
  assert.throws(() => resolveConfinedArchivePdfPath(base, 'uid_reader_1', '../escape'));
  assert.throws(() => resolveConfinedArchivePdfPath(base, '../uid', 'book_99'));
});

test('archive sessions isolate users and revoke cleanly', () => {
  const tokenA = issueArchiveSession('user_alpha');
  assert.equal(verifyArchiveSession('user_alpha', tokenA), true);
  assert.equal(verifyArchiveSession('user_beta', tokenA), false);
  assert.equal(verifyArchiveSession('user_alpha', 'short'), false);
  revokeArchiveSession('user_beta', tokenA); // wrong user cannot revoke
  assert.equal(verifyArchiveSession('user_alpha', tokenA), true);
  revokeArchiveSession('user_alpha', tokenA);
  assert.equal(verifyArchiveSession('user_alpha', tokenA), false);
});

