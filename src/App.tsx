import { useCallback, useEffect, useRef, useState } from 'react';
import { onAuthStateChanged, type User } from 'firebase/auth';
import type { BookRecord, ReaderSettings, UploadProgress } from './types';
import { auth, logOut, signInWithGoogle } from './firebase';
import {
  ApiError,
  changeArchivePassword,
  deleteCloudBook,
  fetchArchivedBooks,
  fetchArchiveStatus,
  fetchCloudBooks,
  fetchCloudPreferences,
  fetchServerMe,
  lockArchive,
  markCloudBookOpened,
  moveBookToArchive,
  patchCloudBookBookmarks,
  patchCloudBookProgress,
  renameCloudBook,
  restoreBookFromArchive,
  saveCloudPreferences,
  setArchiveSessionToken,
  setupArchivePassword,
  unlockArchive,
  uploadCloudPdf,
} from './utils/apiClient';
import {
  computeUploadPercent,
  isDarkTheme,
  toggleBookmarkList,
  toggleThemePolarity,
} from './utils/readerMath';
import { inspectPdf } from './utils/pdfEngine';
import { detectFileType, parseDocumentBytes } from './utils/docParser';
import {
  createSampleRecords,
  deletePdfBytes,
  dismissSampleKey,
  loadCloudSyncEnabled,
  loadLastPolarities,
  loadLibrary,
  loadPdfBytes,
  loadSettings,
  saveCloudSyncEnabled,
  saveLastPolarities,
  saveLibrary,
  savePdfBytes,
  saveSettings,
} from './utils/storage';
import { SvgToneFilters } from './components/SvgToneFilters';
import { LibraryView } from './components/LibraryView';
import { ReaderView } from './components/ReaderView';
import { ArchiveDialog } from './components/ArchiveDialog';

