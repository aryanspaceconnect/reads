import { useCallback, useEffect, useRef, useState } from 'react';
import type { BookRecord, ReaderSettings } from './types';
import { isDarkTheme, toggleBookmarkList, toggleThemePolarity } from './utils/readerMath';
import { inspectPdf } from './utils/pdfEngine';
import {
  deletePdfBytes,
  loadLastPolarities,
  loadLibrary,
  loadSettings,
  saveLastPolarities,
  saveLibrary,
  savePdfBytes,
  saveSettings,
} from './utils/storage';
import { SvgToneFilters } from './components/SvgToneFilters';
import { LibraryView } from './components/LibraryView';
import { ReaderView } from './components/ReaderView';

export default function App() {
  const [books, setBooks] = useState<BookRecord[]>(() => loadLibrary());
  const [settings, setSettings] = useState<ReaderSettings>(() => loadSettings());
  const [activeBookId, setActiveBookId] = useState<string | null>(null);
  const [isImporting, setIsImporting] = useState(false);
  const [errorMessage, setErrorMessage] = useState<string | null>(null);

  const polaritiesRef = useRef(loadLastPolarities());

  // Sync theme attribute and Tailwind .dark class on <html>
  useEffect(() => {
    const root = document.documentElement;
    root.setAttribute('data-theme', settings.theme);
    if (isDarkTheme(settings.theme)) {
      root.classList.add('dark');
      polaritiesRef.current.dark = settings.theme;
    } else {
      root.classList.remove('dark');
      polaritiesRef.current.light = settings.theme;
    }
    saveLastPolarities(polaritiesRef.current.dark, polaritiesRef.current.light);
    saveSettings(settings);
  }, [settings]);

  // Persist library updates
  useEffect(() => {
    saveLibrary(books);
  }, [books]);

  const handleUpdateSettings = useCallback((patch: Partial<ReaderSettings>) => {
    setSettings((prev) => ({ ...prev, ...patch }));
  }, []);

  const handleToggleTheme = useCallback(() => {
    setSettings((prev) => ({
      ...prev,
      theme: toggleThemePolarity(prev.theme, polaritiesRef.current.dark, polaritiesRef.current.light),
    }));
  }, []);

  const handleImportFile = useCallback(async (file: File) => {
    setErrorMessage(null);
    const looksLikePdf =
      file.type === 'application/pdf' || file.name.toLowerCase().endsWith('.pdf');
    if (!looksLikePdf) {
      setErrorMessage('Please choose a PDF file.');
      return;
    }

    setIsImporting(true);
    try {
      const buffer = await file.arrayBuffer();
      const bytes = new Uint8Array(buffer);
      const header = new TextDecoder('latin1').decode(bytes.subarray(0, 5));
      if (!header.startsWith('%PDF-')) {
        throw new Error('This file does not appear to be a valid PDF.');
      }

      const meta = await inspectPdf(bytes, file.name);
      const id = `pdf-${Date.now()}-${Math.random().toString(36).slice(2, 8)}`;
      await savePdfBytes(id, bytes);

      const newBook: BookRecord = {
        id,
        title: meta.title,
        author: meta.author,
        fileName: file.name,
        fileSize: bytes.byteLength,
        pageCount: meta.pageCount,
        currentPage: 1,
        reflowOffset: 0,
        addedAt: Date.now(),
        lastOpenedAt: Date.now(),
        bookmarks: [],
        coverDataUrl: meta.coverDataUrl,
      };

      setBooks((prev) => [newBook, ...prev]);
      setActiveBookId(id);
    } catch (err) {
      setErrorMessage(
        err instanceof Error ? err.message : 'Could not read that PDF file.'
      );
    } finally {
      setIsImporting(false);
    }
  }, []);

  const handleOpenBook = useCallback((book: BookRecord) => {
    setErrorMessage(null);
    setBooks((prev) =>
      prev.map((item) =>
        item.id === book.id ? { ...item, lastOpenedAt: Date.now() } : item
      )
    );
    setActiveBookId(book.id);
  }, []);

  const handleRemoveBook = useCallback(
    (id: string) => {
      const target = books.find((b) => b.id === id);
      if (target && !target.isSample) {
        void deletePdfBytes(id);
      }
      setBooks((prev) => prev.filter((item) => item.id !== id));
      if (activeBookId === id) {
        setActiveBookId(null);
      }
    },
    [books, activeBookId]
  );

  const handleProgressChange = useCallback(
    (bookId: string, page: number, reflowOffset: number) => {
      setBooks((prev) => {
        const idx = prev.findIndex((b) => b.id === bookId);
        if (idx === -1) return prev;
        const curr = prev[idx];
        if (
          curr.currentPage === page &&
          Math.abs(curr.reflowOffset - reflowOffset) < 0.002
        ) {
          return prev;
        }
        const next = [...prev];
        next[idx] = { ...curr, currentPage: page, reflowOffset };
        return next;
      });
    },
    []
  );

  const handleToggleBookmark = useCallback((bookId: string, page: number) => {
    setBooks((prev) =>
      prev.map((b) =>
        b.id === bookId
          ? { ...b, bookmarks: toggleBookmarkList(b.bookmarks, page) }
          : b
      )
    );
  }, []);

  const handleRemoveBookmark = useCallback((bookId: string, page: number) => {
    setBooks((prev) =>
      prev.map((b) =>
        b.id === bookId
          ? { ...b, bookmarks: b.bookmarks.filter((bm) => bm.page !== page) }
          : b
      )
    );
  }, []);

  const activeBook = activeBookId
    ? books.find((b) => b.id === activeBookId) ?? null
    : null;

  return (
    <>
      <SvgToneFilters />
      {activeBook ? (
        <ReaderView
          book={activeBook}
          settings={settings}
          onUpdateSettings={handleUpdateSettings}
          onToggleTheme={handleToggleTheme}
          onProgressChange={handleProgressChange}
          onToggleBookmark={handleToggleBookmark}
          onRemoveBookmark={handleRemoveBookmark}
          onBack={() => setActiveBookId(null)}
        />
      ) : (
        <LibraryView
          books={books}
          theme={settings.theme}
          isImporting={isImporting}
          errorMessage={errorMessage}
          onDismissError={() => setErrorMessage(null)}
          onToggleTheme={handleToggleTheme}
          onImportFile={handleImportFile}
          onOpenBook={handleOpenBook}
          onRemoveBook={handleRemoveBook}
        />
      )}
    </>
  );
}
