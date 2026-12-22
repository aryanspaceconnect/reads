import {
  useCallback,
  useEffect,
  useLayoutEffect,
  useMemo,
  useRef,
  useState,
  type MouseEvent,
  type ReactNode,
  type TouchEvent,
} from 'react';
import { TextLayer, type PDFDocumentProxy, type RenderTask } from 'pdfjs-dist';
import {
  ArrowLeft,
  Bookmark,
  ChevronDown,
  ChevronLeft,
  ChevronRight,
  Moon,
  Sun,
} from 'lucide-react';
import type {
  BookRecord,
  HighlightColor,
  HighlightEntry,
  LookupResult,
  OutlineItem,
  ReaderSettings,
  ReflowBlock,
} from '../types';
import {
  clampPage,
  computeProgressPercent,
  getLineHeightValue,
  getMarginPx,
  getPdfCanvasFilter,
  isDarkTheme,
  resolveSwipeAction,
  resolveTapZone,
  type RectBox,
} from '../utils/readerMath';
import { lookupPhrase } from '../utils/apiClient';
import { extractPageBlocksFromDoc, extractPdfOutline, openPdfDocument } from '../utils/pdfEngine';
import { loadHighlights, loadPdfBytes, saveHighlights } from '../utils/storage';
import { DisplayPanel } from './DisplayPanel';
import { ContentsDrawer } from './ContentsDrawer';
import { SlidingSegment } from './SlidingSegment';
import { LookupPopover, SelectionToolbar } from './SelectionLookup';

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

interface ActiveSelection {
  text: string;
  context: string;
  rect: RectBox;
}

