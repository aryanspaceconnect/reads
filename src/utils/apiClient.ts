import type { BookRecord, ReaderSettings } from '../types';
import { getVerifiedIdToken } from '../firebase';

async function authedFetch(url: string, init: RequestInit = {}): Promise<Response> {
  const token = await getVerifiedIdToken();
  const headers = new Headers(init.headers);
  headers.set('Authorization', `Bearer ${token}`);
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
