import { useState, type FormEvent } from 'react';
import { Trash2, X } from 'lucide-react';
import type { BookmarkEntry, OutlineItem } from '../types';
import { clampPage } from '../utils/readerMath';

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
  const [tab, setTab] = useState<'contents' | 'bookmarks'>(outline.length > 0 ? 'contents' : 'bookmarks');
  const [pageInput, setPageInput] = useState(String(currentPage));

  const handleGoToPage = (e: FormEvent) => {
    e.preventDefault();
    const num = Number(pageInput);
    if (!Number.isFinite(num) || num <= 0) return;
    onJumpToPage(clampPage(num, pageCount));
    onClose();
  };

  return (
    <>
      <button
        type="button"
        aria-label="Close contents"
        onClick={onClose}
        className="fixed inset-0 z-40 cursor-default bg-black/30 dark:bg-black/50"
      />
      <aside
        role="dialog"
        aria-label="Contents and bookmarks"
        className="fixed z-50 inset-y-0 left-0 w-[min(88vw,340px)] flex flex-col border-r border-[var(--border-hairline)] bg-[var(--bg-surface)] text-[var(--ink-primary)] pt-safe pb-safe"
      >
        <div className="flex items-center justify-between gap-3 px-5 h-14 border-b border-[var(--border-hairline)] shrink-0">
          <h2 className="text-sm font-medium truncate">{title}</h2>
          <button
            type="button"
            aria-label="Close"
            onClick={onClose}
            className="min-w-[40px] min-h-[40px] -mr-2 flex items-center justify-center rounded-md text-[var(--ink-secondary)] hover:text-[var(--ink-primary)] hover:bg-[var(--bg-elevated)] transition-colors focus-visible:outline-1 focus-visible:outline-[var(--accent)]"
          >
            <X className="w-4 h-4" />
          </button>
        </div>

        <div className="px-5 pt-4 pb-3 shrink-0">
          <div className="grid grid-cols-2 p-0.5 rounded-md bg-[var(--bg-canvas)] border border-[var(--border-hairline)]">
            <button
              type="button"
              onClick={() => setTab('contents')}
              aria-pressed={tab === 'contents'}
              className={`min-h-[36px] text-xs font-medium rounded-sm transition-colors whitespace-nowrap focus-visible:outline-1 focus-visible:outline-[var(--accent)] ${
                tab === 'contents'
                  ? 'bg-[var(--bg-elevated)] text-[var(--ink-primary)]'
                  : 'text-[var(--ink-secondary)] hover:text-[var(--ink-primary)]'
              }`}
            >
              Contents
            </button>
            <button
              type="button"
              onClick={() => setTab('bookmarks')}
              aria-pressed={tab === 'bookmarks'}
              className={`min-h-[36px] text-xs font-medium rounded-sm transition-colors whitespace-nowrap tabular-nums focus-visible:outline-1 focus-visible:outline-[var(--accent)] ${
                tab === 'bookmarks'
                  ? 'bg-[var(--bg-elevated)] text-[var(--ink-primary)]'
                  : 'text-[var(--ink-secondary)] hover:text-[var(--ink-primary)]'
              }`}
            >
              Bookmarks ({bookmarks.length})
            </button>
          </div>
        </div>

        <div className="flex-1 overflow-y-auto px-3 pb-4">
          {tab === 'contents' ? (
            outline.length === 0 ? (
              <p className="px-2 py-8 text-sm text-[var(--ink-secondary)]">
                No table of contents in this file.
              </p>
            ) : (
              <ul className="divide-y divide-[var(--border-hairline)]">
                {outline.map((item, idx) => {
                  const isCurrent = item.page === currentPage;
                  return (
                    <li key={`${item.title}-${item.page}-${idx}`}>
                      <button
                        type="button"
                        onClick={() => {
                          onJumpToPage(item.page);
                          onClose();
                        }}
                        style={{ paddingLeft: `${12 + Math.min(item.level, 3) * 14}px` }}
                        className={`w-full min-h-[44px] pr-3 py-2.5 flex items-center justify-between gap-3 text-left text-sm transition-colors rounded-sm focus-visible:outline-1 focus-visible:outline-[var(--accent)] ${
                          isCurrent
                            ? 'text-[var(--accent)] font-medium'
                            : 'text-[var(--ink-primary)] hover:bg-[var(--bg-elevated)]'
                        }`}
                      >
                        <span className="truncate">{item.title}</span>
                        <span className="text-xs tabular-nums text-[var(--ink-secondary)] shrink-0">
                          {item.page}
                        </span>
                      </button>
                    </li>
                  );
                })}
              </ul>
            )
          ) : bookmarks.length === 0 ? (
            <p className="px-2 py-8 text-sm text-[var(--ink-secondary)]">
              No bookmarks yet.
            </p>
          ) : (
            <ul className="divide-y divide-[var(--border-hairline)]">
              {bookmarks.map((bm) => (
                <li key={bm.page} className="flex items-center gap-1">
                  <button
                    type="button"
                    onClick={() => {
                      onJumpToPage(bm.page);
                      onClose();
                    }}
                    className="flex-1 min-h-[46px] px-3 py-2 flex items-center justify-between text-left text-sm hover:bg-[var(--bg-elevated)] rounded-sm transition-colors focus-visible:outline-1 focus-visible:outline-[var(--accent)]"
                  >
                    <span>Page {bm.page}</span>
                    <span className="text-xs tabular-nums text-[var(--ink-secondary)]">
                      {Math.round(((bm.page - 1) / Math.max(1, pageCount - 1)) * 100)}%
                    </span>
                  </button>
                  <button
                    type="button"
                    aria-label={`Remove bookmark on page ${bm.page}`}
                    onClick={() => onRemoveBookmark(bm.page)}
                    className="min-w-[40px] min-h-[40px] flex items-center justify-center rounded-sm text-[var(--ink-secondary)] hover:text-[var(--danger)] hover:bg-[var(--bg-elevated)] transition-colors focus-visible:outline-1 focus-visible:outline-[var(--accent)]"
                  >
                    <Trash2 className="w-3.5 h-3.5" />
                  </button>
                </li>
              ))}
            </ul>
          )}
        </div>

        <form
          onSubmit={handleGoToPage}
          className="px-5 py-3.5 border-t border-[var(--border-hairline)] flex items-center gap-2 shrink-0"
        >
          <label htmlFor="goto-page-input" className="text-xs text-[var(--ink-secondary)] whitespace-nowrap">
            Go to page
          </label>
          <input
            id="goto-page-input"
            type="number"
            min={1}
            max={pageCount}
            inputMode="numeric"
            value={pageInput}
            onChange={(e) => setPageInput(e.target.value)}
            className="w-20 min-h-[38px] px-2.5 text-sm tabular-nums rounded-md border border-[var(--border-strong)] bg-[var(--bg-canvas)] text-[var(--ink-primary)] focus-visible:outline-1 focus-visible:outline-[var(--accent)]"
          />
          <span className="text-xs tabular-nums text-[var(--ink-secondary)]">/ {pageCount}</span>
          <button
            type="submit"
            className="ml-auto min-h-[38px] px-3 text-xs font-medium rounded-md border border-[var(--border-strong)] hover:bg-[var(--bg-elevated)] transition-colors focus-visible:outline-1 focus-visible:outline-[var(--accent)]"
          >
            Go
          </button>
        </form>
      </aside>
    </>
  );
}
