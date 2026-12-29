import {
  useEffect,
  useRef,
  useState,
  type DragEvent,
  type FormEvent,
  type MouseEvent as ReactMouseEvent,
  type PointerEvent as ReactPointerEvent,
} from 'react';
import {
  BookOpen,
  CloudUpload,
  Lock,
  LogOut,
  Moon,
  MoreHorizontal,
  Pencil,
  Plus,
  Sun,
  Trash2,
  Upload,
  X,
} from 'lucide-react';
import type { User } from 'firebase/auth';
import type { BookRecord, ThemeTone, UploadProgress } from '../types';
import {
  computeProgressPercent,
  formatFileSize,
  getPdfCanvasFilter,
  isDarkTheme,
} from '../utils/readerMath';
import { getSquircleClipPath, getSuperellipseClipPath } from '../utils/squircle';
import { Squircle } from './Squircle';

interface LibraryViewProps {
  books: BookRecord[];
  theme: ThemeTone;
  user: User | null;
  authReady: boolean;
  cloudSyncEnabled: boolean;
  archiveCount: number;
  isSigningIn: boolean;
  isImporting: boolean;
  uploadProgress: UploadProgress | null;
  syncingBookId: string | null;
  errorMessage: string | null;
  localOnly?: boolean;
  onDismissError: () => void;
  onSignIn: () => void;
  onSignOut: () => void;
  onToggleCloudSync: (enabled: boolean) => void;
  onSyncBookToCloud: (bookId: string) => void;
  onOpenArchive: () => void;
  onRequestArchiveBook: (book: BookRecord) => void;
  onRenameBook: (bookId: string, title: string) => void;
  onToggleTheme: () => void;
  onImportFile: (file: File) => void;
  onOpenBook: (book: BookRecord) => void;
  onRemoveBook: (id: string) => void;
}

