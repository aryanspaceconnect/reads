import { useRef, useState, type DragEvent } from 'react';
import { CloudUpload, LogOut, Moon, Plus, Sun, Trash2, Upload } from 'lucide-react';
import type { User } from 'firebase/auth';
import type { BookRecord, ThemeTone } from '../types';
import { computeProgressPercent, formatFileSize, getPdfCanvasFilter, isDarkTheme } from '../utils/readerMath';
import { getSquircleClipPath, getSuperellipseClipPath } from '../utils/squircle';
import { Squircle } from './Squircle';

interface LibraryViewProps {
  books: BookRecord[];
  theme: ThemeTone;
  user: User | null;
  authReady: boolean;
  cloudSyncEnabled: boolean;
  isSigningIn: boolean;
  isImporting: boolean;
  syncingBookId: string | null;
  errorMessage: string | null;
  onDismissError: () => void;
  onSignIn: () => void;
  onSignOut: () => void;
  onToggleCloudSync: (enabled: boolean) => void;
  onSyncBookToCloud: (bookId: string) => void;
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
  isSigningIn,
  isImporting,
  syncingBookId,
  errorMessage,
  onDismissError,
  onSignIn,
  onSignOut,
  onToggleCloudSync,
  onSyncBookToCloud,
  onToggleTheme,
  onImportFile,
  onOpenBook,
  onRemoveBook,
}: LibraryViewProps) {
  const fileInputRef = useRef<HTMLInputElement>(null);
  const [isDragging, setIsDragging] = useState(false);
  const [accountOpen, setAccountOpen] = useState(false);
  const dragDepthRef = useRef(0);
  const dark = isDarkTheme(theme);

  const sortedBooks = [...books].sort((a, b) => {
    const aRecent = a.lastOpenedAt || 0;
    const bRecent = b.lastOpenedAt || 0;
    if (aRecent !== bRecent) return bRecent - aRecent;
    return b.addedAt - a.addedAt;
  });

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

  const userInitial = (user?.displayName || user?.email || 'R').trim().charAt(0).toUpperCase();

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
        accept=".pdf,application/pdf"
        className="hidden"
        aria-label="Upload PDF file"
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

          <div className="flex items-center gap-2 shrink-0">
            <button
              type="button"
              onClick={onToggleTheme}
              aria-label={dark ? 'Switch to light paper mode' : 'Switch to dark night mode'}
              title={dark ? 'Paper mode' : 'Night mode'}
              className="min-w-[38px] min-h-[38px] flex items-center justify-center rounded-xl text-[var(--ink-secondary)] hover:text-[var(--ink-primary)] hover:bg-[var(--bg-elevated)] active:scale-[0.95] transition-all focus-visible:outline-1 focus-visible:outline-[var(--accent)]"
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
                    className="w-[36px] h-[36px] flex items-center justify-center bg-[var(--bg-surface)] text-xs font-medium text-[var(--ink-primary)] hover:bg-[var(--bg-elevated)] active:scale-[0.95] transition-all focus-visible:outline-1 focus-visible:outline-[var(--accent)]"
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

                          {/* Explicit Cloud Sync toggle while signed in */}
                          <div className="border-t border-[var(--border-hairline)] pt-3 px-1">
                            <button
                              type="button"
                              role="switch"
                              aria-checked={cloudSyncEnabled}
                              onClick={() => onToggleCloudSync(!cloudSyncEnabled)}
                              className="w-full flex items-center justify-between gap-3 py-1 text-left focus-visible:outline-1 focus-visible:outline-[var(--accent)] rounded-md"
                            >
                              <div className="min-w-0">
                                <div className="text-xs font-medium text-[var(--ink-primary)]">
                                  Cloud sync
                                </div>
                                <div className="text-[11px] text-[var(--ink-muted)]">
                                  {cloudSyncEnabled ? 'Uploads & progress sync' : 'On-device only (cloud readable)'}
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
                              className="w-full min-h-[36px] px-2 flex items-center gap-2 rounded-lg text-xs text-[var(--ink-secondary)] hover:text-[var(--ink-primary)] hover:bg-[var(--bg-elevated)] transition-colors focus-visible:outline-1 focus-visible:outline-[var(--accent)]"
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
                  className="min-h-[36px] px-3 text-xs font-medium text-[var(--ink-secondary)] hover:text-[var(--ink-primary)] rounded-xl border border-[var(--border-hairline)] hover:border-[var(--border-strong)] active:scale-[0.97] transition-all whitespace-nowrap shrink-0 disabled:opacity-60 focus-visible:outline-1 focus-visible:outline-[var(--accent)]"
                >
                  {isSigningIn ? 'Signing in' : 'Sign in'}
                </button>
              )
            )}

            <button
              type="button"
              onClick={triggerPicker}
              disabled={isImporting}
              className="min-h-[36px] px-3.5 flex items-center gap-2 bg-[var(--ink-primary)] text-[var(--ink-inverse)] text-xs font-medium whitespace-nowrap shrink-0 hover:opacity-90 active:scale-[0.97] disabled:opacity-60 transition-all focus-visible:outline-1 focus-visible:outline-offset-2 focus-visible:outline-[var(--accent)]"
              style={{
                borderRadius: '11px',
              }}
            >
              <Plus className="w-3.5 h-3.5" />
              <span>{isImporting ? 'Adding' : 'Add PDF'}</span>
            </button>
          </div>
        </div>
      </header>

      <main className="flex-1 w-full max-w-5xl mx-auto px-5 md:px-10 py-8 md:py-12">
        {errorMessage && (
          <div
            role="alert"
            className="mb-8"
          >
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
                className="text-xs text-[var(--ink-secondary)] hover:text-[var(--ink-primary)] whitespace-nowrap shrink-0 focus-visible:outline-1 focus-visible:outline-[var(--accent)]"
              >
                Dismiss
              </button>
            </Squircle>
          </div>
        )}

        {sortedBooks.length === 0 ? (
          <div className="py-24 flex flex-col items-center text-center gap-5">
            <p className="font-reading-serif text-xl text-[var(--ink-primary)]">No books yet</p>
            <button
              type="button"
              onClick={triggerPicker}
              className="mt-1 min-h-[44px] px-5 flex items-center gap-2 rounded-xl border border-[var(--border-strong)] bg-[var(--bg-surface)] text-sm font-medium hover:bg-[var(--bg-elevated)] active:scale-[0.97] transition-all focus-visible:outline-1 focus-visible:outline-[var(--accent)]"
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
                  <article key={book.id} className="group flex flex-col">
                    <div className="relative">
                      <button
                        type="button"
                        onClick={() => onOpenBook(book)}
                        aria-label={`Open ${book.title}, page ${book.currentPage} of ${book.pageCount}`}
                        className="block w-full text-left transition-transform duration-200 ease-out group-hover:-translate-y-0.5 active:scale-[0.985] focus-visible:outline-1 focus-visible:outline-offset-4 focus-visible:outline-[var(--accent)] rounded-2xl"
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
                              className="w-full h-full object-cover object-top"
                              style={{ filter: getPdfCanvasFilter(theme, 'tone') }}
                            />
                          ) : (
                            <div className="w-full h-full p-5 md:p-6 flex flex-col justify-between bg-[var(--bg-surface)]">
                              <span className="font-reading-serif text-lg md:text-[20px] leading-[1.22] tracking-tight text-[var(--ink-primary)] line-clamp-4">
                                {book.title}
                              </span>
                              <div className="pt-3 border-t border-[var(--border-hairline)] flex items-center justify-between gap-2">
                                <span className="text-[11px] text-[var(--ink-secondary)] truncate">
                                  {book.author || 'PDF'}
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

                    <div className={`flex items-start justify-between gap-2 ${started ? 'mt-2' : 'mt-3'}`}>
                      <div className="min-w-0 flex-1">
                        <button
                          type="button"
                          onClick={() => onOpenBook(book)}
                          className="text-left w-full focus-visible:outline-1 focus-visible:outline-[var(--accent)] rounded-sm"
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

                      <div className="flex items-center shrink-0 -mr-1.5 -mt-1">
                        {canPushToCloud && (
                          <button
                            type="button"
                            disabled={isSyncingThis}
                            onClick={() => onSyncBookToCloud(book.id)}
                            aria-label={`Upload ${book.title} to cloud`}
                            title="Save to cloud"
                            className="min-w-[32px] min-h-[32px] flex items-center justify-center rounded-lg text-[var(--ink-muted)] hover:text-[var(--accent)] hover:bg-[var(--bg-elevated)] opacity-100 md:opacity-0 md:group-hover:opacity-100 md:focus-visible:opacity-100 transition-all disabled:opacity-50 focus-visible:outline-1 focus-visible:outline-[var(--accent)]"
                          >
                            <CloudUpload className="w-3.5 h-3.5" />
                          </button>
                        )}
                        {!book.isSample && (
                          <button
                            type="button"
                            onClick={() => onRemoveBook(book.id)}
                            aria-label={`Remove ${book.title}`}
                            title="Remove"
                            className="min-w-[32px] min-h-[32px] flex items-center justify-center rounded-lg text-[var(--ink-muted)] hover:text-[var(--danger)] hover:bg-[var(--bg-elevated)] opacity-100 md:opacity-0 md:group-hover:opacity-100 md:focus-visible:opacity-100 transition-all focus-visible:outline-1 focus-visible:outline-[var(--accent)]"
                          >
                            <Trash2 className="w-3.5 h-3.5" />
                          </button>
                        )}
                      </div>
                    </div>
                  </article>
                );
              })}
            </div>
          </section>
        )}
      </main>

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
