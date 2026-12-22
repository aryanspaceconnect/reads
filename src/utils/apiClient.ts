import type { BookRecord, LookupResult, ReaderSettings } from '../types';
import { getVerifiedIdToken } from '../firebase';

// In-memory archive session token (intentionally never persisted to localStorage/sessionStorage)
let inMemoryArchiveToken: string | null = null;

export function setArchiveSessionToken(token: string | null): void {
  inMemoryArchiveToken = token;
}

export function getArchiveSessionToken(): string | null {
  return inMemoryArchiveToken;
}

async function authedFetch(
  url: string,
  init: RequestInit = {},
  options?: { archiveToken?: string | null }
): Promise<Response> {
  const token = await getVerifiedIdToken();
  const headers = new Headers(init.headers);
  headers.set('Authorization', `Bearer ${token}`);
  const arcToken = options?.archiveToken ?? inMemoryArchiveToken;
  if (arcToken) {
    headers.set('X-Archive-Token', arcToken);
  }
  const res = await fetch(url, { ...init, headers });
  if (!res.ok) {
    const body = (await res.json().catch(() => null)) as { error?: string } | null;
    throw new Error(body?.error || `Request failed (${res.status})`);
  }
  return res;
}

export interface ServerUser {
  uid: string;
  displayName: string;
  email: string;
}

export async function fetchServerMe(): Promise<ServerUser> {
  const res = await authedFetch('/api/auth/me');
  return (await res.json()) as ServerUser;
}

export async function fetchCloudBooks(): Promise<BookRecord[]> {
  const res = await authedFetch('/api/books');
  const data = (await res.json()) as { books?: BookRecord[] };
  return Array.isArray(data.books) ? data.books : [];
}

export async function uploadCloudPdf(params: {
  bytes: Uint8Array;
  fileName: string;
  title: string;
  author?: string;
  pageCount: number;
}): Promise<BookRecord> {
  const headers: Record<string, string> = {
    'Content-Type': 'application/pdf',
    'X-Book-Filename': encodeURIComponent(params.fileName),
    'X-Book-Title': encodeURIComponent(params.title),
    'X-Book-Page-Count': String(params.pageCount),
  };
  if (params.author) {
    headers['X-Book-Author'] = encodeURIComponent(params.author);
  }
  const bodyBuffer = params.bytes.buffer.slice(
    params.bytes.byteOffset,
    params.bytes.byteOffset + params.bytes.byteLength
  ) as ArrayBuffer;

  const res = await authedFetch('/api/books', {
    method: 'POST',
    headers,
    body: bodyBuffer,
  });
  const data = (await res.json()) as { book: BookRecord };
  return data.book;
}

export async function fetchCloudPdfBytes(bookId: string): Promise<Uint8Array> {
  const res = await authedFetch(`/api/books/${encodeURIComponent(bookId)}/file`);
  const buf = await res.arrayBuffer();
  return new Uint8Array(buf);
}

export async function fetchArchivedPdfBytes(bookId: string): Promise<Uint8Array> {
  const res = await authedFetch(`/api/archive/books/${encodeURIComponent(bookId)}/file`);
  const buf = await res.arrayBuffer();
  return new Uint8Array(buf);
}

export async function patchCloudBookProgress(
  bookId: string,
  currentPage: number,
  reflowOffset: number
): Promise<void> {
  await authedFetch(`/api/books/${encodeURIComponent(bookId)}`, {
    method: 'PATCH',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({
      currentPage: Math.floor(currentPage),
      reflowOffset: Math.min(1, Math.max(0, Number(reflowOffset.toFixed(4)))),
      opened: true,
    }),
  });
}

export async function patchCloudBookBookmarks(bookId: string, pages: number[]): Promise<void> {
  await authedFetch(`/api/books/${encodeURIComponent(bookId)}`, {
    method: 'PATCH',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ bookmarks: pages }),
  });
}

