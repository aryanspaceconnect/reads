import { useEffect, useRef, useState, type FormEvent } from 'react';
import type { PDFDocumentProxy } from 'pdfjs-dist';
import { Bookmark, Check, Copy, Trash2, X } from 'lucide-react';
import type { BookmarkEntry, HighlightEntry, OutlineItem, PdfInkMode, ThemeTone } from '../types';
import { clampPage, getPdfCanvasFilter } from '../utils/readerMath';
import { renderPageThumbnail } from '../utils/pdfEngine';
import { Squircle } from './Squircle';
import { SlidingSegment } from './SlidingSegment';
import { getHighlightSwatch } from './SelectionLookup';

interface ContentsDrawerProps {
  title: string;
  pdfDoc: PDFDocumentProxy | null;
  theme: ThemeTone;
  pdfInkMode: PdfInkMode;
  outline: OutlineItem[];
  bookmarks: BookmarkEntry[];
  highlights: HighlightEntry[];
  thumbnailCache: Map<number, string>;
  currentPage: number;
  pageCount: number;
  onJumpToPage: (page: number) => void;
  onRemoveBookmark: (page: number) => void;
  onRemoveHighlight: (id: string) => void;
  onClose: () => void;
}

type IndexTab = 'chapters' | 'tiles' | 'notes';

/**
 * Fast, unified Index popover (floating squircle on desktop, floating bottom
 * sheet on mobile) with Chapter outline, visual miniature PDF Page Tiles,
 * and saved Bookmarks / Highlights.
 */