function renderTextWithHighlights(text: string, highlights: HighlightEntry[]): ReactNode {
  if (highlights.length === 0) return text;

  const ranges: Array<{ start: number; end: number; color: HighlightColor }> = [];
  for (const hl of highlights) {
    const needle = hl.text.trim();
    if (needle.length < 2) continue;
    const idx = text.indexOf(needle);
    if (idx !== -1) {
      ranges.push({ start: idx, end: idx + needle.length, color: hl.color });
    }
  }
  if (ranges.length === 0) return text;

  ranges.sort((a, b) => a.start - b.start);
  const nodes: ReactNode[] = [];
  let cursor = 0;
  for (let i = 0; i < ranges.length; i++) {
    const r = ranges[i];
    if (r.start < cursor) continue;
    if (r.start > cursor) {
      nodes.push(text.slice(cursor, r.start));
    }
    const bg =
      r.color === 'sage'
        ? 'var(--hl-sage)'
        : r.color === 'slate'
          ? 'var(--hl-slate)'
          : 'var(--hl-amber)';
    nodes.push(
      <mark
        key={`${r.start}-${i}`}
        className="rounded-[3px] px-[1px] text-inherit"
        style={{ backgroundColor: bg }}
      >
        {text.slice(r.start, r.end)}
      </mark>
    );
    cursor = r.end;
  }
  if (cursor < text.length) {
    nodes.push(text.slice(cursor));
  }
  return nodes;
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

  // Per-book highlights
  const [highlights, setHighlights] = useState<HighlightEntry[]>(() => loadHighlights(book.id));

  // Selection toolbar & non-overlapping phrase search lookup state
  const [selection, setSelection] = useState<ActiveSelection | null>(null);
  const [lookupState, setLookupState] = useState<{
    query: string;
    anchor: RectBox;
    loading: boolean;
    result: LookupResult | null;
    error: string | null;
  } | null>(null);

  // Reflow text mode state
  const [reflowBlocks, setReflowBlocks] = useState<ReflowBlock[] | null>(null);
  const [isExtractingText, setIsExtractingText] = useState(false);
  const [reflowPageIdx, setReflowPageIdx] = useState(0);
  const [reflowTotalPages, setReflowTotalPages] = useState(1);
  const reflowViewportRef = useRef<HTMLDivElement>(null);
  const reflowColumnsRef = useRef<HTMLDivElement>(null);
  const [stageSize, setStageSize] = useState({ width: 0, height: 0 });
  const pendingReflowFractionRef = useRef<number | null>(
    book.reflowOffset > 0 ? book.reflowOffset : null
  );

  // Double-buffered canvas & selectable textLayer refs
  const stageRef = useRef<HTMLDivElement>(null);
  const canvasRef = useRef<HTMLCanvasElement>(null);
  const ghostCanvasRef = useRef<HTMLCanvasElement>(null);
  const textLayerRef = useRef<HTMLDivElement>(null);
  const activeTextLayerRef = useRef<TextLayer | null>(null);
  const renderTaskRef = useRef<RenderTask | null>(null);
  const thumbCacheRef = useRef<Map<number, string>>(new Map());
  const touchStartRef = useRef<{ x: number; y: number } | null>(null);
  const [dragOffsetX, setDragOffsetX] = useState(0);

  // Double-buffered offscreen cache + calm cross-dissolve transition state
  const [turnSeq, setTurnSeq] = useState(0);
  const [turnDir, setTurnDir] = useState<'none' | 'next' | 'prev'>('none');
  const [ghostActive, setGhostActive] = useState<'none' | 'next' | 'prev'>('none');
  const [reflowTurnSeq, setReflowTurnSeq] = useState(0);
  const ghostTimerRef = useRef<number | null>(null);
  const pendingTurnDirRef = useRef<'none' | 'next' | 'prev'>('none');
  const pageCacheRef = useRef<
    Map<
      string,
      {
        canvas: HTMLCanvasElement;
        cssW: number;
        cssH: number;
        scale: number;
      }
    >
  >(new Map());
  const prefetchTimerRef = useRef<number | null>(null);

  const dark = isDarkTheme(settings.theme);
  const isTextMode = settings.viewMode === 'text';

  const isCurrentBookmarked = useMemo(
    () => book.bookmarks.some((b) => b.page === pageNumber),
    [book.bookmarks, pageNumber]
  );

  // Load highlights and reset caches whenever switching books
  useEffect(() => {
    setHighlights(loadHighlights(book.id));
    thumbCacheRef.current = new Map();
    pageCacheRef.current.clear();
    pendingTurnDirRef.current = 'none';
    setSelection(null);
    setLookupState(null);
  }, [book.id]);

  // Persist highlights per book
  const addHighlight = useCallback(
    (text: string, color: HighlightColor) => {
      const cleaned = text.replace(/\s+/g, ' ').trim();
      if (!cleaned) return;
      const entry: HighlightEntry = {
        id: `hl-${Date.now()}-${Math.random().toString(36).slice(2, 6)}`,
        page: pageNumber,
        text: cleaned.slice(0, 420),
        color,
        createdAt: Date.now(),
      };
      setHighlights((prev) => {
        const next = [entry, ...prev].slice(0, 200);
        saveHighlights(book.id, next);
        return next;
      });
      setSelection(null);
      window.getSelection()?.removeAllRanges();
    },
    [book.id, pageNumber]
  );

  const removeHighlight = useCallback(
    (id: string) => {
      setHighlights((prev) => {
        const next = prev.filter((h) => h.id !== id);
        saveHighlights(book.id, next);
        return next;
      });
    },
    [book.id]
  );

  // Start a calm overlapping cross-dissolve once incoming pixels are painted
  const startCrossDissolveFromCurrent = useCallback((direction: 'next' | 'prev') => {
    const src = canvasRef.current;
    const ghost = ghostCanvasRef.current;
    if (src && ghost && src.width > 0 && src.height > 0) {
      ghost.width = src.width;
      ghost.height = src.height;
      ghost.style.width = src.style.width;
      ghost.style.height = src.style.height;
      const gCtx = ghost.getContext('2d');
      if (gCtx) {
        gCtx.clearRect(0, 0, ghost.width, ghost.height);
        gCtx.drawImage(src, 0, 0);
      }
      if (ghostTimerRef.current) window.clearTimeout(ghostTimerRef.current);
      setGhostActive(direction);
      ghostTimerRef.current = window.setTimeout(() => {
        setGhostActive('none');
      }, 400);
    }
    setTurnDir(direction);
    setTurnSeq((n) => n + 1);
  }, []);

  useEffect(() => {
    return () => {
      if (ghostTimerRef.current) window.clearTimeout(ghostTimerRef.current);
      if (prefetchTimerRef.current) window.clearTimeout(prefetchTimerRef.current);
    };
  }, []);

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
    setTurnDir('none');
    setGhostActive('none');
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
      activeTextLayerRef.current?.cancel();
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

  // Helper to render any PDF page strictly offscreen (never clears active view)
  const renderPageOffscreen = useCallback(
    async (
      doc: PDFDocumentProxy,
      targetPage: number,
      width: number,
      height: number,
      fitMode: ReaderSettings['fitMode'],
      zoom: number,
      trackCancel?: boolean
    ) => {
      const page = await doc.getPage(targetPage);
      try {
        const baseVp = page.getViewport({ scale: 1 });
        const padX = width < 640 ? 12 : 48;
        const padY = width < 640 ? 20 : 32;
        const availW = Math.max(120, width - padX * 2);
        const availH = Math.max(120, height - 96 - padY * 2);

        const fitScale =
          fitMode === 'width'
            ? availW / baseVp.width
            : Math.min(availW / baseVp.width, availH / baseVp.height);

        const scale = Math.max(0.3, fitScale * zoom);
        const dpr = Math.min(window.devicePixelRatio || 1, 2);
        const cssViewport = page.getViewport({ scale });
        const renderViewport = page.getViewport({ scale: scale * dpr });
        const cssW = Math.floor(cssViewport.width);
        const cssH = Math.floor(cssViewport.height);

        const offscreen = document.createElement('canvas');
        offscreen.width = Math.ceil(renderViewport.width);
        offscreen.height = Math.ceil(renderViewport.height);
        offscreen.style.width = `${cssW}px`;
        offscreen.style.height = `${cssH}px`;

        const ctx = offscreen.getContext('2d');
        if (!ctx) return null;
        ctx.fillStyle = '#ffffff';
        ctx.fillRect(0, 0, offscreen.width, offscreen.height);

        const task = page.render({ canvas: offscreen, canvasContext: ctx, viewport: renderViewport });
        if (trackCancel) {
          renderTaskRef.current = task;
        }
        await task.promise;

        return { canvas: offscreen, cssW, cssH, scale, cssViewport };
      } finally {
        page.cleanup();
      }
    },
    []
  );

  // Double-buffered render: keep old page calm on screen until incoming page is
  // fully painted offscreen (or blitted in <1ms from adjacent-page cache)
  useEffect(() => {
    if (isLoadingDoc || !pdfDoc || isTextMode || stageSize.width <= 0 || stageSize.height <= 0) return;
    const targetCanvas = canvasRef.current;
    if (!targetCanvas) return;

    let cancelled = false;
    const makeKey = (p: number) =>
      `${p}:${stageSize.width}x${stageSize.height}:${settings.fitMode}:${settings.zoom.toFixed(2)}`;
    const activeKey = makeKey(pageNumber);

    const storeInCache = (
      key: string,
      entry: { canvas: HTMLCanvasElement; cssW: number; cssH: number; scale: number }
    ) => {
      const cache = pageCacheRef.current;
      if (cache.has(key)) cache.delete(key);
      cache.set(key, entry);
      while (cache.size > 7) {
        const oldestKey = cache.keys().next().value;
        if (!oldestKey) break;
        cache.delete(oldestKey);
      }
    };

    const blitAndReveal = (entry: {
      canvas: HTMLCanvasElement;
      cssW: number;
      cssH: number;
      scale: number;
    }) => {
      const dir = pendingTurnDirRef.current;
      pendingTurnDirRef.current = 'none';
      if (dir !== 'none') {
        startCrossDissolveFromCurrent(dir);
      }
      targetCanvas.width = entry.canvas.width;
      targetCanvas.height = entry.canvas.height;
      targetCanvas.style.width = `${entry.cssW}px`;
      targetCanvas.style.height = `${entry.cssH}px`;
      const ctx = targetCanvas.getContext('2d');
      if (ctx) {
        ctx.clearRect(0, 0, targetCanvas.width, targetCanvas.height);
        ctx.drawImage(entry.canvas, 0, 0);
      }
      setIsRenderingPage(false);
    };

    const attachTextLayer = async (cssW: number, cssH: number, scale: number) => {
      const tlContainer = textLayerRef.current;
      if (cancelled || !tlContainer) return;
      try {
        activeTextLayerRef.current?.cancel();
        const page = await pdfDoc.getPage(pageNumber);
        try {
          if (cancelled) return;
          const cssViewport = page.getViewport({ scale });
          const textContent = await page.getTextContent();
          if (cancelled) return;
          tlContainer.innerHTML = '';
          tlContainer.style.width = `${cssW}px`;
          tlContainer.style.height = `${cssH}px`;
          tlContainer.style.setProperty('--total-scale-factor', String(scale));
          const tl = new TextLayer({
            textContentSource: textContent,
            container: tlContainer,
            viewport: cssViewport,
          });
          activeTextLayerRef.current = tl;
          await tl.render();
        } finally {
          page.cleanup();
        }
      } catch {
        // Non-fatal for scanned/image-only PDFs
      }
    };

    const scheduleAdjacentPrefetch = () => {
      if (prefetchTimerRef.current) window.clearTimeout(prefetchTimerRef.current);
      prefetchTimerRef.current = window.setTimeout(async () => {
        if (cancelled) return;
        const neighbors = [pageNumber + 1, pageNumber - 1].filter(
          (p) => p >= 1 && p <= pdfDoc.numPages && !pageCacheRef.current.has(makeKey(p))
        );
        for (const nPage of neighbors) {
          if (cancelled) return;
          try {
            const rendered = await renderPageOffscreen(
              pdfDoc,
              nPage,
              stageSize.width,
              stageSize.height,
              settings.fitMode,
              settings.zoom,
              false
            );
            if (!cancelled && rendered) {
              storeInCache(makeKey(nPage), {
                canvas: rendered.canvas,
                cssW: rendered.cssW,
                cssH: rendered.cssH,
                scale: rendered.scale,
              });
            }
          } catch {
            // Silent best-effort prefetch
          }
        }
      }, 120);
    };

    const cached = pageCacheRef.current.get(activeKey);
    if (cached) {
      // Instant zero-flash blit from prefetched offscreen canvas
      blitAndReveal(cached);
      void attachTextLayer(cached.cssW, cached.cssH, cached.scale);
      scheduleAdjacentPrefetch();
      return () => {
        cancelled = true;
        if (prefetchTimerRef.current) window.clearTimeout(prefetchTimerRef.current);
        activeTextLayerRef.current?.cancel();
      };
    }

    setIsRenderingPage(true);
    (async () => {
      try {
        renderTaskRef.current?.cancel();
        activeTextLayerRef.current?.cancel();
        const rendered = await renderPageOffscreen(
          pdfDoc,
          pageNumber,
          stageSize.width,
          stageSize.height,
          settings.fitMode,
          settings.zoom,
          true
        );
        if (cancelled || !rendered) return;
        const entry = {
          canvas: rendered.canvas,
          cssW: rendered.cssW,
          cssH: rendered.cssH,
          scale: rendered.scale,
        };
        storeInCache(activeKey, entry);
        blitAndReveal(entry);
        void attachTextLayer(entry.cssW, entry.cssH, entry.scale);
        scheduleAdjacentPrefetch();
      } catch (err) {
        const isCancel =
          err instanceof Error &&
          (err.name === 'RenderingCancelledException' || err.message.includes('Rendering cancelled'));
        if (!isCancel && !cancelled) {
          pendingTurnDirRef.current = 'none';
          setIsRenderingPage(false);
        }
      }
    })();

    return () => {
      cancelled = true;
      if (prefetchTimerRef.current) window.clearTimeout(prefetchTimerRef.current);
      renderTaskRef.current?.cancel();
      activeTextLayerRef.current?.cancel();
    };
  }, [
    isLoadingDoc,
    pdfDoc,
    isTextMode,
    pageNumber,
    settings.fitMode,
    settings.zoom,
    stageSize.width,
    stageSize.height,
    renderPageOffscreen,
    startCrossDissolveFromCurrent,
  ]);

  // Listen for intentional text selection to show the floating Highlight/Search/Copy bar
  useEffect(() => {
    let debounceTimer: number | null = null;
    const onSelectionChange = () => {
      if (debounceTimer) window.clearTimeout(debounceTimer);
      debounceTimer = window.setTimeout(() => {
        if (panel !== 'none' || lookupState !== null) return;
        const sel = window.getSelection();
        const text = sel?.toString().replace(/\s+/g, ' ').trim() ?? '';
        if (!sel || sel.rangeCount === 0 || text.length < 2) {
          setSelection(null);
          return;
        }
        const range = sel.getRangeAt(0);
        const stage = stageRef.current;
        if (!stage || !stage.contains(range.commonAncestorContainer)) {
          setSelection(null);
          return;
        }
        const rect = range.getBoundingClientRect();
        if (rect.width <= 0 && rect.height <= 0) {
          setSelection(null);
          return;
        }
        const nodeText = range.commonAncestorContainer.textContent ?? '';
        setSelection({
          text: text.slice(0, 260),
          context: nodeText.replace(/\s+/g, ' ').trim().slice(0, 280),
          rect: {
            left: rect.left,
            top: rect.top,
            right: rect.right,
            bottom: rect.bottom,
          },
        });
      }, 120);
    };

    document.addEventListener('selectionchange', onSelectionChange);
    return () => {
      if (debounceTimer) window.clearTimeout(debounceTimer);
      document.removeEventListener('selectionchange', onSelectionChange);
    };
  }, [panel, lookupState]);

  const handleSearchSelection = useCallback(async () => {
    if (!selection) return;
    const query = selection.text.slice(0, 180);
    const context = selection.context;
    const anchor = selection.rect;
    setSelection(null);
    setLookupState({ query, anchor, loading: true, result: null, error: null });
    try {
      const result = await lookupPhrase(query, context);
      setLookupState({ query, anchor, loading: false, result, error: null });
    } catch (err) {
      setLookupState({
        query,
        anchor,
        loading: false,
        result: null,
        error: err instanceof Error ? err.message : 'Lookup failed.',
      });
    }
  }, [selection]);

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
        const target = Math.min(
          count - 1,
          Math.max(0, Math.round(pendingReflowFractionRef.current * (count - 1)))
        );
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

  const clearSelectionOverlays = useCallback(() => {
    setSelection(null);
    setLookupState(null);
  }, []);

  const goNext = useCallback(() => {
    clearSelectionOverlays();
    if (isTextMode) {
      setReflowPageIdx((prev) => {
        if (prev >= reflowTotalPages - 1) return prev;
        const next = prev + 1;
        setReflowTurnSeq((n) => n + 1);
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
        pendingTurnDirRef.current = 'next';
        return prev + 1;
      });
    }
  }, [isTextMode, reflowTotalPages, pageCount, clearSelectionOverlays]);

  const goPrev = useCallback(() => {
    clearSelectionOverlays();
    if (isTextMode) {
      setReflowPageIdx((prev) => {
        if (prev <= 0) return prev;
        const next = prev - 1;
        setReflowTurnSeq((n) => n + 1);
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
        pendingTurnDirRef.current = 'prev';
        return prev - 1;
      });
    }
  }, [isTextMode, reflowTotalPages, pageCount, clearSelectionOverlays]);

  const jumpToPdfPage = useCallback(
    (target: number) => {
      clearSelectionOverlays();
      const clamped = clampPage(target, pageCount);
      if (clamped !== pageNumber && !isTextMode) {
        pendingTurnDirRef.current = clamped > pageNumber ? 'next' : 'prev';
      }
      setPageNumber(clamped);
      if (isTextMode && reflowTotalPages > 1) {
        const idx = Math.round(((clamped - 1) / Math.max(1, pageCount - 1)) * (reflowTotalPages - 1));
        setReflowTurnSeq((n) => n + 1);
        setReflowPageIdx(Math.min(reflowTotalPages - 1, Math.max(0, idx)));
      } else {
        pendingReflowFractionRef.current = pageCount > 1 ? (clamped - 1) / (pageCount - 1) : 0;
      }
    },
    [isTextMode, pageCount, pageNumber, reflowTotalPages, clearSelectionOverlays]
  );

  const handleToggleViewMode = useCallback(
    (mode: 'page' | 'text') => {
      if (mode === settings.viewMode) return;
      clearSelectionOverlays();
      if (mode === 'text') {
        pendingReflowFractionRef.current = pageCount > 1 ? (pageNumber - 1) / (pageCount - 1) : 0;
      }
      onUpdateSettings({ viewMode: mode });
    },
    [settings.viewMode, pageCount, pageNumber, onUpdateSettings, clearSelectionOverlays]
  );

  // Keyboard shortcuts
  useEffect(() => {
    const onKeyDown = (e: KeyboardEvent) => {
      const tag = (e.target as HTMLElement | null)?.tagName;
      if (tag === 'INPUT' || tag === 'TEXTAREA' || tag === 'SELECT') return;

      if (e.key === 'Escape') {
        if (lookupState) {
          setLookupState(null);
        } else if (selection) {
          setSelection(null);
        } else if (panel !== 'none') {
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
  }, [
    panel,
    lookupState,
    selection,
    onBack,
    goNext,
    goPrev,
    onToggleTheme,
    onToggleBookmark,
    book.id,
    pageNumber,
    handleToggleViewMode,
    isTextMode,
  ]);

  const handleStageClick = (e: MouseEvent<HTMLDivElement>) => {
    if (panel !== 'none') return;
    if (lookupState) {
      setLookupState(null);
      return;
    }
    const sel = window.getSelection();
    if (sel && sel.toString().trim().length > 0) return;

    const target = e.target as HTMLElement;
    if (target.closest('button, input, a, aside, [role="dialog"], [role="toolbar"]')) return;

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
    if (Math.abs(dx) > Math.abs(dy) && Math.abs(dx) > 10) {
      setDragOffsetX(Math.max(-110, Math.min(110, dx * 0.55)));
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
      ? clampPage(
          Math.round(((scrubbingPage - 1) / Math.max(1, reflowTotalPages - 1)) * (pageCount - 1)) + 1,
          pageCount
        )
      : scrubbingPage;
    return getChapterForPage(mappedPdf);
  }, [scrubbingPage, isTextMode, reflowTotalPages, pageCount, getChapterForPage]);

  const ab = turnSeq % 2 === 0 ? 'a' : 'b';
  const pageInClass =
    turnDir === 'next' ? `page-in-next-${ab}` : turnDir === 'prev' ? `page-in-prev-${ab}` : '';
  const ghostOutClass =
    ghostActive === 'next'
      ? `page-out-next-${ab}`
      : ghostActive === 'prev'
        ? `page-out-prev-${ab}`
        : '';

  return (
    <div
      className="morph-reader-enter fixed inset-0 flex flex-col bg-[var(--bg-canvas)] text-[var(--ink-primary)] overflow-hidden transition-colors duration-200"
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
              className="min-w-[38px] min-h-[38px] flex items-center justify-center rounded-xl text-[var(--ink-secondary)] hover:text-[var(--ink-primary)] hover:bg-[var(--bg-elevated)] active:scale-[0.95] transition-all shrink-0"
            >
              <ArrowLeft className="w-[18px] h-[18px]" />
            </button>

            <button
              type="button"
              onClick={() => setPanel((p) => (p === 'contents' ? 'none' : 'contents'))}
              aria-label="Open index"
              aria-expanded={panel === 'contents'}
              tabIndex={chromeVisible ? 0 : -1}
              className={`min-h-[36px] max-w-[260px] sm:max-w-[360px] px-2.5 flex items-center gap-1.5 rounded-xl text-left transition-all active:scale-[0.98] ${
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
              className={`min-w-[38px] min-h-[38px] flex items-center justify-center rounded-xl active:scale-[0.94] transition-all ${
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
              className="min-w-[38px] min-h-[38px] flex items-center justify-center rounded-xl text-[var(--ink-secondary)] hover:text-[var(--ink-primary)] hover:bg-[var(--bg-elevated)] active:scale-[0.94] transition-all"
            >
              {dark ? <Sun className="w-[17px] h-[17px]" /> : <Moon className="w-[17px] h-[17px]" />}
            </button>

            <button
              type="button"
              tabIndex={chromeVisible ? 0 : -1}
              onClick={() => setPanel((p) => (p === 'display' ? 'none' : 'display'))}
              aria-label="Display settings"
              aria-expanded={panel === 'display'}
              className={`min-w-[38px] min-h-[38px] px-2 flex items-center justify-center rounded-xl text-sm font-reading-serif font-medium active:scale-[0.94] transition-all ${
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
          /* Double-buffered Original PDF Page View with calm cross-dissolve & selectable TextLayer */
          <div
            className="relative flex items-center justify-center w-full h-full"
            style={{
              transform: dragOffsetX ? `translate3d(${dragOffsetX}px, 0, 0)` : undefined,
              transition: dragOffsetX ? 'none' : 'transform 260ms cubic-bezier(0.37, 0, 0.63, 1)',
            }}
          >
            {/* Outgoing page centered behind incoming page for seamless zero-flash dissolve */}
            <div className="pointer-events-none absolute inset-0 flex items-center justify-center">
              <canvas
                ref={ghostCanvasRef}
                aria-hidden="true"
                className={`block max-w-none ${ghostActive !== 'none' ? ghostOutClass : 'opacity-0'}`}
                style={{
                  filter: getPdfCanvasFilter(settings.theme, settings.pdfInkMode),
                  willChange: 'transform, opacity',
                }}
              />
            </div>

            {/* Active page canvas + aligned transparent selectable TextLayer (kept mounted!) */}
            <div
              className={`relative ${pageInClass}`}
              style={{
                willChange: 'transform, opacity',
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
              <div ref={textLayerRef} className="reads-text-layer" />
            </div>
          </div>
        ) : (
          /* Reflowed Horizontal Multi-Column Book View with highlights & smooth spring slide */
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
                    reflowTurnSeq > 0 && !dragOffsetX
                      ? reflowTurnSeq % 2 === 0
                        ? 'reflow-settle-a'
                        : 'reflow-settle-b'
                      : ''
                  } ${
                    settings.font === 'serif' ? 'font-reading-serif' : 'font-reading-sans'
                  }`}
                  style={{
                    height: `${reflowContentHeight}px`,
                    columnWidth: `${columnWidth}px`,
                    columnGap: `${columnGap}px`,
                    columnFill: 'auto',
                    fontSize: `${settings.fontSize}px`,
                    lineHeight: getLineHeightValue(settings.lineSpacing),
                    transform: `translate3d(${-reflowPageIdx * stride + dragOffsetX}px, 0, 0)`,
                    transition: dragOffsetX
                      ? 'none'
                      : 'transform 420ms cubic-bezier(0.37, 0, 0.63, 1)',
                    willChange: 'transform, opacity',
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
                        {renderTextWithHighlights(block.text, highlights)}
                      </h2>
                    ) : (
                      <p
                        key={`${block.sourcePage}-${idx}`}
                        style={{
                          marginBottom: '0.9em',
                          textWrap: 'pretty',
                        }}
                      >
                        {renderTextWithHighlights(block.text, highlights)}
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
          className="hidden md:flex fixed left-3 top-1/2 -translate-y-1/2 w-10 h-16 items-center justify-center rounded-2xl text-[var(--ink-muted)] hover:text-[var(--ink-primary)] hover:bg-[var(--bg-surface)]/80 disabled:opacity-0 opacity-0 hover:opacity-100 focus-visible:opacity-100 transition-opacity"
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
          className="hidden md:flex fixed right-3 top-1/2 -translate-y-1/2 w-10 h-16 items-center justify-center rounded-2xl text-[var(--ink-muted)] hover:text-[var(--ink-primary)] hover:bg-[var(--bg-surface)]/80 disabled:opacity-0 opacity-0 hover:opacity-100 focus-visible:opacity-100 transition-opacity"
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
            className="min-w-[38px] min-h-[38px] flex items-center justify-center rounded-xl text-[var(--ink-secondary)] hover:text-[var(--ink-primary)] hover:bg-[var(--bg-elevated)] disabled:opacity-30 active:scale-[0.94] transition-all shrink-0"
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
            aria-label="Open index"
            className="text-xs tabular-nums text-[var(--ink-secondary)] hover:text-[var(--ink-primary)] hover:bg-[var(--bg-elevated)] px-2 py-1.5 rounded-lg whitespace-nowrap shrink-0 transition-colors"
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
            className="min-w-[38px] min-h-[38px] flex items-center justify-center rounded-xl text-[var(--ink-secondary)] hover:text-[var(--ink-primary)] hover:bg-[var(--bg-elevated)] disabled:opacity-30 active:scale-[0.94] transition-all shrink-0"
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

      {/* Floating non-overlapping Selection Toolbar */}
      {selection && !lookupState && panel === 'none' && (
        <SelectionToolbar
          text={selection.text}
          anchor={selection.rect}
          onHighlight={(color) => addHighlight(selection.text, color)}
          onSearch={() => void handleSearchSelection()}
          onClose={() => setSelection(null)}
        />
      )}

      {/* Floating non-overlapping Phrase Lookup Card */}
      {lookupState && (
        <LookupPopover
          query={lookupState.query}
          anchor={lookupState.anchor}
          isLoading={lookupState.loading}
          result={lookupState.result}
          error={lookupState.error}
          onClose={() => setLookupState(null)}
        />
      )}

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
          pdfDoc={pdfDoc}
          theme={settings.theme}
          pdfInkMode={settings.pdfInkMode}
          outline={outline}
          bookmarks={book.bookmarks}
          highlights={highlights}
          thumbnailCache={thumbCacheRef.current}
          currentPage={pageNumber}
          pageCount={pageCount}
          onJumpToPage={jumpToPdfPage}
          onRemoveBookmark={(p) => onRemoveBookmark(book.id, p)}
          onRemoveHighlight={removeHighlight}
          onClose={() => setPanel('none')}
        />
      )}
    </div>
  );
}