export async function renameCloudBook(bookId: string, title: string): Promise<void> {
  await authedFetch(`/api/books/${encodeURIComponent(bookId)}`, {
    method: 'PATCH',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ title }),
  });
}

export async function markCloudBookOpened(bookId: string): Promise<void> {
  await authedFetch(`/api/books/${encodeURIComponent(bookId)}`, {
    method: 'PATCH',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ opened: true }),
  });
}

export async function deleteCloudBook(bookId: string): Promise<void> {
  await authedFetch(`/api/books/${encodeURIComponent(bookId)}`, {
    method: 'DELETE',
  });
}

export async function fetchCloudPreferences(): Promise<ReaderSettings | null> {
  const res = await authedFetch('/api/preferences');
  const data = (await res.json()) as { preferences: ReaderSettings | null };
  return data.preferences ?? null;
}

export async function saveCloudPreferences(settings: ReaderSettings): Promise<void> {
  await authedFetch('/api/preferences', {
    method: 'PUT',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({
      theme: settings.theme,
      viewMode: settings.viewMode,
      pdfInkMode: settings.pdfInkMode,
      fitMode: settings.fitMode,
      zoom: Number(settings.zoom.toFixed(2)),
      font: settings.font,
      fontSize: Math.round(settings.fontSize),
      lineSpacing: settings.lineSpacing,
      margin: settings.margin,
    }),
  });
}

// --- Password-protected Server Archive API ---

export interface ArchiveStatus {
  configured: boolean;
  unlocked: boolean;
  count: number;
}

export async function fetchArchiveStatus(): Promise<ArchiveStatus> {
  const res = await authedFetch('/api/archive/status');
  return (await res.json()) as ArchiveStatus;
}

export async function setupArchivePassword(password: string): Promise<string> {
  const res = await authedFetch('/api/archive/setup', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ password }),
  });
  const data = (await res.json()) as { archiveToken: string };
  inMemoryArchiveToken = data.archiveToken;
  return data.archiveToken;
}

export async function unlockArchive(password: string): Promise<string> {
  const res = await authedFetch('/api/archive/unlock', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ password }),
  });
  const data = (await res.json()) as { archiveToken: string };
  inMemoryArchiveToken = data.archiveToken;
  return data.archiveToken;
}

export async function lockArchive(): Promise<void> {
  try {
    await authedFetch('/api/archive/lock', { method: 'POST' });
  } catch {
    // Still clear local memory token cleanly
  } finally {
    inMemoryArchiveToken = null;
  }
}

export async function changeArchivePassword(
  currentPassword: string,
  newPassword: string
): Promise<string> {
  const res = await authedFetch('/api/archive/password', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ currentPassword, newPassword }),
  });
  const data = (await res.json()) as { archiveToken: string };
  inMemoryArchiveToken = data.archiveToken;
  return data.archiveToken;
}

export async function fetchArchivedBooks(): Promise<BookRecord[]> {
  const res = await authedFetch('/api/archive/books');
  const data = (await res.json()) as { books?: BookRecord[] };
  return Array.isArray(data.books) ? data.books : [];
}

export async function moveBookToArchive(bookId: string): Promise<void> {
  await authedFetch(`/api/archive/books/${encodeURIComponent(bookId)}`, {
    method: 'POST',
  });
}

export async function restoreBookFromArchive(bookId: string): Promise<void> {
  await authedFetch(`/api/archive/restore/${encodeURIComponent(bookId)}`, {
    method: 'POST',
  });
}

// --- Minimal Phrase Lookup API ---

export async function lookupPhrase(query: string, context?: string): Promise<LookupResult> {
  const res = await fetch('/api/lookup', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ query, context }),
  });
  if (!res.ok) {
    const body = (await res.json().catch(() => null)) as { error?: string } | null;
    throw new Error(body?.error || `Search failed (${res.status})`);
  }
  return (await res.json()) as LookupResult;
}
