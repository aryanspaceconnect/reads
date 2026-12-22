import { useEffect, useRef, useState, type FormEvent } from 'react';
import { Bookmark, X } from 'lucide-react';
import type { BookmarkEntry, OutlineItem } from '../types';
import { clampPage } from '../utils/readerMath';
import { Squircle } from './Squircle';

interface ContentsDrawerProps {
  title: string;
  outline: OutlineItem[];
  bookmarks: BookmarkEntry[];
  currentPage: number;
  pageCount: number;
  onJumpToPage: (page: number) => void;
  onRemoveBookmark: (page: number) => void;
  onClose: () => void;
}

/**
 * Fast, unified 1-click Index popover (floating squircle on desktop, smooth
 * bottom sheet on mobile). Combines instant page jump, saved bookmarks,
 * chapter outline, and a compact page-number grid fallback with zero tab friction.
 */
export function ContentsDrawer({
  title,
  outline,
  bookmarks,
  currentPage,
  pageCount,
  onJumpToPage,
  onRemoveBookmark,
  onClose,
}: ContentsDrawerProps) {
  const [pageInput, setPageInput] = useState(String(currentPage));
  const inputRef = useRef<HTMLInputElement>(null);

  useEffect(() => {
    setPageInput(String(currentPage));
  }, [currentPage]);

  useEffect(() => {
    if (window.innerWidth >= 768) {
      inputRef.current?.select();
    }
  }, []);

  const handleGoToPage = (e: FormEvent) => {
    e.preventDefault();
    const num = Number(pageInput);
    if (!Number.isFinite(num) || num <= 0) return;
    onJumpToPage(clampPage(num, pageCount));
    onClose();
  };

  // Determine active chapter from outline
  let activeOutlineIdx = -1;
  for (let i = 0; i < outline.length; i++) {
    if (outline[i].page <= currentPage) activeOutlineIdx = i;
  }

  // Build compact page jump array when no embedded PDF outline exists
  const showPageGrid = outline.length === 0;
  const quickPages = showPageGrid
    ? pageCount <= 40
      ? Array.from({ length: pageCount }, (_, i) => i + 1)
      : Array.from({ length: 12 }, (_, i) => Math.max(1, Math.round((i / 11) * (pageCount - 1)) + 1)).filter(
          (v, i, arr) => arr.indexOf(v) === i
        )
    : [];

  return (
    <>
      <button
        type="button"
        aria-label="Close index"
        onClick={onClose}
        className="morph-backdrop fixed inset-0 z-40 cursor-default bg-black/20 dark:bg-black/35 md:bg-transparent md:dark:bg-transparent"
      />
      <div
        role="dialog"
        aria-label="Index"
        className="morph-sheet fixed z-50 bottom-2.5 left-2.5 right-2.5 md:bottom-auto md:right-auto md:top-14 md:left-4 md:w-[320px] origin-bottom md:origin-top-left"
      >
        <Squircle
          radius={22}
          smoothing={0.68}
          strokeColor="var(--border-hairline)"
          strokeWidth={1}
          innerClassName="bg-[var(--bg-surface)] text-[var(--ink-primary)] max-h-[76vh] md:max-h-[calc(100vh-88px)] flex flex-col pb-[max(0.75rem,env(safe-area-inset-bottom))]"
        >
          {/* Compact header + instant page jump */}
          <div className="px-4 pt-3.5 pb-3 border-b border-[var(--border-hairline)] space-y-3 shrink-0">
            <div className="flex items-center justify-between gap-2">
              <h2 className="text-xs font-medium text-[var(--ink-secondary)] truncate">{title}</h2>
              <button
                type="button"
                aria-label="Close"
                onClick={onClose}
                className="min-w-[30px] min-h-[30px] -mr-1.5 flex items-center justify-center rounded-lg text-[var(--ink-secondary)] hover:text-[var(--ink-primary)] hover:bg-[var(--bg-elevated)] transition-colors focus-visible:outline-1 focus-visible:outline-[var(--accent)]"
              >
                <X className="w-3.5 h-3.5" />
              </button>
            </div>

            <form onSubmit={handleGoToPage} className="flex items-center gap-2">
              <label htmlFor="index-page-input" className="text-xs text-[var(--ink-secondary)] whitespace-nowrap">
                Page
              </label>
              <input
                ref={inputRef}
                id="index-page-input"
                type="number"
                min={1}
                max={pageCount}
                inputMode="numeric"
                value={pageInput}
                onChange={(e) => setPageInput(e.target.value)}
                className="w-16 min-h-[34px] px-2.5 text-xs tabular-nums rounded-lg border border-[var(--border-strong)] bg-[var(--bg-canvas)] text-[var(--ink-primary)] [appearance:textfield] [&::-webkit-outer-spin-button]:appearance-none [&::-webkit-inner-spin-button]:appearance-none focus:outline-none focus:border-[var(--accent)] transition-colors"
              />
              <span className="text-xs tabular-nums text-[var(--ink-muted)]">/ {pageCount}</span>
              <button
                type="submit"
                className="ml-auto min-h-[34px] px-3 text-xs font-medium rounded-lg border border-[var(--border-strong)] bg-[var(--bg-elevated)] text-[var(--ink-primary)] hover:border-[var(--accent)] hover:text-[var(--accent)] transition-colors focus-visible:outline-1 focus-visible:outline-[var(--accent)]"
              >
                Go
              </button>
            </form>
          </div>

          <div className="flex-1 overflow-y-auto px-2 pt-2 pb-1 space-y-3">
            {/* Unified Bookmarks strip (always 1 click away when saved) */}
            {bookmarks.length > 0 && (
              <div className="px-1">
                <div className="px-2 pb-1.5 text-[11px] font-medium text-[var(--ink-muted)]">
                  Saved
                </div>
                <div className="flex flex-wrap gap-1.5 px-1">
                  {bookmarks.map((bm) => (
                    <div
                      key={bm.page}
                      className="flex items-center rounded-lg border border-[var(--border-hairline)] bg-[var(--bg-canvas)] overflow-hidden"
                    >
                      <button
                        type="button"
                        onClick={() => {
                          onJumpToPage(bm.page);
                          onClose();
                        }}
                        className={`min-h-[32px] pl-2.5 pr-1.5 flex items-center gap-1.5 text-xs tabular-nums transition-colors hover:bg-[var(--bg-elevated)] ${
                          bm.page === currentPage ? 'text-[var(--accent)] font-medium' : 'text-[var(--ink-primary)]'
                        }`}
                      >
                        <Bookmark className="w-3 h-3 text-[var(--accent)]" fill="currentColor" />
                        <span>{bm.page}</span>
                      </button>
                      <button
                        type="button"
                        aria-label={`Remove bookmark on page ${bm.page}`}
                        onClick={() => onRemoveBookmark(bm.page)}
                        className="min-h-[32px] px-1.5 text-[var(--ink-muted)] hover:text-[var(--danger)] hover:bg-[var(--bg-elevated)] transition-colors"
                      >
                        <X className="w-3 h-3" />
                      </button>
                    </div>
                  ))}
                </div>
              </div>
            )}

            {/* Chapters or instant page grid */}
            {outline.length > 0 ? (
              <div>
                <div className="px-3 pb-1 text-[11px] font-medium text-[var(--ink-muted)]">
                  Chapters
                </div>
                <ul className="space-y-0.5">
                  {outline.map((item, idx) => {
                    const isCurrent = idx === activeOutlineIdx;
                    return (
                      <li key={`${item.title}-${item.page}-${idx}`}>
                        <button
                          type="button"
                          onClick={() => {
                            onJumpToPage(item.page);
                            onClose();
                          }}
                          style={{ paddingLeft: `${12 + Math.min(item.level, 3) * 12}px` }}
                          className={`w-full min-h-[38px] pr-3 py-1.5 flex items-center justify-between gap-3 text-left text-[13px] rounded-lg transition-colors focus-visible:outline-1 focus-visible:outline-[var(--accent)] ${
                            isCurrent
                              ? 'bg-[var(--bg-elevated)] text-[var(--accent)] font-medium'
                              : 'text-[var(--ink-primary)] hover:bg-[var(--bg-elevated)]'
                          }`}
                        >
                          <span className="truncate">{item.title}</span>
                          <span className="text-[11px] tabular-nums text-[var(--ink-muted)] shrink-0">
                            {item.page}
                          </span>
                        </button>
                      </li>
                    );
                  })}
                </ul>
              </div>
            ) : (
              <div className="px-2 pb-1">
                <div className="px-1 pb-2 text-[11px] font-medium text-[var(--ink-muted)]">
                  {pageCount <= 40 ? 'Pages' : 'Jump along book'}
                </div>
                <div className="grid grid-cols-5 gap-1.5">
                  {quickPages.map((p) => {
                    const active = p === currentPage;
                    return (
                      <button
                        key={p}
                        type="button"
                        onClick={() => {
                          onJumpToPage(p);
                          onClose();
                        }}
                        className={`min-h-[36px] text-xs tabular-nums rounded-lg border transition-colors focus-visible:outline-1 focus-visible:outline-[var(--accent)] ${
                          active
                            ? 'border-[var(--accent)] bg-[var(--bg-elevated)] text-[var(--accent)] font-medium'
                            : 'border-[var(--border-hairline)] text-[var(--ink-secondary)] hover:text-[var(--ink-primary)] hover:bg-[var(--bg-elevated)]'
                        }`}
                      >
                        {p}
                      </button>
                    );
                  })}
                </div>
              </div>
            )}
          </div>
        </Squircle>
      </div>
    </>
  );
}