export function ContentsDrawer({
  title,
  pdfDoc,
  theme,
  pdfInkMode,
  outline,
  bookmarks,
  highlights,
  thumbnailCache,
  currentPage,
  pageCount,
  onJumpToPage,
  onRemoveBookmark,
  onRemoveHighlight,
  onClose,
}: ContentsDrawerProps) {
  const hasOutline = outline.length > 0;
  const hasNotes = bookmarks.length > 0 || highlights.length > 0;
  const [tab, setTab] = useState<IndexTab>(hasOutline ? 'chapters' : 'tiles');
  const [pageInput, setPageInput] = useState(String(currentPage));
  const [exported, setExported] = useState(false);
  const [thumbs, setThumbs] = useState<Record<number, string>>(() => {
    const init: Record<number, string> = {};
    thumbnailCache.forEach((v, k) => {
      init[k] = v;
    });
    return init;
  });
  const inputRef = useRef<HTMLInputElement>(null);
  const activeTileRef = useRef<HTMLButtonElement>(null);

  useEffect(() => {
    setPageInput(String(currentPage));
  }, [currentPage]);

  useEffect(() => {
    if (tab === 'tiles' && activeTileRef.current) {
      activeTileRef.current.scrollIntoView({ block: 'center', behavior: 'instant' });
    }
  }, [tab]);

  // Progressively render miniature PDF page thumbnails when Tiles tab is visible
  useEffect(() => {
    if (tab !== 'tiles' || !pdfDoc) return;
    let cancelled = false;

    const totalToRender = pageCount;
    // Start near currentPage for perceived instant responsiveness
    const order: number[] = [];
    const seen = new Set<number>();
    const pushPage = (p: number) => {
      if (p >= 1 && p <= totalToRender && !seen.has(p)) {
        seen.add(p);
        order.push(p);
      }
    };
    pushPage(currentPage);
    for (let d = 1; d <= 12; d++) {
      pushPage(currentPage + d);
      pushPage(currentPage - d);
    }
    for (let p = 1; p <= totalToRender; p++) {
      pushPage(p);
    }

    (async () => {
      for (const p of order) {
        if (cancelled) return;
        if (thumbnailCache.has(p)) continue;
        const url = await renderPageThumbnail(pdfDoc, p, 144);
        if (cancelled) return;
        if (url) {
          thumbnailCache.set(p, url);
          setThumbs((prev) => (prev[p] ? prev : { ...prev, [p]: url }));
        }
      }
    })();

    return () => {
      cancelled = true;
    };
  }, [tab, pdfDoc, pageCount, currentPage, thumbnailCache]);

  const handleGoToPage = (e: FormEvent) => {
    e.preventDefault();
    const num = Number(pageInput);
    if (!Number.isFinite(num) || num <= 0) return;
    onJumpToPage(clampPage(num, pageCount));
    onClose();
  };

  let activeOutlineIdx = -1;
  for (let i = 0; i < outline.length; i++) {
    if (outline[i].page <= currentPage) activeOutlineIdx = i;
  }

  const tabOptions: Array<{ id: IndexTab; label: string }> = [
    ...(hasOutline ? [{ id: 'chapters' as const, label: 'Chapters' }] : []),
    { id: 'tiles' as const, label: 'Pages' },
    ...(hasNotes ? [{ id: 'notes' as const, label: 'Saved' }] : []),
  ];

  const tilePages = Array.from({ length: pageCount }, (_, i) => i + 1);
  const filterCss = getPdfCanvasFilter(theme, pdfInkMode === 'original' ? 'original' : 'tone');

  const dotColor = (c: HighlightEntry['color']) => getHighlightSwatch(c).dot;

  const handleExportHighlights = async () => {
    const sorted = [...highlights].sort((a, b) =>
      a.page !== b.page ? a.page - b.page : a.createdAt - b.createdAt
    );
    const md = [
      `# ${title} — Highlights`,
      '',
      ...sorted.map((hl) => {
        const noteLine = hl.note ? `\n  - Note: ${hl.note}` : '';
        return `- **p. ${hl.page}**: "${hl.text}"${noteLine}`;
      }),
    ].join('\n');
    try {
      await navigator.clipboard.writeText(md);
      setExported(true);
      window.setTimeout(() => setExported(false), 1600);
    } catch {
      // Ignore clipboard failures
    }
  };

  return (
    <>
      <button
        type="button"
        aria-label="Close index"
        onClick={onClose}
        className="morph-backdrop fixed inset-0 z-40 cursor-default bg-black/25 dark:bg-black/40 md:bg-transparent md:dark:bg-transparent"
      />
      <div
        role="dialog"
        aria-label="Index"
        className="morph-sheet fixed z-50 bottom-2.5 left-2.5 right-2.5 md:bottom-auto md:right-auto md:top-14 md:left-4 md:w-[364px] origin-bottom md:origin-top-left"
      >
        <Squircle
          radius={22}
          smoothing={0.68}
          strokeColor="var(--border-hairline)"
          strokeWidth={1}
          innerClassName="bg-[var(--bg-surface)] text-[var(--ink-primary)] max-h-[78vh] md:max-h-[calc(100vh-88px)] flex flex-col pb-[max(0.75rem,env(safe-area-inset-bottom))]"
        >
          {/* Compact header + instant page jump + mode switch */}
          <div className="px-4 pt-3.5 pb-3 border-b border-[var(--border-hairline)] space-y-3 shrink-0">
            <div className="flex items-center justify-between gap-2">
              <h2 className="text-xs font-medium text-[var(--ink-secondary)] truncate">{title}</h2>
              <button
                type="button"
                aria-label="Close"
                onClick={onClose}
                className="min-w-[30px] min-h-[30px] -mr-1.5 flex items-center justify-center rounded-lg text-[var(--ink-secondary)] hover:text-[var(--ink-primary)] hover:bg-[var(--bg-elevated)] transition-colors"
              >
                <X className="w-3.5 h-3.5" />
              </button>
            </div>

            {tabOptions.length > 1 && (
              <SlidingSegment<IndexTab>
                size="sm"
                ariaLabel="Index view"
                value={tabOptions.some((o) => o.id === tab) ? tab : tabOptions[0].id}
                onChange={setTab}
                options={tabOptions}
              />
            )}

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
                className="w-16 min-h-[32px] px-2.5 text-xs tabular-nums rounded-lg border border-[var(--border-strong)] bg-[var(--bg-canvas)] text-[var(--ink-primary)] [appearance:textfield] [&::-webkit-outer-spin-button]:appearance-none [&::-webkit-inner-spin-button]:appearance-none focus:outline-none focus:border-[var(--accent)] transition-colors"
              />
              <span className="text-xs tabular-nums text-[var(--ink-muted)]">/ {pageCount}</span>
              <button
                type="submit"
                className="ml-auto min-h-[32px] px-3 text-xs font-medium rounded-lg border border-[var(--border-strong)] bg-[var(--bg-elevated)] text-[var(--ink-primary)] hover:border-[var(--accent)] hover:text-[var(--accent)] transition-colors"
              >
                Go
              </button>
            </form>
          </div>

          <div className="flex-1 overflow-y-auto px-3 pt-3 pb-1">
            {tab === 'chapters' && hasOutline ? (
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
                        className={`w-full min-h-[38px] pr-3 py-1.5 flex items-center justify-between gap-3 text-left text-[13px] rounded-lg transition-colors ${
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
            ) : tab === 'notes' && hasNotes ? (
              <div className="space-y-4">
                {bookmarks.length > 0 && (
                  <div className="space-y-1.5">
                    <div className="px-1 text-[11px] font-medium text-[var(--ink-muted)]">
                      Bookmarks
                    </div>
                    <div className="flex flex-wrap gap-1.5">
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

                {highlights.length > 0 && (
                  <div className="space-y-1.5">
                    <div className="px-1 flex items-center justify-between gap-2">
                      <span className="text-[11px] font-medium text-[var(--ink-muted)]">
                        Highlights ({highlights.length})
                      </span>
                      <button
                        type="button"
                        onClick={() => void handleExportHighlights()}
                        className="inline-flex items-center gap-1 text-[11px] text-[var(--ink-secondary)] hover:text-[var(--accent)] transition-colors"
                      >
                        {exported ? (
                          <>
                            <Check className="w-3 h-3 text-[var(--accent)]" />
                            <span>Copied</span>
                          </>
                        ) : (
                          <>
                            <Copy className="w-3 h-3" />
                            <span>Export MD</span>
                          </>
                        )}
                      </button>
                    </div>
                    <ul className="space-y-1.5">
                      {highlights.map((hl) => (
                        <li
                          key={hl.id}
                          className="rounded-xl bg-[var(--bg-canvas)] border border-[var(--border-hairline)] p-2.5 flex items-start gap-2"
                        >
                          <span
                            className="shrink-0 mt-1.5"
                            style={
                              hl.style === 'underline'
                                ? {
                                    width: '10px',
                                    height: '2.5px',
                                    borderRadius: '1px',
                                    marginTop: '9px',
                                    backgroundColor: dotColor(hl.color),
                                  }
                                : {
                                    width: '8px',
                                    height: '8px',
                                    borderRadius: '9999px',
                                    backgroundColor: dotColor(hl.color),
                                  }
                            }
                          />
                          <button
                            type="button"
                            onClick={() => {
                              onJumpToPage(hl.page);
                              onClose();
                            }}
                            className="flex-1 min-w-0 text-left space-y-1"
                          >
                            <p className="text-xs leading-relaxed text-[var(--ink-primary)] line-clamp-3 font-reading-serif">
                              {hl.text}
                            </p>
                            {hl.note && (
                              <p className="text-[11px] leading-snug text-[var(--ink-secondary)] italic line-clamp-2">
                                {hl.note}
                              </p>
                            )}
                            <span className="text-[11px] tabular-nums text-[var(--ink-muted)]">
                              Page {hl.page}
                              {hl.style === 'underline' ? ' · Underline' : ''}
                            </span>
                          </button>
                          <button
                            type="button"
                            aria-label="Delete highlight"
                            onClick={() => onRemoveHighlight(hl.id)}
                            className="w-6 h-6 flex items-center justify-center rounded-md text-[var(--ink-muted)] hover:text-[var(--danger)] hover:bg-[var(--bg-elevated)] transition-colors shrink-0"
                          >
                            <Trash2 className="w-3 h-3" />
                          </button>
                        </li>
                      ))}
                    </ul>
                  </div>
                )}
              </div>
            ) : (
              /* Visual Miniature Page Tiles */
              <div className="grid grid-cols-3 gap-2.5 pb-2">
                {tilePages.map((p) => {
                  const active = p === currentPage;
                  const src = thumbs[p];
                  const isBookmarked = bookmarks.some((b) => b.page === p);
                  return (
                    <button
                      key={p}
                      ref={active ? activeTileRef : undefined}
                      type="button"
                      aria-label={`Go to page ${p}`}
                      onClick={() => {
                        onJumpToPage(p);
                        onClose();
                      }}
                      className="group text-left active:scale-[0.96] transition-transform focus-visible:outline-1 focus-visible:outline-[var(--accent)] rounded-xl"
                    >
                      <Squircle
                        radius={11}
                        smoothing={0.65}
                        strokeColor={active ? 'var(--accent)' : 'var(--border-hairline)'}
                        strokeWidth={active ? 1.5 : 1}
                        className="w-full aspect-[3/4.2]"
                        innerClassName="relative bg-[var(--bg-canvas)] overflow-hidden"
                      >
                        {src ? (
                          <img
                            src={src}
                            alt={`Page ${p}`}
                            decoding="sync"
                            className="w-full h-full object-cover object-top transition-opacity duration-200"
                            style={{ filter: filterCss }}
                          />
                        ) : (
                          <div className="w-full h-full p-2.5 flex flex-col gap-1.5 bg-[var(--bg-canvas)]">
                            <span className="block h-1.5 w-2/3 rounded-full bg-[var(--bg-elevated)]" />
                            <span className="block h-1 w-full rounded-full bg-[var(--bg-elevated)]/80" />
                            <span className="block h-1 w-5/6 rounded-full bg-[var(--bg-elevated)]/70" />
                            <span className="block h-1 w-3/4 rounded-full bg-[var(--bg-elevated)]/60" />
                          </div>
                        )}
                        {isBookmarked && (
                          <Bookmark
                            className="absolute top-1.5 right-1.5 w-3 h-3 text-[var(--accent)]"
                            fill="currentColor"
                          />
                        )}
                        <span
                          className={`absolute bottom-1 right-1 px-1.5 py-0.5 rounded-md text-[10px] tabular-nums leading-none ${
                            active
                              ? 'bg-[var(--accent)] text-[var(--ink-inverse)] font-medium'
                              : 'bg-[var(--bg-canvas)]/88 text-[var(--ink-secondary)]'
                          }`}
                        >
                          {p}
                        </span>
                      </Squircle>
                    </button>
                  );
                })}
              </div>
            )}
          </div>
        </Squircle>
      </div>
    </>
  );
}
