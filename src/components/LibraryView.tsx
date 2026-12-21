import { useRef, useState, type DragEvent } from 'react';
import { Moon, Plus, Sun, Trash2, Upload } from 'lucide-react';
import type { BookRecord, ThemeTone } from '../types';
import { computeProgressPercent, formatFileSize, getPdfCanvasFilter, isDarkTheme } from '../utils/readerMath';

interface LibraryViewProps {
  books: BookRecord[];
  theme: ThemeTone;
  isImporting: boolean;
  errorMessage: string | null;
  onDismissError: () => void;
  onToggleTheme: () => void;
  onImportFile: (file: File) => void;
  onOpenBook: (book: BookRecord) => void;
  onRemoveBook: (id: string) => void;
}

export function LibraryView({
  books,
  theme,
  isImporting,
  errorMessage,
  onDismissError,
  onToggleTheme,
  onImportFile,
  onOpenBook,
  onRemoveBook,
}: LibraryViewProps) {
  const fileInputRef = useRef<HTMLInputElement>(null);
  const [isDragging, setIsDragging] = useState(false);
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

  const triggerPicker = () => fileInputRef.current?.click();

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
        <div className="max-w-5xl mx-auto px-5 md:px-10 h-14 flex items-center justify-between gap-6">
          <h1 className="font-reading-serif text-xl font-medium tracking-tight whitespace-nowrap shrink-0">
            reads
          </h1>

          <div className="flex items-center gap-2 shrink-0">
            <button
              type="button"
              onClick={onToggleTheme}
              aria-label={dark ? 'Switch to light paper mode' : 'Switch to dark night mode'}
              title={dark ? 'Paper mode' : 'Night mode'}
              className="min-w-[40px] min-h-[40px] md:min-w-[38px] md:min-h-[38px] flex items-center justify-center rounded-md text-[var(--ink-secondary)] hover:text-[var(--ink-primary)] hover:bg-[var(--bg-elevated)] transition-colors focus-visible:outline-1 focus-visible:outline-[var(--accent)]"
            >
              {dark ? <Sun className="w-[18px] h-[18px]" /> : <Moon className="w-[18px] h-[18px]" />}
            </button>

            <button
              type="button"
              onClick={triggerPicker}
              disabled={isImporting}
              className="min-h-[40px] md:min-h-[36px] px-3.5 flex items-center gap-2 rounded-md bg-[var(--ink-primary)] text-[var(--ink-inverse)] text-xs font-medium whitespace-nowrap shrink-0 hover:opacity-90 disabled:opacity-60 transition-opacity focus-visible:outline-1 focus-visible:outline-offset-2 focus-visible:outline-[var(--accent)]"
            >
              <Plus className="w-3.5 h-3.5" />
              <span>{isImporting ? 'Opening' : 'Add PDF'}</span>
            </button>
          </div>
        </div>
      </header>

      <main className="flex-1 w-full max-w-5xl mx-auto px-5 md:px-10 py-8 md:py-12">
        {errorMessage && (
          <div
            role="alert"
            className="mb-8 px-4 py-3 rounded-md border border-[var(--danger)]/40 bg-[var(--bg-surface)] flex items-center justify-between gap-4 text-sm"
          >
            <span className="text-[var(--ink-primary)]">{errorMessage}</span>
            <button
              type="button"
              onClick={onDismissError}
              className="text-xs text-[var(--ink-secondary)] hover:text-[var(--ink-primary)] whitespace-nowrap shrink-0 focus-visible:outline-1 focus-visible:outline-[var(--accent)]"
            >
              Dismiss
            </button>
          </div>
        )}

        {sortedBooks.length === 0 ? (
          <div className="py-24 flex flex-col items-center text-center gap-5">
            <p className="font-reading-serif text-xl text-[var(--ink-primary)]">No books yet</p>
            <p className="text-sm text-[var(--ink-secondary)] max-w-sm">
              Drop a PDF anywhere on this page or choose a file from your device.
            </p>
            <button
              type="button"
              onClick={triggerPicker}
              className="mt-1 min-h-[44px] px-5 flex items-center gap-2 rounded-md border border-[var(--border-strong)] bg-[var(--bg-surface)] text-sm font-medium hover:bg-[var(--bg-elevated)] transition-colors focus-visible:outline-1 focus-visible:outline-[var(--accent)]"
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
                return (
                  <article key={book.id} className="group flex flex-col">
                    <div className="relative">
                      <button
                        type="button"
                        onClick={() => onOpenBook(book)}
                        aria-label={`Open ${book.title}, page ${book.currentPage} of ${book.pageCount}`}
                        className="block w-full aspect-[3/4.15] overflow-hidden rounded-sm border border-[var(--border-hairline)] bg-[var(--bg-surface)] text-left transition-colors hover:border-[var(--border-strong)] focus-visible:outline-1 focus-visible:outline-offset-2 focus-visible:outline-[var(--accent)]"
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
                      </button>

                      {/* Progress hairline */}
                      {started && (
                        <div className="w-full h-[2px] bg-[var(--border-hairline)] mt-2.5 overflow-hidden">
                          <div
                            className="h-full bg-[var(--accent)] transition-all duration-200"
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
                          {book.bookmarks.length > 0 && (
                            <>
                              <span aria-hidden="true">·</span>
                              <span>{book.bookmarks.length} saved</span>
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

                      <button
                        type="button"
                        onClick={() => onRemoveBook(book.id)}
                        aria-label={`Remove ${book.title}`}
                        title="Remove"
                        className="min-w-[34px] min-h-[34px] -mr-2 -mt-1 flex items-center justify-center rounded-md text-[var(--ink-muted)] hover:text-[var(--danger)] hover:bg-[var(--bg-elevated)] opacity-100 md:opacity-0 md:group-hover:opacity-100 md:focus-visible:opacity-100 transition-opacity focus-visible:outline-1 focus-visible:outline-[var(--accent)]"
                      >
                        <Trash2 className="w-3.5 h-3.5" />
                      </button>
                    </div>
                  </article>
                );
              })}
            </div>

            {/* Quiet drop hint footer */}
            <div className="mt-16 pt-6 border-t border-[var(--border-hairline)] flex flex-col sm:flex-row sm:items-center justify-between gap-2 text-xs text-[var(--ink-muted)]">
              <span>Stored locally in your browser.</span>
              <button
                type="button"
                onClick={triggerPicker}
                className="self-start sm:self-auto text-[var(--ink-secondary)] hover:text-[var(--ink-primary)] underline underline-offset-4 decoration-[var(--border-strong)] transition-colors focus-visible:outline-1 focus-visible:outline-[var(--accent)]"
              >
                Drop or select a PDF to read
              </button>
            </div>
          </section>
        )}
      </main>

      {/* Drag overlay */}
      {isDragging && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-[var(--bg-canvas)]/92 border-2 border-dashed border-[var(--accent)] m-3 rounded-lg pointer-events-none">
          <p className="font-reading-serif text-xl text-[var(--ink-primary)]">Release to add PDF</p>
        </div>
      )}
    </div>
  );
}
