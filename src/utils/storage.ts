import type { BookRecord, HighlightEntry, ReaderSettings, ThemeTone } from '../types';
import { fetchArchivedPdfBytes, fetchCloudPdfBytes } from './apiClient';
import { SAMPLE_BOOKS, getSampleBookBytes } from './samplePdf';

const BOOKS_KEY = 'reads_library_v1';
const SETTINGS_KEY = 'reads_settings_v1';
const LAST_POLARITY_KEY = 'reads_last_polarity_v1';
const DB_NAME = 'reads_pdf_store';
const DB_VERSION = 1;
const STORE_NAME = 'pdfs';

export const DEFAULT_SETTINGS: ReaderSettings = {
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

function openDb(): Promise<IDBDatabase> {
  return new Promise((resolve, reject) => {
    const req = indexedDB.open(DB_NAME, DB_VERSION);
    req.onupgradeneeded = () => {
      const db = req.result;
      if (!db.objectStoreNames.contains(STORE_NAME)) {
        db.createObjectStore(STORE_NAME);
      }
    };
    req.onsuccess = () => resolve(req.result);
    req.onerror = () => reject(req.error);
  });
}

export async function savePdfBytes(id: string, bytes: Uint8Array): Promise<void> {
  const db = await openDb();
  return new Promise((resolve, reject) => {
    const tx = db.transaction(STORE_NAME, 'readwrite');
    tx.objectStore(STORE_NAME).put(bytes.buffer.slice(bytes.byteOffset, bytes.byteOffset + bytes.byteLength), id);
    tx.oncomplete = () => {
      db.close();
      resolve();
    };
    tx.onerror = () => {
      db.close();
      reject(tx.error);
    };
  });
}

export async function loadPdfBytes(book: BookRecord): Promise<Uint8Array | null> {
  if (book.isSample && book.sampleKey) {
    return getSampleBookBytes(book.sampleKey);
  }
  if (book.isArchived) {
    return fetchArchivedPdfBytes(book.id);
  }
  if (book.isCloud) {
    return fetchCloudPdfBytes(book.id);
  }
  const db = await openDb();
  return new Promise((resolve, reject) => {
    const tx = db.transaction(STORE_NAME, 'readonly');
    const req = tx.objectStore(STORE_NAME).get(book.id);
    req.onsuccess = () => {
      db.close();
      const result = req.result;
      if (!result) {
        resolve(null);
      } else if (result instanceof ArrayBuffer) {
        resolve(new Uint8Array(result));
      } else if (result instanceof Uint8Array) {
        resolve(result);
      } else {
        resolve(null);
      }
    };
    req.onerror = () => {
      db.close();
      reject(req.error);
    };
  });
}

export async function deletePdfBytes(id: string): Promise<void> {
  try {
    const db = await openDb();
    await new Promise<void>((resolve, reject) => {
      const tx = db.transaction(STORE_NAME, 'readwrite');
      tx.objectStore(STORE_NAME).delete(id);
      tx.oncomplete = () => {
        db.close();
        resolve();
      };
      tx.onerror = () => {
        db.close();
        reject(tx.error);
      };
    });
  } catch {
    // Ignore storage delete errors cleanly
  }
}

export function createSampleRecords(): BookRecord[] {
  const now = Date.now();
  return SAMPLE_BOOKS.map((spec, idx) => {
    const bytes = getSampleBookBytes(spec.key);
    return {
      id: `sample-${spec.key}`,
      title: spec.title,
      author: spec.author,
      fileName: spec.fileName,
      fileSize: bytes ? bytes.byteLength : 0,
      pageCount: spec.pages.length,
      currentPage: 1,
      reflowOffset: 0,
      addedAt: now - idx * 60_000,
      lastOpenedAt: idx === 0 ? now - 10_000 : 0,
      bookmarks: [],
      isSample: true,
      sampleKey: spec.key,
    };
  });
}

const DISMISSED_SAMPLES_KEY = 'reads_dismissed_samples_v1';

export function loadDismissedSamples(): Set<string> {
  try {
    const raw = localStorage.getItem(DISMISSED_SAMPLES_KEY);
    if (!raw) return new Set();
    const parsed = JSON.parse(raw);
    return Array.isArray(parsed) ? new Set(parsed.filter((k): k is string => typeof k === 'string')) : new Set();
  } catch {
    return new Set();
  }
}

export function dismissSampleKey(sampleKey: string): void {
  try {
    const set = loadDismissedSamples();
    set.add(sampleKey);
    localStorage.setItem(DISMISSED_SAMPLES_KEY, JSON.stringify([...set]));
  } catch {
    // Ignore storage errors
  }
}

export function loadLibrary(): BookRecord[] {
  try {
    const raw = localStorage.getItem(BOOKS_KEY);
    if (!raw) {
      const samples = createSampleRecords();
      saveLibrary(samples);
      return samples;
    }
    const parsed = JSON.parse(raw);
    if (!Array.isArray(parsed)) {
      return createSampleRecords();
    }
    const existing = parsed as BookRecord[];
    // Ensure newly added bundled public-domain classics appear even for returning readers
    const dismissed = loadDismissedSamples();
    const defaults = createSampleRecords();
    const existingSampleKeys = new Set(existing.filter((b) => b.isSample && b.sampleKey).map((b) => b.sampleKey));
    const missingSamples = defaults.filter(
      (d) => d.sampleKey && !existingSampleKeys.has(d.sampleKey) && !dismissed.has(d.sampleKey)
    );
    if (missingSamples.length > 0) {
      const merged = [...existing, ...missingSamples];
      saveLibrary(merged);
      return merged;
    }
    return existing;
  } catch {
    return createSampleRecords();
  }
}

export function saveLibrary(books: BookRecord[]): void {
  try {
    localStorage.setItem(BOOKS_KEY, JSON.stringify(books));
  } catch {
    // Best-effort persistence (e.g. if cover thumbnail pushes quota)
    try {
      const stripped = books.map((b) => ({ ...b, coverDataUrl: undefined }));
      localStorage.setItem(BOOKS_KEY, JSON.stringify(stripped));
    } catch {
      // Ignore quota failures
    }
  }
}

export function loadSettings(): ReaderSettings {
  try {
    const raw = localStorage.getItem(SETTINGS_KEY);
    if (!raw) return DEFAULT_SETTINGS;
    return { ...DEFAULT_SETTINGS, ...(JSON.parse(raw) as Partial<ReaderSettings>) };
  } catch {
    return DEFAULT_SETTINGS;
  }
}

export function saveSettings(settings: ReaderSettings): void {
  try {
    localStorage.setItem(SETTINGS_KEY, JSON.stringify(settings));
  } catch {
    // Ignore storage errors
  }
}

export function loadLastPolarities(): { dark: ThemeTone; light: ThemeTone } {
  try {
    const raw = localStorage.getItem(LAST_POLARITY_KEY);
    if (!raw) return { dark: 'night', light: 'paper' };
    const parsed = JSON.parse(raw) as Partial<{ dark: ThemeTone; light: ThemeTone }>;
    return {
      dark: parsed.dark === 'charcoal' ? 'charcoal' : 'night',
      light: parsed.light === 'sepia' ? 'sepia' : 'paper',
    };
  } catch {
    return { dark: 'night', light: 'paper' };
  }
}

export function saveLastPolarities(dark: ThemeTone, light: ThemeTone): void {
  try {
    localStorage.setItem(LAST_POLARITY_KEY, JSON.stringify({ dark, light }));
  } catch {
    // Ignore storage errors
  }
}

const CLOUD_SYNC_KEY = 'reads_cloud_sync_enabled_v1';

export function loadCloudSyncEnabled(): boolean {
  try {
    const raw = localStorage.getItem(CLOUD_SYNC_KEY);
    if (raw === null) return true;
    return raw === 'true';
  } catch {
    return true;
  }
}

export function saveCloudSyncEnabled(enabled: boolean): void {
  try {
    localStorage.setItem(CLOUD_SYNC_KEY, String(enabled));
  } catch {
    // Ignore storage errors
  }
}

const HIGHLIGHTS_KEY = 'reads_highlights_v1';

export function loadHighlights(bookId: string): HighlightEntry[] {
  try {
    const raw = localStorage.getItem(HIGHLIGHTS_KEY);
    if (!raw) return [];
    const map = JSON.parse(raw) as Record<string, HighlightEntry[]>;
    const list = map?.[bookId];
    return Array.isArray(list) ? list : [];
  } catch {
    return [];
  }
}

export function saveHighlights(bookId: string, entries: HighlightEntry[]): void {
  try {
    const raw = localStorage.getItem(HIGHLIGHTS_KEY);
    const map = raw ? (JSON.parse(raw) as Record<string, HighlightEntry[]>) : {};
    map[bookId] = entries;
    localStorage.setItem(HIGHLIGHTS_KEY, JSON.stringify(map));
  } catch {
    // Ignore storage errors
  }
}
