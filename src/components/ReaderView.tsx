import { useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState, type TouchEvent, type MouseEvent } from 'react';
import type { PDFDocumentProxy, RenderTask } from 'pdfjs-dist';
import {
  ArrowLeft,
  Bookmark,
  ChevronDown,
  ChevronLeft,
  ChevronRight,
  Moon,
  Sun,
} from 'lucide-react';
import type { BookRecord, OutlineItem, ReaderSettings, ReflowBlock } from '../types';
import {
  clampPage,
  computeProgressPercent,
  getLineHeightValue,
  getMarginPx,
  getPdfCanvasFilter,
  isDarkTheme,
  resolveSwipeAction,
  resolveTapZone,
} from '../utils/readerMath';
import { extractPageBlocksFromDoc, extractPdfOutline, openPdfDocument } from '../utils/pdfEngine';
import { loadPdfBytes } from '../utils/storage';
import { DisplayPanel } from './DisplayPanel';
import { ContentsDrawer } from './ContentsDrawer';
import { SlidingSegment } from './SlidingSegment';

interface ReaderViewProps {
  book: BookRecord;
  settings: ReaderSettings;
  onUpdateSettings: (patch: Partial<ReaderSettings>) => void;
  onToggleTheme: () => void;
  onProgressChange: (bookId: string, page: number, reflowOffset: number) => void;
  onToggleBookmark: (bookId: string, page: number) => void;
  onRemoveBookmark: (bookId: string, page: number) => void;
  onBack: () => void;
}