export default function App() {
  const [user, setUser] = useState<User | null>(null);
  const [authReady, setAuthReady] = useState(false);
  const [cloudSyncEnabled, setCloudSyncEnabled] = useState<boolean>(() => loadCloudSyncEnabled());
  const [isSigningIn, setIsSigningIn] = useState(false);
  const [syncingBookId, setSyncingBookId] = useState<string | null>(null);

  const [books, setBooks] = useState<BookRecord[]>(() => loadLibrary());
  const [settings, setSettings] = useState<ReaderSettings>(() => loadSettings());
  const [activeBookId, setActiveBookId] = useState<string | null>(null);
  const [isImporting, setIsImporting] = useState(false);
  const [uploadProgress, setUploadProgress] = useState<UploadProgress | null>(null);
  const [errorMessage, setErrorMessage] = useState<string | null>(null);

  // Server-enforced password-protected Archive state (unlock token stays in memory only)
  const [archiveOpen, setArchiveOpen] = useState(false);
  const [archiveConfigured, setArchiveConfigured] = useState(false);
  const [archiveUnlocked, setArchiveUnlocked] = useState(false);
  const [archiveCount, setArchiveCount] = useState(0);
  const [archivedBooks, setArchivedBooks] = useState<BookRecord[]>([]);
  const [archiveLoading, setArchiveLoading] = useState(false);
  const [archiveError, setArchiveError] = useState<string | null>(null);
  const [pendingArchiveBook, setPendingArchiveBook] = useState<BookRecord | null>(null);

  const polaritiesRef = useRef(loadLastPolarities());
  const progressTimerRef = useRef<number | null>(null);
  const prefsTimerRef = useRef<number | null>(null);
  const cloudPrefsLoadedRef = useRef(false);
  const skipNextCloudPrefsSaveRef = useRef(false);

  // Merge cloud books (always accessible across devices while signed in) with local/sample books
  const refreshCloudLibrary = useCallback(async (syncPrefs: boolean) => {
    try {
      await fetchServerMe();
      const [cloudBooks, cloudPrefs, arcStatus] = await Promise.all([
        fetchCloudBooks(),
        syncPrefs ? fetchCloudPreferences() : Promise.resolve(null),
        fetchArchiveStatus().catch(() => null),
      ]);

      if (arcStatus) {
        setArchiveConfigured(arcStatus.configured);
        setArchiveUnlocked(arcStatus.unlocked);
        setArchiveCount(arcStatus.count);
      }

      if (syncPrefs) {
        cloudPrefsLoadedRef.current = true;
        if (cloudPrefs) {
          skipNextCloudPrefsSaveRef.current = true;
          setSettings((prev) => ({ ...prev, ...cloudPrefs }));
        }
      }

      setBooks((prev) => {
        const localBooks = prev.filter((b) => !b.isCloud);
        const samples = localBooks.filter((b) => b.isSample);
        const localUserBooks = localBooks.filter((b) => !b.isSample);
        const baseSamples = samples.length > 0 ? samples : createSampleRecords();
        return [...cloudBooks, ...localUserBooks, ...baseSamples];
      });
    } catch (err) {
      setErrorMessage(
        err instanceof Error ? err.message : 'Could not reach your cloud library.'
      );
    }
  }, []);

  // Subscribe to Firebase Auth readiness gate (skipped in offline-only Android APK)
  useEffect(() => {
    if (import.meta.env.VITE_OFFLINE_ONLY === 'true') {
      setUser(null);
      setAuthReady(false);
      return;
    }
    const unsubscribe = onAuthStateChanged(auth, async (nextUser) => {
      setUser(nextUser);
      setAuthReady(true);

      if (!nextUser) {
        cloudPrefsLoadedRef.current = false;
        setArchiveSessionToken(null);
        setArchiveUnlocked(false);
        setArchiveConfigured(false);
        setArchiveCount(0);
        setArchivedBooks([]);
        setBooks((prev) => {
          const localOnly = prev.filter((b) => !b.isCloud);
          const hasSample = localOnly.some((b) => b.isSample);
          return hasSample ? localOnly : [...localOnly, ...createSampleRecords()];
        });
        setActiveBookId((curr) => {
          if (curr && curr.startsWith('b_')) return null;
          return curr;
        });
        return;
      }

      await refreshCloudLibrary(loadCloudSyncEnabled());
    });

    return unsubscribe;
  }, [refreshCloudLibrary]);

  // Persist theme/preferences locally always; sync to cloud only when signed in AND cloudSyncEnabled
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

    if (skipNextCloudPrefsSaveRef.current) {
      skipNextCloudPrefsSaveRef.current = false;
      return;
    }

    if (user && cloudSyncEnabled && cloudPrefsLoadedRef.current) {
      if (prefsTimerRef.current) window.clearTimeout(prefsTimerRef.current);
      prefsTimerRef.current = window.setTimeout(() => {
        void saveCloudPreferences(settings).catch(() => undefined);
      }, 1200);
    }
  }, [settings, user, cloudSyncEnabled]);

  // Persist local + sample books locally
  useEffect(() => {
    const localRecords = books.filter((b) => !b.isCloud);
    saveLibrary(localRecords);
  }, [books]);

  useEffect(() => {
    return () => {
      if (progressTimerRef.current) window.clearTimeout(progressTimerRef.current);
      if (prefsTimerRef.current) window.clearTimeout(prefsTimerRef.current);
    };
  }, []);

  const handleToggleCloudSync = useCallback(
    (enabled: boolean) => {
      setCloudSyncEnabled(enabled);
      saveCloudSyncEnabled(enabled);
      if (enabled && user) {
        void refreshCloudLibrary(false);
        void saveCloudPreferences(settings).catch(() => undefined);
      }
    },
    [user, settings, refreshCloudLibrary]
  );

  const handleSignIn = useCallback(async () => {
    setErrorMessage(null);
    setIsSigningIn(true);
    try {
      await signInWithGoogle();
    } catch (err) {
      const code = (err as { code?: string })?.code;
      if (code !== 'auth/popup-closed-by-user' && code !== 'auth/cancelled-popup-request') {
        setErrorMessage('Sign-in could not be completed. Please try again.');
      }
    } finally {
      setIsSigningIn(false);
    }
  }, []);

  const handleSignOut = useCallback(async () => {
    setErrorMessage(null);
    try {
      await logOut();
    } catch {
      setErrorMessage('Could not sign out cleanly.');
    }
  }, []);

  const handleUpdateSettings = useCallback((patch: Partial<ReaderSettings>) => {
    setSettings((prev) => ({ ...prev, ...patch }));
  }, []);

  const handleToggleTheme = useCallback(() => {
    setSettings((prev) => ({
      ...prev,
      theme: toggleThemePolarity(prev.theme, polaritiesRef.current.dark, polaritiesRef.current.light),
    }));
  }, []);

  // Optional sign-in: uploads go to cloud when signed in & sync ON, otherwise stay private on this device
  const handleImportFile = useCallback(
    async (file: File) => {
      setErrorMessage(null);
      const fileType = detectFileType(file.name, file.type);
      if (!fileType) {
        setErrorMessage('Please choose a PDF, Markdown (.md), or DOCX file.');
        return;
      }
      if (file.size > 25 * 1024 * 1024) {
        setErrorMessage('File exceeds the 25 MB limit.');
        return;
      }

      setIsImporting(true);
      setUploadProgress({
        fileName: file.name,
        phase: 'reading',
        loaded: 0,
        total: file.size,
        percent: 0,
      });
      try {
        const buffer = await file.arrayBuffer();
        const bytes = new Uint8Array(buffer);

        // Non-PDF documents (Markdown & DOCX) are always parsed & stored on-device
        if (fileType !== 'pdf') {
          const parsed = await parseDocumentBytes(fileType, bytes, file.name);
          setUploadProgress({
            fileName: file.name,
            phase: 'saving',
            loaded: bytes.byteLength,
            total: bytes.byteLength,
            percent: 100,
          });
          const id = `${fileType}-${Date.now()}-${Math.random().toString(36).slice(2, 8)}`;
          await savePdfBytes(id, bytes);
          const localBook: BookRecord = {
            id,
            title: parsed.title,
            author: parsed.author,
            fileName: file.name,
            fileType,
            fileSize: bytes.byteLength,
            pageCount: parsed.estimatedPages,
            currentPage: 1,
            reflowOffset: 0,
            addedAt: Date.now(),
            lastOpenedAt: Date.now(),
            bookmarks: [],
            isCloud: false,
          };
          setBooks((prev) => [localBook, ...prev]);
          setActiveBookId(id);
          return;
        }

        const header = new TextDecoder('latin1').decode(bytes.subarray(0, 5));
        if (!header.startsWith('%PDF-')) {
          throw new Error('This file does not appear to be a valid PDF.');
        }

        const meta = await inspectPdf(bytes, file.name);
        const shouldUploadCloud = Boolean(user && cloudSyncEnabled);

        if (shouldUploadCloud) {
          setUploadProgress({
            fileName: file.name,
            phase: 'uploading',
            loaded: 0,
            total: bytes.byteLength,
            percent: 0,
          });
          try {
            const created = await uploadCloudPdf({
              bytes,
              fileName: file.name,
              title: meta.title,
              author: meta.author,
              pageCount: meta.pageCount,
              onProgress: (loaded, total) => {
                const pct = computeUploadPercent(loaded, total);
                setUploadProgress({
                  fileName: file.name,
                  phase: loaded >= total ? 'saving' : 'uploading',
                  loaded,
                  total,
                  percent: pct,
                });
              },
            });
            const withCover: BookRecord = {
              ...created,
              coverDataUrl: meta.coverDataUrl,
              isCloud: true,
            };
            setUploadProgress({
              fileName: file.name,
              phase: 'opening',
              loaded: bytes.byteLength,
              total: bytes.byteLength,
              percent: 100,
            });
            setBooks((prev) => [withCover, ...prev]);
            setActiveBookId(withCover.id);
          } catch (uploadErr) {
            // Fall back to local IndexedDB on any cloud upload failure so the reader is never blocked
            setUploadProgress({
              fileName: file.name,
              phase: 'saving',
              loaded: bytes.byteLength,
              total: bytes.byteLength,
              percent: 100,
            });
            const id = `pdf-${Date.now()}-${Math.random().toString(36).slice(2, 8)}`;
            await savePdfBytes(id, bytes);
            const localBook: BookRecord = {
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
              isCloud: false,
            };
            setBooks((prev) => [localBook, ...prev]);
            setActiveBookId(id);

            if (uploadErr instanceof ApiError && uploadErr.status === 429) {
              setErrorMessage(
                'Cloud daily storage quota reached (resets midnight Pacific). Saved on this device instead.'
              );
            } else {
              const reason =
                uploadErr instanceof Error && uploadErr.message.trim()
                  ? uploadErr.message.trim().replace(/\.+$/, '')
                  : 'unavailable';
              setErrorMessage(`Cloud upload failed (${reason}). Saved on this device instead.`);
            }
          }
        } else {
          setUploadProgress({
            fileName: file.name,
            phase: 'saving',
            loaded: bytes.byteLength,
            total: bytes.byteLength,
            percent: 100,
          });
          const id = `pdf-${Date.now()}-${Math.random().toString(36).slice(2, 8)}`;
          await savePdfBytes(id, bytes);
          const localBook: BookRecord = {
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
            isCloud: false,
          };
          setBooks((prev) => [localBook, ...prev]);
          setActiveBookId(id);
        }
      } catch (err) {
        setErrorMessage(
          err instanceof Error ? err.message : 'Could not open that PDF file.'
        );
      } finally {
        setIsImporting(false);
        setUploadProgress(null);
      }
    },
    [user, cloudSyncEnabled]
  );

  // Android WebView hooks: hardware back button and ACTION_VIEW incoming PDF files
  useEffect(() => {
    const win = window as unknown as {
      __readsHandleBack?: () => boolean;
      __readsOpenIncomingPdf?: (fileName: string, base64: string) => void;
    };
    win.__readsHandleBack = () => {
      if (archiveOpen) {
        setArchiveOpen(false);
        setPendingArchiveBook(null);
        setArchiveError(null);
        return true;
      }
      if (activeBookId) {
        setActiveBookId(null);
        return true;
      }
      return false;
    };
    win.__readsOpenIncomingPdf = (fileName: string, base64: string) => {
      try {
        const binary = atob(base64);
        const bytes = new Uint8Array(binary.length);
        for (let i = 0; i < binary.length; i += 1) {
          bytes[i] = binary.charCodeAt(i);
        }
        const safeName =
          fileName && detectFileType(fileName)
            ? fileName
            : `${fileName || 'document'}.pdf`;
        const detected = detectFileType(safeName);
        const mime =
          detected === 'md'
            ? 'text/markdown'
            : detected === 'docx'
              ? 'application/vnd.openxmlformats-officedocument.wordprocessingml.document'
              : 'application/pdf';
        const file = new File([bytes], safeName, { type: mime });
        void handleImportFile(file);
      } catch {
        setErrorMessage('Could not read the incoming PDF file.');
      }
    };
    return () => {
      delete win.__readsHandleBack;
      delete win.__readsOpenIncomingPdf;
    };
  }, [activeBookId, archiveOpen, handleImportFile]);

  // Explicit 1-click upload for moving a local book to cloud storage
  const handleSyncBookToCloud = useCallback(
    async (bookId: string) => {
      if (!user || !cloudSyncEnabled) return;
      const target = books.find((b) => b.id === bookId);
      if (!target || target.isCloud || target.isSample) return;

      setSyncingBookId(bookId);
      setErrorMessage(null);
      try {
        const bytes = await loadPdfBytes(target);
        if (!bytes) throw new Error('Could not read local PDF bytes.');
        setUploadProgress({
          fileName: target.fileName,
          phase: 'uploading',
          loaded: 0,
          total: bytes.byteLength,
          percent: 0,
        });
        const created = await uploadCloudPdf({
          bytes,
          fileName: target.fileName,
          title: target.title,
          author: target.author,
          pageCount: target.pageCount,
          onProgress: (loaded, total) => {
            setUploadProgress({
              fileName: target.fileName,
              phase: loaded >= total ? 'saving' : 'uploading',
              loaded,
              total,
              percent: computeUploadPercent(loaded, total),
            });
          },
        });
        if (target.currentPage > 1 || target.reflowOffset > 0) {
          await patchCloudBookProgress(created.id, target.currentPage, target.reflowOffset).catch(() => undefined);
        }
        if (target.bookmarks.length > 0) {
          await patchCloudBookBookmarks(
            created.id,
            target.bookmarks.map((bm) => bm.page)
          ).catch(() => undefined);
        }
        await deletePdfBytes(bookId);
        const synced: BookRecord = {
          ...created,
          currentPage: target.currentPage,
          reflowOffset: target.reflowOffset,
          bookmarks: target.bookmarks,
          coverDataUrl: target.coverDataUrl,
          isCloud: true,
        };
        setBooks((prev) => prev.map((b) => (b.id === bookId ? synced : b)));
        if (activeBookId === bookId) setActiveBookId(synced.id);
      } catch (err) {
        setErrorMessage(
          err instanceof Error ? err.message : 'Could not upload book to cloud.'
        );
      } finally {
        setSyncingBookId(null);
        setUploadProgress(null);
      }
    },
    [user, cloudSyncEnabled, books, activeBookId]
  );

  const handleOpenBook = useCallback(
    (book: BookRecord) => {
      setErrorMessage(null);
      setBooks((prev) =>
        prev.map((item) =>
          item.id === book.id ? { ...item, lastOpenedAt: Date.now() } : item
        )
      );
      setActiveBookId(book.id);
      if (book.isCloud && user && cloudSyncEnabled) {
        void markCloudBookOpened(book.id).catch(() => undefined);
      }
    },
    [user, cloudSyncEnabled]
  );

  const handleRemoveBook = useCallback(
    async (id: string) => {
      const target = books.find((b) => b.id === id);
      if (!target) return;

      try {
        if (target.isSample && target.sampleKey) {
          dismissSampleKey(target.sampleKey);
        } else if (target.isCloud && user) {
          await deleteCloudBook(id);
        } else {
          await deletePdfBytes(id);
        }
        setBooks((prev) => prev.filter((item) => item.id !== id));
        if (activeBookId === id) {
          setActiveBookId(null);
        }
      } catch (err) {
        setErrorMessage(err instanceof Error ? err.message : 'Could not remove book.');
      }
    },
    [books, activeBookId, user]
  );

  const handleProgressChange = useCallback(
    (bookId: string, page: number, reflowOffset: number) => {
      let isCloud = false;
      setBooks((prev) => {
        const idx = prev.findIndex((b) => b.id === bookId);
        if (idx === -1) return prev;
        const curr = prev[idx];
        isCloud = Boolean(curr.isCloud);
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

      if (isCloud && user && cloudSyncEnabled) {
        if (progressTimerRef.current) window.clearTimeout(progressTimerRef.current);
        progressTimerRef.current = window.setTimeout(() => {
          void patchCloudBookProgress(bookId, page, reflowOffset).catch(() => undefined);
        }, 1200);
      }
    },
    [user, cloudSyncEnabled]
  );

  const handleToggleBookmark = useCallback(
    (bookId: string, page: number) => {
      let nextPages: number[] | null = null;
      let isCloud = false;
      setBooks((prev) =>
        prev.map((b) => {
          if (b.id !== bookId) return b;
          isCloud = Boolean(b.isCloud);
          const nextBookmarks = toggleBookmarkList(b.bookmarks, page);
          nextPages = nextBookmarks.map((bm) => bm.page);
          return { ...b, bookmarks: nextBookmarks };
        })
      );
      if (isCloud && user && cloudSyncEnabled && nextPages !== null) {
        void patchCloudBookBookmarks(bookId, nextPages).catch(() => undefined);
      }
    },
    [user, cloudSyncEnabled]
  );

  const handleRemoveBookmark = useCallback(
    (bookId: string, page: number) => {
      let nextPages: number[] | null = null;
      let isCloud = false;
      setBooks((prev) =>
        prev.map((b) => {
          if (b.id !== bookId) return b;
          isCloud = Boolean(b.isCloud);
          const nextBookmarks = b.bookmarks.filter((bm) => bm.page !== page);
          nextPages = nextBookmarks.map((bm) => bm.page);
          return { ...b, bookmarks: nextBookmarks };
        })
      );
      if (isCloud && user && cloudSyncEnabled && nextPages !== null) {
        void patchCloudBookBookmarks(bookId, nextPages).catch(() => undefined);
      }
    },
    [user, cloudSyncEnabled]
  );

  const loadArchiveStateAndBooks = useCallback(async () => {
    if (!user) return;
    setArchiveLoading(true);
    setArchiveError(null);
    try {
      const status = await fetchArchiveStatus();
      setArchiveConfigured(status.configured);
      setArchiveUnlocked(status.unlocked);
      setArchiveCount(status.count);
      if (status.unlocked) {
        const list = await fetchArchivedBooks();
        setArchivedBooks(list);
      } else {
        setArchivedBooks([]);
      }
    } catch (err) {
      setArchiveError(err instanceof Error ? err.message : 'Could not check archive.');
    } finally {
      setArchiveLoading(false);
    }
  }, [user]);

  const handleOpenArchive = useCallback(() => {
    setArchiveError(null);
    setPendingArchiveBook(null);
    setArchiveOpen(true);
    if (user) {
      void loadArchiveStateAndBooks();
    }
  }, [user, loadArchiveStateAndBooks]);

  const performArchiveMove = useCallback(
    async (book: BookRecord) => {
      if (!user) return;
      let targetCloudId = book.id;
      if (!book.isCloud) {
        const bytes = await loadPdfBytes(book);
        if (!bytes) throw new Error('Could not read local PDF bytes.');
        const created = await uploadCloudPdf({
          bytes,
          fileName: book.fileName,
          title: book.title,
          author: book.author,
          pageCount: book.pageCount,
        });
        targetCloudId = created.id;
        if (book.isSample && book.sampleKey) {
          dismissSampleKey(book.sampleKey);
        } else {
          await deletePdfBytes(book.id);
        }
      }
      await moveBookToArchive(targetCloudId);
      setBooks((prev) => prev.filter((b) => b.id !== book.id));
      const updated = await fetchArchivedBooks();
      setArchivedBooks(updated);
      setArchiveCount(updated.length);
      if (activeBookId === book.id) setActiveBookId(null);
    },
    [user, activeBookId]
  );

  const handleRequestArchiveBook = useCallback(
    async (book: BookRecord) => {
      setErrorMessage(null);
      setArchiveError(null);
      if (!user) {
        setPendingArchiveBook(book);
        setArchiveOpen(true);
        return;
      }
      if (!archiveConfigured || !archiveUnlocked) {
        setPendingArchiveBook(book);
        setArchiveOpen(true);
        await loadArchiveStateAndBooks();
        return;
      }
      try {
        await performArchiveMove(book);
      } catch (err) {
        setErrorMessage(err instanceof Error ? err.message : 'Could not archive book.');
      }
    },
    [user, archiveConfigured, archiveUnlocked, loadArchiveStateAndBooks, performArchiveMove]
  );

  const handleSetupArchivePassword = useCallback(
    async (password: string) => {
      setArchiveError(null);
      try {
        await setupArchivePassword(password);
        setArchiveConfigured(true);
        setArchiveUnlocked(true);
        if (pendingArchiveBook) {
          const target = pendingArchiveBook;
          setPendingArchiveBook(null);
          await performArchiveMove(target);
          setArchiveOpen(false);
        } else {
          const list = await fetchArchivedBooks();
          setArchivedBooks(list);
        }
      } catch (err) {
        setArchiveError(err instanceof Error ? err.message : 'Could not save password.');
      }
    },
    [pendingArchiveBook, performArchiveMove]
  );

  const handleUnlockArchive = useCallback(
    async (password: string) => {
      setArchiveError(null);
      try {
        await unlockArchive(password);
        setArchiveUnlocked(true);
        if (pendingArchiveBook) {
          const target = pendingArchiveBook;
          setPendingArchiveBook(null);
          await performArchiveMove(target);
          setArchiveOpen(false);
        } else {
          const list = await fetchArchivedBooks();
          setArchivedBooks(list);
          setArchiveCount(list.length);
        }
      } catch (err) {
        setArchiveError(err instanceof Error ? err.message : 'Incorrect password.');
      }
    },
    [pendingArchiveBook, performArchiveMove]
  );

  const handleLockArchive = useCallback(async () => {
    await lockArchive();
    setArchiveUnlocked(false);
    setArchivedBooks([]);
    setActiveBookId((curr) => {
      if (curr && archivedBooks.some((b) => b.id === curr)) return null;
      return curr;
    });
  }, [archivedBooks]);

  const handleChangeArchivePassword = useCallback(async (currentPw: string, newPw: string) => {
    setArchiveError(null);
    try {
      await changeArchivePassword(currentPw, newPw);
    } catch (err) {
      setArchiveError(err instanceof Error ? err.message : 'Could not update password.');
    }
  }, []);

  const handleRestoreArchivedBook = useCallback(async (bookId: string) => {
    setArchiveError(null);
    try {
      await restoreBookFromArchive(bookId);
      const restored = archivedBooks.find((b) => b.id === bookId);
      setArchivedBooks((prev) => prev.filter((b) => b.id !== bookId));
      setArchiveCount((c) => Math.max(0, c - 1));
      if (restored) {
        setBooks((prev) => [{ ...restored, isArchived: false, isCloud: true }, ...prev]);
      } else {
        await refreshCloudLibrary(false);
      }
    } catch (err) {
      setArchiveError(err instanceof Error ? err.message : 'Could not restore book.');
    }
  }, [archivedBooks, refreshCloudLibrary]);

  const handleDeleteArchivedBook = useCallback(async (bookId: string) => {
    setArchiveError(null);
    try {
      await deleteCloudBook(bookId);
      setArchivedBooks((prev) => prev.filter((b) => b.id !== bookId));
      setArchiveCount((c) => Math.max(0, c - 1));
    } catch (err) {
      setArchiveError(err instanceof Error ? err.message : 'Could not delete book.');
    }
  }, []);

  const handleRenameBook = useCallback(
    async (bookId: string, title: string) => {
      const target = books.find((b) => b.id === bookId);
      if (!target) return;
      setBooks((prev) => prev.map((b) => (b.id === bookId ? { ...b, title } : b)));
      if (target.isCloud && user) {
        await renameCloudBook(bookId, title).catch(() => undefined);
      }
    },
    [books, user]
  );

  const activeBook = activeBookId
    ? books.find((b) => b.id === activeBookId) ??
      archivedBooks.find((b) => b.id === activeBookId) ??
      null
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
          user={user}
          authReady={authReady}
          cloudSyncEnabled={cloudSyncEnabled}
          archiveCount={archiveCount}
          isSigningIn={isSigningIn}
          isImporting={isImporting}
          uploadProgress={uploadProgress}
          syncingBookId={syncingBookId}
          errorMessage={errorMessage}
          localOnly={import.meta.env.VITE_OFFLINE_ONLY === 'true'}
          onDismissError={() => setErrorMessage(null)}
          onSignIn={() => void handleSignIn()}
          onSignOut={() => void handleSignOut()}
          onToggleCloudSync={handleToggleCloudSync}
          onSyncBookToCloud={(id) => void handleSyncBookToCloud(id)}
          onOpenArchive={handleOpenArchive}
          onRequestArchiveBook={(b) => void handleRequestArchiveBook(b)}
          onRenameBook={(id, t) => void handleRenameBook(id, t)}
          onToggleTheme={handleToggleTheme}
          onImportFile={(f) => void handleImportFile(f)}
          onOpenBook={handleOpenBook}
          onRemoveBook={(id) => void handleRemoveBook(id)}
        />
      )}

      {archiveOpen && (
        <ArchiveDialog
          isSignedIn={Boolean(user)}
          configured={archiveConfigured}
          unlocked={archiveUnlocked}
          archiveCount={archiveCount}
          archivedBooks={archivedBooks}
          isLoading={archiveLoading}
          pendingArchiveBookTitle={pendingArchiveBook?.title ?? null}
          errorMessage={archiveError}
          onSignIn={() => void handleSignIn()}
          onSetupPassword={handleSetupArchivePassword}
          onUnlock={handleUnlockArchive}
          onLock={handleLockArchive}
          onChangePassword={handleChangeArchivePassword}
          onOpenBook={(b) => setActiveBookId(b.id)}
          onRestoreBook={handleRestoreArchivedBook}
          onDeleteBook={handleDeleteArchivedBook}
          onClose={() => {
            setArchiveOpen(false);
            setPendingArchiveBook(null);
            setArchiveError(null);
          }}
        />
      )}
    </>
  );
}