export function LibraryView({
  books,
  theme,
  user,
  authReady,
  cloudSyncEnabled,
  archiveCount,
  isSigningIn,
  isImporting,
  uploadProgress,
  syncingBookId,
  errorMessage,
  localOnly = false,
  onDismissError,
  onSignIn,
  onSignOut,
  onToggleCloudSync,
  onSyncBookToCloud,
  onOpenArchive,
  onRequestArchiveBook,
  onRenameBook,
  onToggleTheme,
  onImportFile,
  onOpenBook,
  onRemoveBook,
}: LibraryViewProps) {
  const fileInputRef = useRef<HTMLInputElement>(null);
  const [isDragging, setIsDragging] = useState(false);
  const [accountOpen, setAccountOpen] = useState(false);
  const [menuBook, setMenuBook] = useState<{ book: BookRecord; x: number; y: number } | null>(null);
  const [renaming, setRenaming] = useState(false);
  const [renameValue, setRenameValue] = useState('');
  const [confirmDelete, setConfirmDelete] = useState(false);

  const dragDepthRef = useRef(0);
  const longPressTimerRef = useRef<number | null>(null);
  const longPressOriginRef = useRef<{ x: number; y: number } | null>(null);
  const longPressFiredRef = useRef(false);
  const dark = isDarkTheme(theme);

  const sortedBooks = [...books].sort((a, b) => {
    const aRecent = a.lastOpenedAt || 0;
    const bRecent = b.lastOpenedAt || 0;
    if (aRecent !== bRecent) return bRecent - aRecent;
    return b.addedAt - a.addedAt;
  });

  // Effortless single-tap continue target if user has already started reading something
  const continueBook =
    sortedBooks.find((b) => b.currentPage > 1 || b.reflowOffset > 0.01) ?? null;

  useEffect(() => {
    return () => {
      if (longPressTimerRef.current) window.clearTimeout(longPressTimerRef.current);
    };
  }, []);

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        setMenuBook(null);
        setAccountOpen(false);
      }
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, []);

  const openBookMenu = (book: BookRecord, x: number, y: number) => {
    setRenaming(false);
    setRenameValue(book.title);
    setConfirmDelete(false);
    setMenuBook({ book, x, y });
  };

  const clearLongPress = () => {
    if (longPressTimerRef.current) {
      window.clearTimeout(longPressTimerRef.current);
      longPressTimerRef.current = null;
    }
    longPressOriginRef.current = null;
  };

  const handleCardPointerDown = (book: BookRecord, e: ReactPointerEvent<HTMLButtonElement>) => {
    if (e.button !== 0) return;
    longPressFiredRef.current = false;
    clearLongPress();
    const originX = e.clientX;
    const originY = e.clientY;
    longPressOriginRef.current = { x: originX, y: originY };
    longPressTimerRef.current = window.setTimeout(() => {
      longPressFiredRef.current = true;
      longPressTimerRef.current = null;
      if (typeof navigator !== 'undefined' && navigator.vibrate) {
        try {
          navigator.vibrate(12);
        } catch {
          // Ignore haptics errors
        }
      }
      openBookMenu(book, originX, originY);
    }, 460);
  };

  const handleCardPointerMove = (e: ReactPointerEvent<HTMLButtonElement>) => {
    if (!longPressOriginRef.current) return;
    const dx = e.clientX - longPressOriginRef.current.x;
    const dy = e.clientY - longPressOriginRef.current.y;
    if (Math.hypot(dx, dy) > 10) {
      clearLongPress();
    }
  };

  const handleCardPointerEnd = () => {
    clearLongPress();
  };

  const handleCardContextMenu = (book: BookRecord, e: ReactMouseEvent<HTMLElement>) => {
    e.preventDefault();
    e.stopPropagation();
    clearLongPress();
    openBookMenu(book, e.clientX, e.clientY);
  };

  const handleDragEnter = (e: DragEvent<HTMLDivElement>) => {
    e.preventDefault();
    dragDepthRef.current += 1;
    if (e.dataTransfer.types.includes('Files')) {
      setIsDragging(true);
    }
  };

  const handleDragOver = (e: DragEvent<HTMLDivElement>) => {
    e.preventDefault();
    e.dataTransfer.dropEffect = 'copy';
  };

  const handleDragLeave = (e: DragEvent<HTMLDivElement>) => {
    e.preventDefault();
    dragDepthRef.current -= 1;
    if (dragDepthRef.current <= 0) {
      dragDepthRef.current = 0;
      setIsDragging(false);
    }
  };

  const handleDrop = (e: DragEvent<HTMLDivElement>) => {
    e.preventDefault();
    dragDepthRef.current = 0;
    setIsDragging(false);
    const file = e.dataTransfer.files?.[0];
    if (file) {
      onImportFile(file);
    }
  };

  const triggerPicker = () => {
    fileInputRef.current?.click();
  };

  const handleRenameSubmit = (e: FormEvent) => {
    e.preventDefault();
    if (!menuBook) return;
    const trimmed = renameValue.trim();
    if (trimmed && trimmed !== menuBook.book.title) {
      onRenameBook(menuBook.book.id, trimmed);
    }
    setMenuBook(null);
  };

  const userInitial = (user?.displayName || user?.email || 'R').trim().charAt(0).toUpperCase();

  // Compute safe desktop menu coordinates
  const menuStyle = (() => {
    if (!menuBook) return {};
    const vw = typeof window !== 'undefined' ? window.innerWidth : 1024;
    const vh = typeof window !== 'undefined' ? window.innerHeight : 768;
    if (vw < 768) return {};
    const width = 236;
    const estH = 240;
    const left = Math.min(vw - width - 12, Math.max(12, menuBook.x));
    const top = Math.min(vh - estH - 12, Math.max(12, menuBook.y));
    return { left: `${left}px`, top: `${top}px`, width: `${width}px` };
  })();

  return (
    <div
      className="min-h-full flex flex-col bg-[var(--bg-canvas)] text-[var(--ink-primary)] transition-colors duration-200"
      onDragEnter={handleDragEnter}
      onDragOver={handleDragOver}
      onDragLeave={handleDragLeave}
      onDrop={handleDrop}
    >
      <input
        ref={fileInputRef}
        type="file"
        accept=".pdf,.md,.markdown,.mdown,.mkd,.txt,.docx,application/pdf,text/markdown,text/plain,application/vnd.openxmlformats-officedocument.wordprocessingml.document"
        className="hidden"
        aria-label="Open PDF, Markdown, or DOCX file"
        onChange={(e) => {
          const file = e.target.files?.[0];
          if (file) {
            onImportFile(file);
          }
          e.target.value = '';
        }}
      />

      {/* Minimal single-row header */}
      <header className="sticky top-0 z-20 border-b border-[var(--border-hairline)] bg-[var(--bg-canvas)]/95 backdrop-blur-sm pt-safe">
        <div className="max-w-5xl mx-auto px-5 md:px-10 h-14 flex items-center justify-between gap-4">
          <h1 className="font-reading-serif text-xl font-medium tracking-tight whitespace-nowrap shrink-0">
            reads
          </h1>

          <div className="flex items-center gap-1.5 sm:gap-2 shrink-0">
            {!localOnly && (
              <button
                type="button"
                onClick={onOpenArchive}
                aria-label="Open archive"
                title="Archive"
                className="relative min-w-[38px] min-h-[38px] flex items-center justify-center rounded-xl text-[var(--ink-secondary)] hover:text-[var(--ink-primary)] hover:bg-[var(--bg-elevated)] active:scale-[0.95] transition-all"
              >
                <Lock className="w-[17px] h-[17px]" />
                {archiveCount > 0 && (
                  <span
                    aria-hidden="true"
                    className="absolute top-2 right-2 w-1.5 h-1.5 rounded-full bg-[var(--accent)]"
                  />
                )}
              </button>
            )}

            <button
              type="button"
              onClick={onToggleTheme}
              aria-label={dark ? 'Switch to light paper mode' : 'Switch to dark night mode'}
              title={dark ? 'Paper mode' : 'Night mode'}
              className="min-w-[38px] min-h-[38px] flex items-center justify-center rounded-xl text-[var(--ink-secondary)] hover:text-[var(--ink-primary)] hover:bg-[var(--bg-elevated)] active:scale-[0.95] transition-all"
            >
              {dark ? <Sun className="w-[18px] h-[18px]" /> : <Moon className="w-[18px] h-[18px]" />}
            </button>

            {authReady && (
              user ? (
                <div className="relative">
                  <button
                    type="button"
                    onClick={() => setAccountOpen((v) => !v)}
                    aria-label="Account and cloud sync"
                    aria-expanded={accountOpen}
                    className="w-[36px] h-[36px] flex items-center justify-center bg-[var(--bg-surface)] text-xs font-medium text-[var(--ink-primary)] hover:bg-[var(--bg-elevated)] active:scale-[0.95] transition-all"
                    style={{
                      clipPath: getSuperellipseClipPath({ width: 36, height: 36, exponent: 4.4 }),
                      boxShadow: 'inset 0 0 0 1px var(--border-strong)',
                    }}
                  >
                    {userInitial}
                  </button>
                  {accountOpen && (
                    <>
                      <button
                        type="button"
                        aria-label="Close account menu"
                        onClick={() => setAccountOpen(false)}
                        className="fixed inset-0 z-30 cursor-default bg-transparent"
                      />
                      <div
                        role="menu"
                        className="morph-popover absolute right-0 mt-2 w-64 z-40 origin-top-right"
                      >
                        <Squircle
                          radius={18}
                          smoothing={0.68}
                          strokeColor="var(--border-hairline)"
                          strokeWidth={1}
                          innerClassName="bg-[var(--bg-surface)] p-3.5 space-y-3"
                        >
                          <div className="min-w-0 px-1">
                            <div className="text-sm font-medium truncate text-[var(--ink-primary)]">
                              {user.displayName || 'Reader'}
                            </div>
                            {user.email && (
                              <div className="text-xs truncate text-[var(--ink-secondary)]">
                                {user.email}
                              </div>
                            )}
                          </div>

                          <div className="border-t border-[var(--border-hairline)] pt-3 px-1">
                            <button
                              type="button"
                              role="switch"
                              aria-checked={cloudSyncEnabled}
                              onClick={() => onToggleCloudSync(!cloudSyncEnabled)}
                              className="w-full flex items-center justify-between gap-3 py-1 text-left rounded-md"
                            >
                              <div className="min-w-0">
                                <div className="text-xs font-medium text-[var(--ink-primary)]">
                                  Cloud sync
                                </div>
                                <div className="text-[11px] text-[var(--ink-muted)]">
                                  {cloudSyncEnabled
                                    ? 'Uploads & progress sync'
                                    : 'On-device only (cloud readable)'}
                                </div>
                              </div>
                              <span
                                aria-hidden="true"
                                className={`relative w-10 h-6 shrink-0 flex items-center transition-colors duration-200 ${
                                  cloudSyncEnabled ? 'bg-[var(--accent)]' : 'bg-[var(--border-strong)]'
                                }`}
                                style={{
                                  clipPath: getSquircleClipPath({
                                    width: 40,
                                    height: 24,
                                    radius: 12,
                                    smoothing: 0.7,
                                  }),
                                }}
                              >
                                <span
                                  className="w-[18px] h-[18px] bg-[var(--bg-canvas)] transition-transform duration-200"
                                  style={{
                                    transform: cloudSyncEnabled ? 'translateX(19px)' : 'translateX(3px)',
                                    clipPath: getSuperellipseClipPath({
                                      width: 18,
                                      height: 18,
                                      exponent: 4.5,
                                    }),
                                    transitionTimingFunction: 'cubic-bezier(0.22, 1, 0.36, 1)',
                                  }}
                                />
                              </span>
                            </button>
                          </div>

                          <div className="border-t border-[var(--border-hairline)] pt-2">
                            <button
                              type="button"
                              role="menuitem"
                              onClick={() => {
                                setAccountOpen(false);
                                onSignOut();
                              }}
                              className="w-full min-h-[36px] px-2 flex items-center gap-2 rounded-lg text-xs text-[var(--ink-secondary)] hover:text-[var(--ink-primary)] hover:bg-[var(--bg-elevated)] transition-colors"
                            >
                              <LogOut className="w-3.5 h-3.5" />
                              <span>Sign out</span>
                            </button>
                          </div>
                        </Squircle>
                      </div>
                    </>
                  )}
                </div>
              ) : (
                <button
                  type="button"
                  onClick={onSignIn}
                  disabled={isSigningIn}
                  className="min-h-[36px] px-3 text-xs font-medium text-[var(--ink-secondary)] hover:text-[var(--ink-primary)] rounded-xl border border-[var(--border-hairline)] hover:border-[var(--border-strong)] active:scale-[0.97] transition-all whitespace-nowrap shrink-0 disabled:opacity-60"
                >
                  {isSigningIn ? 'Signing in' : 'Sign in'}
                </button>
              )
            )}

            <button
              type="button"
              onClick={triggerPicker}
              disabled={isImporting}
              className="min-h-[36px] px-3.5 flex items-center gap-2 bg-[var(--ink-primary)] text-[var(--ink-inverse)] text-xs font-medium whitespace-nowrap shrink-0 hover:opacity-90 active:scale-[0.97] disabled:opacity-60 transition-all"
              style={{ borderRadius: '11px' }}
            >
              <Plus className="w-3.5 h-3.5" />
              <span>
                {isImporting
                  ? uploadProgress?.phase === 'uploading'
                    ? `${uploadProgress.percent}%`
                    : 'Adding'
                  : 'Add file'}
              </span>
            </button>
          </div>
        </div>
      </header>

      <main className="flex-1 w-full max-w-5xl mx-auto px-5 md:px-10 py-8 md:py-12">
        {errorMessage && (
          <div role="alert" className="mb-8">
            <Squircle
              radius={14}
              smoothing={0.65}
              strokeColor="var(--danger)"
              strokeWidth={1}
              innerClassName="px-4 py-3 bg-[var(--bg-surface)] flex items-center justify-between gap-4 text-sm"
            >
              <span className="text-[var(--ink-primary)]">{errorMessage}</span>
              <button
                type="button"
                onClick={onDismissError}
                className="text-xs text-[var(--ink-secondary)] hover:text-[var(--ink-primary)] whitespace-nowrap shrink-0"
              >
                Dismiss
              </button>
            </Squircle>
          </div>
        )}

        {/* Calm byte-level upload / import progress card */}
        {uploadProgress && (
          <div role="status" aria-live="polite" className="mb-8 morph-popover">
            <Squircle
              radius={16}
              smoothing={0.68}
              strokeColor="var(--border-hairline)"
              strokeWidth={1}
              innerClassName="px-4 py-3.5 bg-[var(--bg-surface)] space-y-2.5"
            >
              <div className="flex items-center justify-between gap-4 text-xs">
                <div className="min-w-0 flex items-center gap-2">
                  <Upload className="w-3.5 h-3.5 text-[var(--accent)] shrink-0" />
                  <span className="truncate font-medium text-[var(--ink-primary)]">
                    {uploadProgress.fileName}
                  </span>
                </div>
                <span className="tabular-nums text-[var(--ink-secondary)] whitespace-nowrap shrink-0">
                  {uploadProgress.phase === 'reading' && 'Reading…'}
                  {uploadProgress.phase === 'uploading' &&
                    `Uploading · ${uploadProgress.percent}%`}
                  {uploadProgress.phase === 'saving' && 'Saving…'}
                  {uploadProgress.phase === 'opening' && 'Opening…'}
                </span>
              </div>

              <div
                role="progressbar"
                aria-label="PDF upload progress"
                aria-valuemin={0}
                aria-valuemax={100}
                aria-valuenow={
                  uploadProgress.phase === 'reading' ? 0 : uploadProgress.percent
                }
                className="w-full h-[3px] rounded-full bg-[var(--border-hairline)] overflow-hidden"
              >
                <div
                  className="h-full bg-[var(--accent)] rounded-full transition-[width] duration-150 ease-out"
                  style={{
                    width: `${
                      uploadProgress.phase === 'reading'
                        ? 8
                        : Math.max(4, uploadProgress.percent)
                    }%`,
                  }}
                />
              </div>

              {uploadProgress.total > 0 && uploadProgress.phase === 'uploading' && (
                <div className="text-[11px] tabular-nums text-[var(--ink-muted)]">
                  {formatFileSize(uploadProgress.loaded)} of {formatFileSize(uploadProgress.total)}
                </div>
              )}
            </Squircle>
          </div>
        )}

        {/* Effortless 1-tap Continue strip when user left off mid-book */}
        {continueBook && (
          <div className="mb-8">
            <button
              type="button"
              onClick={() => onOpenBook(continueBook)}
              className="w-full sm:w-auto text-left active:scale-[0.985] transition-transform"
            >
              <Squircle
                radius={16}
                smoothing={0.68}
                strokeColor="var(--border-hairline)"
                strokeWidth={1}
                innerClassName="px-4 py-3 bg-[var(--bg-surface)] hover:bg-[var(--bg-elevated)] transition-colors flex items-center gap-3.5"
              >
                <BookOpen className="w-4 h-4 text-[var(--accent)] shrink-0" />
                <div className="min-w-0">
                  <div className="text-xs text-[var(--ink-muted)] leading-tight">Continue</div>
                  <div className="text-sm font-reading-serif text-[var(--ink-primary)] truncate max-w-[260px] sm:max-w-[360px]">
                    {continueBook.title}
                    <span className="ml-2 font-ui text-xs text-[var(--ink-secondary)] tabular-nums">
                      p. {continueBook.currentPage}
                    </span>
                  </div>
                </div>
              </Squircle>
            </button>
          </div>
        )}

        {sortedBooks.length === 0 ? (
          <div className="py-24 flex flex-col items-center text-center gap-5">
            <p className="font-reading-serif text-xl text-[var(--ink-primary)]">No books yet</p>
            <button
              type="button"
              onClick={triggerPicker}
              className="mt-1 min-h-[44px] px-5 flex items-center gap-2 rounded-xl border border-[var(--border-strong)] bg-[var(--bg-surface)] text-sm font-medium hover:bg-[var(--bg-elevated)] active:scale-[0.97] transition-all"
            >
              <Upload className="w-4 h-4" />
              <span>Choose PDF</span>
            </button>
          </div>
        ) : (
          <section aria-label="Library">
            <div className="grid grid-cols-2 sm:grid-cols-3 md:grid-cols-4 gap-x-5 gap-y-10 md:gap-x-8 md:gap-y-12">
              {sortedBooks.map((book) => {
                const pct = computeProgressPercent(book.currentPage, book.pageCount);
                const started = book.currentPage > 1 || pct > 0;
                const canPushToCloud = Boolean(user && cloudSyncEnabled && !book.isCloud && !book.isSample);
                const isSyncingThis = syncingBookId === book.id;

                return (
                  <article
                    key={book.id}
                    className="group flex flex-col no-callout"
                    onContextMenu={(e) => handleCardContextMenu(book, e)}
                  >
                    <div className="relative">
                      <button
                        type="button"
                        onContextMenu={(e) => handleCardContextMenu(book, e)}
                        onPointerDown={(e) => handleCardPointerDown(book, e)}
                        onPointerMove={handleCardPointerMove}
                        onPointerUp={handleCardPointerEnd}
                        onPointerCancel={handleCardPointerEnd}
                        onClick={() => {
                          if (longPressFiredRef.current) {
                            longPressFiredRef.current = false;
                            return;
                          }
                          onOpenBook(book);
                        }}
                        aria-label={`Open ${book.title}, page ${book.currentPage} of ${book.pageCount}`}
                        className="no-callout block w-full text-left transition-transform duration-200 ease-out group-hover:-translate-y-0.5 active:scale-[0.98] focus-visible:outline-1 focus-visible:outline-offset-4 focus-visible:outline-[var(--accent)] rounded-2xl"
                      >
                        <Squircle
                          radius={18}
                          smoothing={0.68}
                          strokeColor="var(--border-hairline)"
                          strokeWidth={1}
                          className="w-full aspect-[3/4.15]"
                          innerClassName="bg-[var(--bg-surface)] overflow-hidden"
                        >
                          {book.coverDataUrl ? (
                            <img
                              src={book.coverDataUrl}
                              alt={book.title}
                              draggable={false}
                              className="w-full h-full object-cover object-top pointer-events-none"
                              style={{ filter: getPdfCanvasFilter(theme, 'tone') }}
                            />
                          ) : (
                            <div className="w-full h-full p-5 md:p-6 flex flex-col justify-between bg-[var(--bg-surface)]">
                              <span className="font-reading-serif text-lg md:text-[20px] leading-[1.22] tracking-tight text-[var(--ink-primary)] line-clamp-4">
                                {book.title}
                              </span>
                              <div className="pt-3 border-t border-[var(--border-hairline)] flex items-center justify-between gap-2">
                                <span className="text-[11px] text-[var(--ink-secondary)] truncate">
                                  {book.author ||
                                    (book.fileType === 'md'
                                      ? 'Markdown'
                                      : book.fileType === 'docx'
                                        ? 'DOCX'
                                        : 'PDF')}
                                </span>
                              </div>
                            </div>
                          )}
                        </Squircle>
                      </button>

                      {/* Progress hairline */}
                      {started && (
                        <div className="w-full h-[2px] bg-[var(--border-hairline)] mt-2.5 overflow-hidden rounded-full">
                          <div
                            className="h-full bg-[var(--accent)] transition-all duration-300"
                            style={{ width: `${Math.max(4, pct)}%` }}
                          />
                        </div>
                      )}
                    </div>

                    <div className={`flex items-start justify-between gap-1.5 ${started ? 'mt-2' : 'mt-3'}`}>
                      <div className="min-w-0 flex-1">
                        <button
                          type="button"
                          onContextMenu={(e) => handleCardContextMenu(book, e)}
                          onClick={() => onOpenBook(book)}
                          className="text-left w-full rounded-sm no-callout"
                        >
                          <h2 className="font-reading-serif text-[15px] leading-snug text-[var(--ink-primary)] line-clamp-2 group-hover:underline decoration-[var(--border-strong)] underline-offset-2">
                            {book.title}
                          </h2>
                        </button>
                        <div className="mt-1 flex items-center flex-wrap gap-x-1.5 gap-y-0.5 text-xs text-[var(--ink-secondary)] tabular-nums">
                          <span>
                            {book.currentPage}/{book.pageCount}
                          </span>
                          <span aria-hidden="true">·</span>
                          <span>{pct}%</span>
                          {book.isCloud && (
                            <>
                              <span aria-hidden="true">·</span>
                              <span className="text-[var(--ink-muted)]">Cloud</span>
                            </>
                          )}
                          {!book.isCloud && !book.isSample && (
                            <>
                              <span aria-hidden="true">·</span>
                              <span className="text-[var(--ink-muted)]">Device</span>
                            </>
                          )}
                          {book.fileSize > 0 && (
                            <>
                              <span aria-hidden="true">·</span>
                              <span className="text-[var(--ink-muted)]">{formatFileSize(book.fileSize)}</span>
                            </>
                          )}
                        </div>
                      </div>

                      <div className="flex items-center shrink-0 -mr-1.5 -mt-0.5">
                        {canPushToCloud && (
                          <button
                            type="button"
                            disabled={isSyncingThis}
                            onClick={() => onSyncBookToCloud(book.id)}
                            aria-label={`Upload ${book.title} to cloud`}
                            title="Save to cloud"
                            className="min-w-[30px] min-h-[30px] flex items-center justify-center rounded-lg text-[var(--ink-muted)] hover:text-[var(--accent)] hover:bg-[var(--bg-elevated)] opacity-100 md:opacity-0 md:group-hover:opacity-100 transition-all disabled:opacity-50"
                          >
                            <CloudUpload className="w-3.5 h-3.5" />
                          </button>
                        )}
                        <button
                          type="button"
                          onClick={(e) => {
                            const rect = e.currentTarget.getBoundingClientRect();
                            openBookMenu(book, rect.left, rect.bottom + 6);
                          }}
                          aria-label={`Actions for ${book.title}`}
                          className="min-w-[30px] min-h-[30px] flex items-center justify-center rounded-lg text-[var(--ink-muted)] hover:text-[var(--ink-primary)] hover:bg-[var(--bg-elevated)] opacity-100 md:opacity-0 md:group-hover:opacity-100 transition-all"
                        >
                          <MoreHorizontal className="w-4 h-4" />
                        </button>
                      </div>
                    </div>
                  </article>
                );
              })}
            </div>
          </section>
        )}
      </main>

      {/* Custom Long-Press / Right-Click Book Action Menu (replaces native Chrome context menu) */}
      {menuBook && (
        <>
          <button
            type="button"
            aria-label="Close book menu"
            onClick={() => setMenuBook(null)}
            className="morph-backdrop fixed inset-0 z-40 cursor-default bg-black/30 md:bg-transparent"
          />
          <div
            role="menu"
            aria-label={`Actions for ${menuBook.book.title}`}
            className="morph-sheet fixed z-50 bottom-2.5 left-2.5 right-2.5 md:bottom-auto md:right-auto origin-bottom md:origin-top-left"
            style={menuStyle}
          >
            <Squircle
              radius={20}
              smoothing={0.68}
              strokeColor="var(--border-strong)"
              strokeWidth={1}
              innerClassName="bg-[var(--bg-surface)] text-[var(--ink-primary)] p-2 pb-[max(0.5rem,env(safe-area-inset-bottom))]"
            >
              <div className="px-3 pt-2 pb-2.5 mb-1 border-b border-[var(--border-hairline)] flex items-center justify-between gap-2">
                <span className="text-xs font-medium truncate text-[var(--ink-primary)]">
                  {menuBook.book.title}
                </span>
                <button
                  type="button"
                  onClick={() => setMenuBook(null)}
                  aria-label="Close"
                  className="md:hidden w-6 h-6 flex items-center justify-center rounded-md text-[var(--ink-muted)]"
                >
                  <X className="w-3.5 h-3.5" />
                </button>
              </div>

              {renaming ? (
                <form onSubmit={handleRenameSubmit} className="p-2 space-y-2">
                  <input
                    type="text"
                    autoFocus
                    value={renameValue}
                    onChange={(e) => setRenameValue(e.target.value)}
                    maxLength={200}
                    className="w-full min-h-[38px] px-3 text-xs rounded-xl border border-[var(--border-strong)] bg-[var(--bg-canvas)] text-[var(--ink-primary)] focus:outline-none focus:border-[var(--accent)]"
                  />
                  <div className="flex gap-2">
                    <button
                      type="button"
                      onClick={() => setRenaming(false)}
                      className="flex-1 min-h-[34px] rounded-xl text-xs text-[var(--ink-secondary)] border border-[var(--border-hairline)] hover:bg-[var(--bg-elevated)]"
                    >
                      Cancel
                    </button>
                    <button
                      type="submit"
                      className="flex-1 min-h-[34px] rounded-xl text-xs font-medium bg-[var(--ink-primary)] text-[var(--ink-inverse)]"
                    >
                      Save
                    </button>
                  </div>
                </form>
              ) : (
                <div className="space-y-0.5">
                  <button
                    type="button"
                    role="menuitem"
                    onClick={() => {
                      const target = menuBook.book;
                      setMenuBook(null);
                      onOpenBook(target);
                    }}
                    className="w-full min-h-[40px] px-3 flex items-center gap-2.5 rounded-xl text-xs text-[var(--ink-primary)] hover:bg-[var(--bg-elevated)] transition-colors"
                  >
                    <BookOpen className="w-4 h-4 text-[var(--ink-secondary)]" />
                    <span>{menuBook.book.currentPage > 1 ? `Continue (p. ${menuBook.book.currentPage})` : 'Read'}</span>
                  </button>

                  <button
                    type="button"
                    role="menuitem"
                    onClick={() => setRenaming(true)}
                    className="w-full min-h-[40px] px-3 flex items-center gap-2.5 rounded-xl text-xs text-[var(--ink-primary)] hover:bg-[var(--bg-elevated)] transition-colors"
                  >
                    <Pencil className="w-4 h-4 text-[var(--ink-secondary)]" />
                    <span>Rename</span>
                  </button>

                  {Boolean(user && cloudSyncEnabled && !menuBook.book.isCloud && !menuBook.book.isSample) && (
                    <button
                      type="button"
                      role="menuitem"
                      onClick={() => {
                        const id = menuBook.book.id;
                        setMenuBook(null);
                        onSyncBookToCloud(id);
                      }}
                      className="w-full min-h-[40px] px-3 flex items-center gap-2.5 rounded-xl text-xs text-[var(--ink-primary)] hover:bg-[var(--bg-elevated)] transition-colors"
                    >
                      <CloudUpload className="w-4 h-4 text-[var(--ink-secondary)]" />
                      <span>Save to cloud</span>
                    </button>
                  )}

                  {!localOnly && (
                    <button
                      type="button"
                      role="menuitem"
                      onClick={() => {
                        const target = menuBook.book;
                        setMenuBook(null);
                        onRequestArchiveBook(target);
                      }}
                      className="w-full min-h-[40px] px-3 flex items-center gap-2.5 rounded-xl text-xs text-[var(--ink-primary)] hover:bg-[var(--bg-elevated)] transition-colors"
                    >
                      <Lock className="w-4 h-4 text-[var(--ink-secondary)]" />
                      <span>Move to Archive</span>
                    </button>
                  )}

                  {confirmDelete ? (
                    <button
                      type="button"
                      role="menuitem"
                      onClick={() => {
                        const id = menuBook.book.id;
                        setMenuBook(null);
                        onRemoveBook(id);
                      }}
                      className="w-full min-h-[40px] px-3 flex items-center gap-2.5 rounded-xl text-xs font-medium bg-[var(--danger)]/15 text-[var(--danger)] transition-colors"
                    >
                      <Trash2 className="w-4 h-4" />
                      <span>Confirm delete</span>
                    </button>
                  ) : (
                    <button
                      type="button"
                      role="menuitem"
                      onClick={() => setConfirmDelete(true)}
                      className="w-full min-h-[40px] px-3 flex items-center gap-2.5 rounded-xl text-xs text-[var(--danger)] hover:bg-[var(--bg-elevated)] transition-colors"
                    >
                      <Trash2 className="w-4 h-4" />
                      <span>Delete</span>
                    </button>
                  )}
                </div>
              )}
            </Squircle>
          </div>
        </>
      )}

      {/* Drag overlay */}
      {isDragging && (
        <div className="fixed inset-0 z-50 flex items-center justify-center p-4 pointer-events-none">
          <Squircle
            radius={28}
            smoothing={0.7}
            strokeColor="var(--accent)"
            strokeWidth={2}
            className="w-full h-full"
            innerClassName="bg-[var(--bg-canvas)]/92 flex items-center justify-center"
          >
            <p className="font-reading-serif text-xl text-[var(--ink-primary)]">
              {user && cloudSyncEnabled ? 'Release to upload to cloud' : 'Release to add PDF'}
            </p>
          </Squircle>
        </div>
      )}
    </div>
  );
}