export function ReaderView({
  book,
  settings,
  onUpdateSettings,
  onToggleTheme,
  onProgressChange,
  onToggleBookmark,
  onRemoveBookmark,
  onBack,
}: ReaderViewProps) {
  const [pdfDoc, setPdfDoc] = useState<PDFDocumentProxy | null>(null);
  const [loadError, setLoadError] = useState<string | null>(null);
  const [isLoadingDoc, setIsLoadingDoc] = useState(true);
  const [outline, setOutline] = useState<OutlineItem[]>([]);
  const [pageNumber, setPageNumber] = useState(clampPage(book.currentPage, book.pageCount));
  const [pageCount, setPageCount] = useState(book.pageCount);
  const [chromeVisible, setChromeVisible] = useState(true);
  const [panel, setPanel] = useState<'none' | 'display' | 'contents'>('none');
  const [isRenderingPage, setIsRenderingPage] = useState(false);
  const [scrubbingPage, setScrubbingPage] = useState<number | null>(null);

  // Reflow text mode state
  const [reflowBlocks, setReflowBlocks] = useState<ReflowBlock[] | null>(null);
  const [isExtractingText, setIsExtractingText] = useState(false);
  const [reflowPageIdx, setReflowPageIdx] = useState(0);
  const [reflowTotalPages, setReflowTotalPages] = useState(1);
  const reflowViewportRef = useRef<HTMLDivElement>(null);
  const reflowColumnsRef = useRef<HTMLDivElement>(null);
  const [stageSize, setStageSize] = useState({ width: 0, height: 0 });
  const pendingReflowFractionRef = useRef<number | null>(book.reflowOffset > 0 ? book.reflowOffset : null);

  // Canvas & swipe refs
  const stageRef = useRef<HTMLDivElement>(null);
  const canvasRef = useRef<HTMLCanvasElement>(null);
  const renderTaskRef = useRef<RenderTask | null>(null);
  const touchStartRef = useRef<{ x: number; y: number } | null>(null);
  const [dragOffsetX, setDragOffsetX] = useState(0);
  const [pageTurnFade, setPageTurnFade] = useState(false);

  const dark = isDarkTheme(settings.theme);
  const isTextMode = settings.viewMode === 'text';

  const isCurrentBookmarked = useMemo(
    () => book.bookmarks.some((b) => b.page === pageNumber),
    [book.bookmarks, pageNumber]
  );

  // Active chapter helper for 1-click Index button and scrubber preview
  const getChapterForPage = useCallback(
    (p: number): string | null => {
      if (outline.length === 0) return null;
      let match: string | null = null;
      for (const item of outline) {
        if (item.page <= p) match = item.title;
        else break;
      }
      return match;
    },
    [outline]
  );

  const activeChapter = useMemo(() => getChapterForPage(pageNumber), [getChapterForPage, pageNumber]);

  // Load PDF document once per book id
  useEffect(() => {
    let active = true;
    let openedDoc: PDFDocumentProxy | null = null;

    setIsLoadingDoc(true);
    setPdfDoc(null);
    setLoadError(null);
    setReflowBlocks(null);
    setOutline([]);
    setPageNumber(clampPage(book.currentPage, book.pageCount));
    setPageCount(book.pageCount);
    pendingReflowFractionRef.current = book.reflowOffset > 0 ? book.reflowOffset : null;

    (async () => {
      try {
        const bytes = await loadPdfBytes(book);
        if (!bytes) {
          throw new Error('Could not find this PDF.');
        }
        const doc = await openPdfDocument(bytes);
        if (!active) {
          await doc.loadingTask.destroy().catch(() => undefined);
          return;
        }
        openedDoc = doc;
        setPdfDoc(doc);
        setPageCount(doc.numPages);
        setPageNumber((prev) => clampPage(prev, doc.numPages));
        setIsLoadingDoc(false);
        // Extract outline non-blockingly so Page 1 appears immediately
        const items = await extractPdfOutline(doc);
        if (active) {
          setOutline(items);
        }
      } catch (err) {
        if (active) {
          setLoadError(err instanceof Error ? err.message : 'Unable to open this PDF.');
          setIsLoadingDoc(false);
        }
      }
    })();

    return () => {
      active = false;
      renderTaskRef.current?.cancel();
      if (openedDoc) {
        openedDoc.loadingTask.destroy().catch(() => undefined);
      }
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [book.id]);

  // Measure reading stage cleanly with ResizeObserver
  useLayoutEffect(() => {
    const el = stageRef.current;
    if (!el) return;
    const update = () => {
      const rect = el.getBoundingClientRect();
      setStageSize({ width: Math.floor(rect.width), height: Math.floor(rect.height) });
    };
    update();
    const ro = new ResizeObserver(update);
    ro.observe(el);
    return () => ro.disconnect();
  }, []);

  // Render current PDF page onto canvas (Page mode).
  // Depends on `isLoadingDoc` so Page 1 ALWAYS paints immediately once loading completes and <canvas> mounts.
  useEffect(() => {
    if (isLoadingDoc || !pdfDoc || isTextMode || stageSize.width <= 0 || stageSize.height <= 0) return;
    const canvas = canvasRef.current;
    if (!canvas) return;

    let cancelled = false;
    setIsRenderingPage(true);

    (async () => {
      try {
        renderTaskRef.current?.cancel();
        const page = await pdfDoc.getPage(pageNumber);
        if (cancelled) {
          page.cleanup();
          return;
        }

        const baseVp = page.getViewport({ scale: 1 });
        // stageSize includes the top/bottom chrome padding (pt-12 + pb-12 = 96px)
        const padX = stageSize.width < 640 ? 12 : 48;
        const padY = stageSize.width < 640 ? 20 : 32;
        const availW = Math.max(120, stageSize.width - padX * 2);
        const availH = Math.max(120, stageSize.height - 96 - padY * 2);

        const fitScale =
          settings.fitMode === 'width'
            ? availW / baseVp.width
            : Math.min(availW / baseVp.width, availH / baseVp.height);

        const scale = Math.max(0.3, fitScale * settings.zoom);
        const dpr = Math.min(window.devicePixelRatio || 1, 2);
        const cssViewport = page.getViewport({ scale });
        const renderViewport = page.getViewport({ scale: scale * dpr });

        canvas.width = Math.ceil(renderViewport.width);
        canvas.height = Math.ceil(renderViewport.height);
        canvas.style.width = `${Math.floor(cssViewport.width)}px`;
        canvas.style.height = `${Math.floor(cssViewport.height)}px`;

        const ctx = canvas.getContext('2d');
        if (!ctx) {
          page.cleanup();
          return;
        }

        ctx.fillStyle = '#ffffff';
        ctx.fillRect(0, 0, canvas.width, canvas.height);

        const task = page.render({ canvas, canvasContext: ctx, viewport: renderViewport });
        renderTaskRef.current = task;
        await task.promise;
        page.cleanup();

        if (!cancelled) {
          setIsRenderingPage(false);
        }
      } catch (err) {
        const isCancel =
          err instanceof Error &&
          (err.name === 'RenderingCancelledException' || err.message.includes('Rendering cancelled'));
        if (!isCancel && !cancelled) {
          setIsRenderingPage(false);
        }
      }
    })();

    return () => {
      cancelled = true;
      renderTaskRef.current?.cancel();
    };
  }, [isLoadingDoc, pdfDoc, isTextMode, pageNumber, settings.fitMode, settings.zoom, stageSize.width, stageSize.height]);

  // Extract book text lazily when entering Reflow Text mode
  useEffect(() => {
    if (!isTextMode || !pdfDoc || reflowBlocks !== null) return;
    let active = true;
    setIsExtractingText(true);

    (async () => {
      try {
        const allBlocks: ReflowBlock[] = [];
        for (let p = 1; p <= pdfDoc.numPages; p++) {
          if (!active) return;
          const pageBlocks = await extractPageBlocksFromDoc(pdfDoc, p);
          allBlocks.push(...pageBlocks);
        }
        if (active) {
          setReflowBlocks(allBlocks);
        }
      } catch {
        if (active) {
          setReflowBlocks([]);
        }
      } finally {
        if (active) {
          setIsExtractingText(false);
        }
      }
    })();

    return () => {
      active = false;
    };
  }, [isTextMode, pdfDoc, reflowBlocks]);

  // Measure horizontal column count for Reflow Text mode
  const isMobile = stageSize.width > 0 && stageSize.width < 640;
  const maxMeasure = isMobile ? stageSize.width : Math.min(stageSize.width, 760);
  const marginPx = getMarginPx(settings.margin, isMobile);
  const columnWidth = Math.max(180, maxMeasure - marginPx * 2);
  const columnGap = Math.max(24, marginPx * 2);
  const stride = columnWidth + columnGap;
  const verticalPad = isMobile ? 48 : 88;
  const reflowContentHeight = Math.max(180, stageSize.height - 96 - verticalPad);

  useLayoutEffect(() => {
    if (!isTextMode || !reflowColumnsRef.current || !reflowBlocks || reflowBlocks.length === 0) return;
    const node = reflowColumnsRef.current;

    const measure = () => {
      const totalWidth = node.scrollWidth;
      const count = Math.max(1, Math.ceil((totalWidth + columnGap * 0.5) / stride));
      setReflowTotalPages(count);

      if (pendingReflowFractionRef.current !== null) {
        const target = Math.min(count - 1, Math.max(0, Math.round(pendingReflowFractionRef.current * (count - 1))));
        setReflowPageIdx(target);
        pendingReflowFractionRef.current = null;
      } else {
        setReflowPageIdx((prev) => Math.min(count - 1, prev));
      }
    };

    const raf = requestAnimationFrame(measure);
    return () => cancelAnimationFrame(raf);
  }, [
    isTextMode,
    reflowBlocks,
    stride,
    columnGap,
    reflowContentHeight,
    settings.font,
    settings.fontSize,
    settings.lineSpacing,
    settings.margin,
  ]);

  const progressFraction = isTextMode
    ? reflowTotalPages > 1
      ? reflowPageIdx / (reflowTotalPages - 1)
      : 0
    : pageCount > 1
      ? (pageNumber - 1) / (pageCount - 1)
      : 0;

  useEffect(() => {
    if (isLoadingDoc) return;
    onProgressChange(book.id, pageNumber, progressFraction);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [book.id, pageNumber, progressFraction, isLoadingDoc]);

  const pulseTurn = useCallback(() => {
    setPageTurnFade(true);
    window.setTimeout(() => setPageTurnFade(false), 110);
  }, []);

  const goNext = useCallback(() => {
    if (isTextMode) {
      setReflowPageIdx((prev) => {
        if (prev >= reflowTotalPages - 1) return prev;
        const next = prev + 1;
        const mappedPdfPage = clampPage(
          Math.round((next / Math.max(1, reflowTotalPages - 1)) * (pageCount - 1)) + 1,
          pageCount
        );
        setPageNumber(mappedPdfPage);
        return next;
      });
    } else {
      setPageNumber((prev) => {
        if (prev >= pageCount) return prev;
        pulseTurn();
        return prev + 1;
      });
    }
  }, [isTextMode, reflowTotalPages, pageCount, pulseTurn]);

  const goPrev = useCallback(() => {
    if (isTextMode) {
      setReflowPageIdx((prev) => {
        if (prev <= 0) return prev;
        const next = prev - 1;
        const mappedPdfPage = clampPage(
          Math.round((next / Math.max(1, reflowTotalPages - 1)) * (pageCount - 1)) + 1,
          pageCount
        );
        setPageNumber(mappedPdfPage);
        return next;
      });
    } else {
      setPageNumber((prev) => {
        if (prev <= 1) return prev;
        pulseTurn();
        return prev - 1;
      });
    }
  }, [isTextMode, reflowTotalPages, pageCount, pulseTurn]);

  const jumpToPdfPage = useCallback(
    (target: number) => {
      const clamped = clampPage(target, pageCount);
      setPageNumber(clamped);
      if (isTextMode && reflowTotalPages > 1) {
        const idx = Math.round(((clamped - 1) / Math.max(1, pageCount - 1)) * (reflowTotalPages - 1));
        setReflowPageIdx(Math.min(reflowTotalPages - 1, Math.max(0, idx)));
      } else {
        pendingReflowFractionRef.current = pageCount > 1 ? (clamped - 1) / (pageCount - 1) : 0;
      }
      pulseTurn();
    },
    [isTextMode, pageCount, reflowTotalPages, pulseTurn]
  );

  const handleToggleViewMode = useCallback(
    (mode: 'page' | 'text') => {
      if (mode === settings.viewMode) return;
      if (mode === 'text') {
        pendingReflowFractionRef.current = pageCount > 1 ? (pageNumber - 1) / (pageCount - 1) : 0;
      }
      onUpdateSettings({ viewMode: mode });
    },
    [settings.viewMode, pageCount, pageNumber, onUpdateSettings]
  );

  // Keyboard shortcuts
  useEffect(() => {
    const onKeyDown = (e: KeyboardEvent) => {
      const tag = (e.target as HTMLElement | null)?.tagName;
      if (tag === 'INPUT' || tag === 'TEXTAREA' || tag === 'SELECT') return;

      if (e.key === 'Escape') {
        if (panel !== 'none') {
          setPanel('none');
        } else {
          onBack();
        }
        return;
      }
      if (e.key === 'ArrowRight' || e.key === 'PageDown' || e.key === 'j') {
        e.preventDefault();
        goNext();
      } else if (e.key === 'ArrowLeft' || e.key === 'PageUp' || e.key === 'k') {
        e.preventDefault();
        goPrev();
      } else if (e.key === ' ') {
        e.preventDefault();
        if (e.shiftKey) goPrev();
        else goNext();
      } else if (e.key.toLowerCase() === 'd') {
        onToggleTheme();
      } else if (e.key.toLowerCase() === 'b') {
        onToggleBookmark(book.id, pageNumber);
      } else if (e.key.toLowerCase() === 'm') {
        handleToggleViewMode(isTextMode ? 'page' : 'text');
      } else if (e.key.toLowerCase() === 'i') {
        setPanel((p) => (p === 'contents' ? 'none' : 'contents'));
      }
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [panel, onBack, goNext, goPrev, onToggleTheme, onToggleBookmark, book.id, pageNumber, handleToggleViewMode, isTextMode]);

  const handleStageClick = (e: MouseEvent<HTMLDivElement>) => {
    if (panel !== 'none') return;
    const selection = window.getSelection();
    if (selection && selection.toString().trim().length > 0) return;

    const target = e.target as HTMLElement;
    if (target.closest('button, input, a, aside, [role="dialog"]')) return;

    const rect = e.currentTarget.getBoundingClientRect();
    const zone = resolveTapZone(e.clientX, rect.left, rect.width);
    if (zone === 'prev') {
      goPrev();
    } else if (zone === 'next') {
      goNext();
    } else {
      setChromeVisible((v) => !v);
    }
  };

  const handleTouchStart = (e: TouchEvent<HTMLDivElement>) => {
    if (e.touches.length !== 1) return;
    touchStartRef.current = { x: e.touches[0].clientX, y: e.touches[0].clientY };
  };

  const handleTouchMove = (e: TouchEvent<HTMLDivElement>) => {
    if (!touchStartRef.current || e.touches.length !== 1) return;
    const dx = e.touches[0].clientX - touchStartRef.current.x;
    const dy = e.touches[0].clientY - touchStartRef.current.y;
    if (Math.abs(dx) > Math.abs(dy) && Math.abs(dx) > 8) {
      setDragOffsetX(Math.max(-96, Math.min(96, dx * 0.45)));
    }
  };

  const handleTouchEnd = (e: TouchEvent<HTMLDivElement>) => {
    if (!touchStartRef.current) return;
    const end = e.changedTouches[0];
    const dx = end.clientX - touchStartRef.current.x;
    const dy = end.clientY - touchStartRef.current.y;
    touchStartRef.current = null;
    setDragOffsetX(0);

    const action = resolveSwipeAction(dx, dy, 40);
    if (action === 'next') goNext();
    else if (action === 'prev') goPrev();
  };

  const displayCurrent = isTextMode ? reflowPageIdx + 1 : pageNumber;
  const displayTotal = isTextMode ? reflowTotalPages : pageCount;
  const progressPercent = computeProgressPercent(displayCurrent, displayTotal);
  const canPrev = displayCurrent > 1;
  const canNext = displayCurrent < displayTotal;
  const needsScrollInPageMode = !isTextMode && (settings.zoom > 1.01 || settings.fitMode === 'width');

  const scrubChapter = useMemo(() => {
    if (scrubbingPage === null) return null;
    const mappedPdf = isTextMode
      ? clampPage(Math.round(((scrubbingPage - 1) / Math.max(1, reflowTotalPages - 1)) * (pageCount - 1)) + 1, pageCount)
      : scrubbingPage;
    return getChapterForPage(mappedPdf);
  }, [scrubbingPage, isTextMode, reflowTotalPages, pageCount, getChapterForPage]);

  return (
    <div
      className="morph-reader-enter fixed inset-0 flex flex-col bg-[var(--bg-canvas)] text-[var(--ink-primary)] overflow-hidden select-none transition-colors duration-200"
      data-testid="reader-root"
    >
      {/* Top quiet chrome bar */}
      <header
        aria-hidden={!chromeVisible}
        className={`fixed top-0 left-0 right-0 z-30 border-b border-[var(--border-hairline)] bg-[var(--bg-canvas)]/95 backdrop-blur-sm pt-safe transition-opacity duration-200 ${
          chromeVisible ? 'opacity-100 pointer-events-auto' : 'opacity-0 pointer-events-none'
        }`}
      >
        <div className="h-12 px-2 sm:px-4 flex items-center justify-between gap-2">
          <div className="flex items-center gap-1 min-w-0 flex-1">
            <button
              type="button"
              onClick={onBack}
              aria-label="Back to library"
              tabIndex={chromeVisible ? 0 : -1}
              className="min-w-[38px] min-h-[38px] flex items-center justify-center rounded-xl text-[var(--ink-secondary)] hover:text-[var(--ink-primary)] hover:bg-[var(--bg-elevated)] active:scale-[0.95] transition-all shrink-0 focus-visible:outline-1 focus-visible:outline-[var(--accent)]"
            >
              <ArrowLeft className="w-[18px] h-[18px]" />
            </button>

            {/* 1-click Index trigger right on the book / chapter title */}
            <button
              type="button"
              onClick={() => setPanel((p) => (p === 'contents' ? 'none' : 'contents'))}
              aria-label="Open index"
              aria-expanded={panel === 'contents'}
              tabIndex={chromeVisible ? 0 : -1}
              className={`min-h-[36px] max-w-[260px] sm:max-w-[360px] px-2.5 flex items-center gap-1.5 rounded-xl text-left transition-all active:scale-[0.98] focus-visible:outline-1 focus-visible:outline-[var(--accent)] ${
                panel === 'contents'
                  ? 'bg-[var(--bg-elevated)] text-[var(--ink-primary)]'
                  : 'text-[var(--ink-primary)] hover:bg-[var(--bg-elevated)]'
              }`}
            >
              <span className="text-sm font-medium truncate">
                {activeChapter || book.title}
              </span>
              <ChevronDown
                className={`w-3.5 h-3.5 text-[var(--ink-secondary)] shrink-0 transition-transform duration-200 ${
                  panel === 'contents' ? 'rotate-180' : ''
                }`}
              />
            </button>
          </div>

          <div className="flex items-center gap-1 shrink-0">
            {/* Morphing Page / Text switch */}
            <div className="hidden sm:block mr-1">
              <SlidingSegment<'page' | 'text'>
                size="sm"
                ariaLabel="Reading layout"
                tabIndex={chromeVisible ? 0 : -1}
                value={settings.viewMode}
                onChange={handleToggleViewMode}
                options={[
                  { id: 'page', label: 'Page' },
                  { id: 'text', label: 'Text' },
                ]}
              />
            </div>

            <button
              type="button"
              tabIndex={chromeVisible ? 0 : -1}
              onClick={() => onToggleBookmark(book.id, pageNumber)}
              aria-label={isCurrentBookmarked ? 'Remove bookmark' : 'Bookmark page'}
              aria-pressed={isCurrentBookmarked}
              className={`min-w-[38px] min-h-[38px] flex items-center justify-center rounded-xl active:scale-[0.94] transition-all focus-visible:outline-1 focus-visible:outline-[var(--accent)] ${
                isCurrentBookmarked
                  ? 'text-[var(--accent)] hover:bg-[var(--bg-elevated)]'
                  : 'text-[var(--ink-secondary)] hover:text-[var(--ink-primary)] hover:bg-[var(--bg-elevated)]'
              }`}
            >
              <Bookmark
                className="w-[17px] h-[17px]"
                fill={isCurrentBookmarked ? 'currentColor' : 'none'}
              />
            </button>

            <button
              type="button"
              tabIndex={chromeVisible ? 0 : -1}
              onClick={onToggleTheme}
              aria-label={dark ? 'Switch to light mode' : 'Switch to dark mode'}
              className="min-w-[38px] min-h-[38px] flex items-center justify-center rounded-xl text-[var(--ink-secondary)] hover:text-[var(--ink-primary)] hover:bg-[var(--bg-elevated)] active:scale-[0.94] transition-all focus-visible:outline-1 focus-visible:outline-[var(--accent)]"
            >
              {dark ? <Sun className="w-[17px] h-[17px]" /> : <Moon className="w-[17px] h-[17px]" />}
            </button>

            <button
              type="button"
              tabIndex={chromeVisible ? 0 : -1}
              onClick={() => setPanel((p) => (p === 'display' ? 'none' : 'display'))}
              aria-label="Display settings"
              aria-expanded={panel === 'display'}
              className={`min-w-[38px] min-h-[38px] px-2 flex items-center justify-center rounded-xl text-sm font-reading-serif font-medium active:scale-[0.94] transition-all focus-visible:outline-1 focus-visible:outline-[var(--accent)] ${
                panel === 'display'
                  ? 'bg-[var(--bg-elevated)] text-[var(--ink-primary)]'
                  : 'text-[var(--ink-secondary)] hover:text-[var(--ink-primary)] hover:bg-[var(--bg-elevated)]'
              }`}
            >
              Aa
            </button>
          </div>
        </div>
      </header>

      {/* Main unobstructed reading stage */}
      <main
        ref={stageRef}
        onClick={handleStageClick}
        onTouchStart={handleTouchStart}
        onTouchMove={handleTouchMove}
        onTouchEnd={handleTouchEnd}
        className={`flex-1 relative w-full h-full flex items-center justify-center pt-12 pb-12 ${
          needsScrollInPageMode ? 'overflow-auto' : 'overflow-hidden'
        }`}
      >
        {isLoadingDoc ? (
          <div className="text-sm text-[var(--ink-secondary)]">Opening book…</div>
        ) : loadError ? (
          <div className="px-6 text-center space-y-4">
            <p className="text-sm text-[var(--ink-primary)]">{loadError}</p>
            <button
              type="button"
              onClick={onBack}
              className="min-h-[40px] px-4 rounded-xl border border-[var(--border-strong)] text-xs font-medium hover:bg-[var(--bg-elevated)]"
            >
              Return to library
            </button>
          </div>
        ) : !isTextMode ? (
          /* Original PDF Page View */
          <div
            className="flex items-center justify-center transition-opacity duration-150"
            style={{
              opacity: pageTurnFade ? 0.52 : isRenderingPage ? 0.86 : 1,
              transform: dragOffsetX ? `translateX(${dragOffsetX}px)` : undefined,
              transitionProperty: dragOffsetX ? 'none' : 'opacity, transform',
            }}
          >
            <canvas
              ref={canvasRef}
              data-testid="pdf-page-canvas"
              className="block max-w-none"
              style={{
                filter: getPdfCanvasFilter(settings.theme, settings.pdfInkMode),
              }}
            />
          </div>
        ) : (
          /* Reflowed Horizontal Multi-Column Book View */
          <div className="w-full h-full flex items-center justify-center overflow-hidden">
            {isExtractingText ? (
              <p className="text-sm text-[var(--ink-secondary)]">Preparing text…</p>
            ) : !reflowBlocks || reflowBlocks.length === 0 ? (
              <div className="px-6 text-center space-y-3 max-w-sm">
                <p className="text-sm text-[var(--ink-primary)]">
                  No selectable text was found in this PDF.
                </p>
                <button
                  type="button"
                  onClick={() => handleToggleViewMode('page')}
                  className="mt-1 min-h-[40px] px-4 rounded-xl border border-[var(--border-strong)] text-xs font-medium hover:bg-[var(--bg-elevated)]"
                >
                  View PDF Page
                </button>
              </div>
            ) : (
              <div
                ref={reflowViewportRef}
                data-testid="reflow-viewport"
                className="overflow-hidden relative"
                style={{
                  width: `${columnWidth}px`,
                  height: `${reflowContentHeight}px`,
                }}
              >
                <div
                  ref={reflowColumnsRef}
                  className={`select-text ${
                    settings.font === 'serif' ? 'font-reading-serif' : 'font-reading-sans'
                  }`}
                  style={{
                    height: `${reflowContentHeight}px`,
                    columnWidth: `${columnWidth}px`,
                    columnGap: `${columnGap}px`,
                    columnFill: 'auto',
                    fontSize: `${settings.fontSize}px`,
                    lineHeight: getLineHeightValue(settings.lineSpacing),
                    transform: `translateX(${-reflowPageIdx * stride + dragOffsetX}px)`,
                    transition: dragOffsetX
                      ? 'none'
                      : 'transform 240ms cubic-bezier(0.22, 1, 0.36, 1)',
                    willChange: 'transform',
                    color: 'var(--ink-primary)',
                  }}
                >
                  {reflowBlocks.map((block, idx) =>
                    block.kind === 'heading' ? (
                      <h2
                        key={`${block.sourcePage}-${idx}`}
                        className="font-semibold tracking-tight break-after-avoid break-inside-avoid pt-1"
                        style={{
                          fontSize: `${Math.round(settings.fontSize * 1.24)}px`,
                          lineHeight: 1.35,
                          marginTop: idx === 0 ? 0 : '1.35em',
                          marginBottom: '0.6em',
                        }}
                      >
                        {block.text}
                      </h2>
                    ) : (
                      <p
                        key={`${block.sourcePage}-${idx}`}
                        style={{
                          marginBottom: '0.9em',
                          textWrap: 'pretty',
                        }}
                      >
                        {block.text}
                      </p>
                    )
                  )}
                </div>
              </div>
            )}
          </div>
        )}

        {/* Quiet desktop edge hover affordances */}
        <button
          type="button"
          aria-label="Previous page"
          onClick={(e) => {
            e.stopPropagation();
            goPrev();
          }}
          disabled={!canPrev}
          className="hidden md:flex fixed left-3 top-1/2 -translate-y-1/2 w-10 h-16 items-center justify-center rounded-2xl text-[var(--ink-muted)] hover:text-[var(--ink-primary)] hover:bg-[var(--bg-surface)]/80 disabled:opacity-0 opacity-0 hover:opacity-100 focus-visible:opacity-100 transition-opacity focus-visible:outline-1 focus-visible:outline-[var(--accent)]"
        >
          <ChevronLeft className="w-5 h-5" />
        </button>
        <button
          type="button"
          aria-label="Next page"
          onClick={(e) => {
            e.stopPropagation();
            goNext();
          }}
          disabled={!canNext}
          className="hidden md:flex fixed right-3 top-1/2 -translate-y-1/2 w-10 h-16 items-center justify-center rounded-2xl text-[var(--ink-muted)] hover:text-[var(--ink-primary)] hover:bg-[var(--bg-surface)]/80 disabled:opacity-0 opacity-0 hover:opacity-100 focus-visible:opacity-100 transition-opacity focus-visible:outline-1 focus-visible:outline-[var(--accent)]"
        >
          <ChevronRight className="w-5 h-5" />
        </button>
      </main>

      {/* Bottom quiet scrubber bar with live scrub preview */}
      <footer
        aria-hidden={!chromeVisible}
        className={`fixed bottom-0 left-0 right-0 z-30 border-t border-[var(--border-hairline)] bg-[var(--bg-canvas)]/95 backdrop-blur-sm pb-safe transition-opacity duration-200 ${
          chromeVisible ? 'opacity-100 pointer-events-auto' : 'opacity-0 pointer-events-none'
        }`}
      >
        {scrubbingPage !== null && (
          <div className="morph-popover absolute -top-11 left-1/2 -translate-x-1/2 px-3 py-1.5 rounded-xl border border-[var(--border-hairline)] bg-[var(--bg-surface)] text-xs text-[var(--ink-primary)] whitespace-nowrap max-w-[85vw] truncate pointer-events-none tabular-nums">
            {scrubChapter ? `${scrubChapter} · ${scrubbingPage}/${displayTotal}` : `Page ${scrubbingPage} / ${displayTotal}`}
          </div>
        )}
        <div className="h-12 px-2 sm:px-5 flex items-center gap-2 sm:gap-4 max-w-4xl mx-auto">
          <button
            type="button"
            tabIndex={chromeVisible ? 0 : -1}
            onClick={goPrev}
            disabled={!canPrev}
            aria-label="Previous page"
            className="min-w-[38px] min-h-[38px] flex items-center justify-center rounded-xl text-[var(--ink-secondary)] hover:text-[var(--ink-primary)] hover:bg-[var(--bg-elevated)] disabled:opacity-30 active:scale-[0.94] transition-all shrink-0 focus-visible:outline-1 focus-visible:outline-[var(--accent)]"
          >
            <ChevronLeft className="w-4 h-4" />
          </button>

          <input
            type="range"
            className="reads-slider flex-1"
            aria-label="Reading progress"
            tabIndex={chromeVisible ? 0 : -1}
            min={1}
            max={Math.max(1, displayTotal)}
            value={Math.min(displayCurrent, Math.max(1, displayTotal))}
            onPointerDown={() => setScrubbingPage(displayCurrent)}
            onPointerUp={() => setScrubbingPage(null)}
            onPointerCancel={() => setScrubbingPage(null)}
            onBlur={() => setScrubbingPage(null)}
            onChange={(e) => {
              const target = Number(e.target.value);
              setScrubbingPage(target);
              if (isTextMode) {
                const idx = Math.max(0, Math.min(reflowTotalPages - 1, target - 1));
                setReflowPageIdx(idx);
                const mappedPdfPage = clampPage(
                  Math.round((idx / Math.max(1, reflowTotalPages - 1)) * (pageCount - 1)) + 1,
                  pageCount
                );
                setPageNumber(mappedPdfPage);
              } else {
                jumpToPdfPage(target);
              }
            }}
          />

          <button
            type="button"
            tabIndex={chromeVisible ? 0 : -1}
            onClick={() => setPanel((p) => (p === 'contents' ? 'none' : 'contents'))}
            aria-label="Jump to page or chapter"
            className="text-xs tabular-nums text-[var(--ink-secondary)] hover:text-[var(--ink-primary)] hover:bg-[var(--bg-elevated)] px-2 py-1.5 rounded-lg whitespace-nowrap shrink-0 transition-colors focus-visible:outline-1 focus-visible:outline-[var(--accent)]"
            data-testid="page-indicator"
          >
            <span>
              {displayCurrent} / {displayTotal}
            </span>
            <span className="hidden sm:inline ml-2 text-[var(--ink-muted)]">{progressPercent}%</span>
          </button>

          <button
            type="button"
            tabIndex={chromeVisible ? 0 : -1}
            onClick={goNext}
            disabled={!canNext}
            aria-label="Next page"
            className="min-w-[38px] min-h-[38px] flex items-center justify-center rounded-xl text-[var(--ink-secondary)] hover:text-[var(--ink-primary)] hover:bg-[var(--bg-elevated)] disabled:opacity-30 active:scale-[0.94] transition-all shrink-0 focus-visible:outline-1 focus-visible:outline-[var(--accent)]"
          >
            <ChevronRight className="w-4 h-4" />
          </button>
        </div>
      </footer>

      {/* Always-on 2px quiet reading progress hairline */}
      <div
        aria-hidden="true"
        className="fixed bottom-0 left-0 right-0 h-[2px] z-40 pointer-events-none bg-transparent"
      >
        <div
          className="h-full bg-[var(--accent)]/80 transition-all duration-200"
          style={{ width: `${progressPercent}%` }}
        />
      </div>

      {panel === 'display' && (
        <DisplayPanel
          settings={settings}
          onChange={(patch) => {
            if (patch.viewMode && patch.viewMode !== settings.viewMode) {
              handleToggleViewMode(patch.viewMode);
              const { viewMode: _unused, ...rest } = patch;
              if (Object.keys(rest).length > 0) onUpdateSettings(rest);
            } else {
              onUpdateSettings(patch);
            }
          }}
          onClose={() => setPanel('none')}
        />
      )}

      {panel === 'contents' && (
        <ContentsDrawer
          title={book.title}
          outline={outline}
          bookmarks={book.bookmarks}
          currentPage={pageNumber}
          pageCount={pageCount}
          onJumpToPage={jumpToPdfPage}
          onRemoveBookmark={(p) => onRemoveBookmark(book.id, p)}
          onClose={() => setPanel('none')}
        />
      )}
    </div>
  );
}
