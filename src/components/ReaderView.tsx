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
import { parseDocumentBytes } from '../utils/docParser';
import { loadHighlights, loadPdfBytes, saveHighlights } from '../utils/storage';
import { DisplayPanel } from './DisplayPanel';
import { ContentsDrawer } from './ContentsDrawer';
import { SlidingSegment } from './SlidingSegment';
import {
  HighlightEditorPopover,
  LookupPopover,
  SelectionToolbar,
  getHighlightSwatch,
} from './SelectionLookup';
import type { HighlightRect, HighlightStyle, InlineSpan } from '../types';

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
  normalizedRects?: HighlightRect[];
}

/** Capture normalized 0..1 page-space rects for a Selection Range relative to a container, merging adjacent fragments on the same line */
function captureNormalizedRects(range: Range, container: HTMLElement | null): HighlightRect[] {
  if (!container) return [];
  const base = container.getBoundingClientRect();
  if (base.width <= 0 || base.height <= 0) return [];
  const raw = Array.from(range.getClientRects())
    .filter((r) => r.width > 1 && r.height > 1)
    .map((r) => ({
      x: Math.max(0, Math.min(1, (r.left - base.left) / base.width)),
      y: Math.max(0, Math.min(1, (r.top - base.top) / base.height)),
      w: Math.max(0, Math.min(1, r.width / base.width)),
      h: Math.max(0, Math.min(1, r.height / base.height)),
    }))
    .filter((r) => r.w > 0.002 && r.h > 0.002 && r.x < 1 && r.y < 1);

  if (raw.length === 0) return [];
  raw.sort((a, b) => (Math.abs(a.y - b.y) > 0.006 ? a.y - b.y : a.x - b.x));

  const merged: HighlightRect[] = [];
  for (const r of raw) {
    const prev = merged[merged.length - 1];
    if (
      prev &&
      Math.abs(prev.y - r.y) < Math.max(prev.h, r.h) * 0.45 &&
      r.x <= prev.x + prev.w + 0.012
    ) {
      const x1 = Math.min(prev.x, r.x);
      const y1 = Math.min(prev.y, r.y);
      const x2 = Math.max(prev.x + prev.w, r.x + r.w);
      const y2 = Math.max(prev.y + prev.h, r.y + r.h);
      prev.x = x1;
      prev.y = y1;
      prev.w = x2 - x1;
      prev.h = y2 - y1;
    } else {
      merged.push({ ...r });
    }
  }
  return merged.slice(0, 60);
}

function renderTextWithHighlights(text: string, highlights: HighlightEntry[]): ReactNode {
  if (highlights.length === 0) return text;

  const ranges: Array<{ start: number; end: number; color: HighlightColor; style: HighlightStyle }> = [];
  for (const hl of highlights) {
    const needle = hl.text.trim();
    if (needle.length < 2) continue;
    const idx = text.indexOf(needle);
    if (idx !== -1) {
      ranges.push({
        start: idx,
        end: idx + needle.length,
        color: hl.color,
        style: hl.style ?? 'fill',
      });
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
    const swatch = getHighlightSwatch(r.color);
    nodes.push(
      <mark
        key={`${r.start}-${i}`}
        className="rounded-[3px] px-[1px] text-inherit"
        style={
          r.style === 'underline'
            ? { backgroundColor: 'transparent', borderBottom: `2px solid ${swatch.dot}` }
            : { backgroundColor: swatch.fill }
        }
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

function renderInlineSpans(
  spans: InlineSpan[] | undefined,
  fallbackText: string,
  highlights: HighlightEntry[]
): ReactNode {
  if (!spans || spans.length === 0) {
    return renderTextWithHighlights(fallbackText, highlights);
  }
  return spans.map((s, idx) => {
    let content: ReactNode = renderTextWithHighlights(s.text, highlights);
    if (s.code) {
      content = (
        <code className="px-1.5 py-0.5 rounded bg-[var(--bg-elevated)] font-mono text-[0.86em] text-[var(--ink-primary)]">
          {content}
        </code>
      );
    }
    if (s.bold) content = <strong className="font-semibold">{content}</strong>;
    if (s.italic) content = <em className="italic">{content}</em>;
    if (s.underline) content = <span className="underline underline-offset-2">{content}</span>;
    if (s.strike) content = <s className="opacity-70">{content}</s>;
    if (s.href) {
      content = (
        <a
          href={s.href}
          target="_blank"
          rel="noopener noreferrer"
          className="text-[var(--accent)] underline decoration-[var(--accent)]/50 underline-offset-2"
        >
          {content}
        </a>
      );
    }
    return <span key={idx}>{content}</span>;
  });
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
  const [scrubbingPage, setScrubbingPage] = useState<number | null>(null);

  // Per-book highlights
  const [highlights, setHighlights] = useState<HighlightEntry[]>(() => loadHighlights(book.id));

  // Selection toolbar & non-overlapping phrase search lookup state
  const [selection, setSelection] = useState<ActiveSelection | null>(null);
  const [editingHighlight, setEditingHighlight] = useState<{
    entry: HighlightEntry;
    rect: RectBox;
  } | null>(null);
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

  // Dual-slot GPU-composited page buffers (no React remounts, zero state-lag flicker)
  const stageRef = useRef<HTMLDivElement>(null);
  const slotRefs = useRef<[HTMLDivElement | null, HTMLDivElement | null]>([null, null]);
  const canvasRefs = useRef<[HTMLCanvasElement | null, HTMLCanvasElement | null]>([null, null]);
  const textLayerRefs = useRef<[HTMLDivElement | null, HTMLDivElement | null]>([null, null]);
  const activeSlotRef = useRef<0 | 1>(0);
  const activeAnimsRef = useRef<Animation[]>([]);
  const activeTextLayerRef = useRef<TextLayer | null>(null);
  const renderTaskRef = useRef<RenderTask | null>(null);
  const thumbCacheRef = useRef<Map<number, string>>(new Map());
  const touchStartRef = useRef<{ x: number; y: number } | null>(null);
  const liveDragXRef = useRef(0);
  const pendingSwipeStartXRef = useRef(0);
  const pendingTurnDirRef = useRef<'none' | 'next' | 'prev'>('none');
  const [dragOffsetX, setDragOffsetX] = useState(0);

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
  const isRichDoc = book.fileType === 'md' || book.fileType === 'docx';
  const isTextMode = isRichDoc || settings.viewMode === 'text';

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
    setEditingHighlight(null);
    setLookupState(null);
  }, [book.id]);

  // Persist highlights per book
  const addHighlight = useCallback(
    (
      text: string,
      color: HighlightColor,
      style: HighlightStyle = 'fill',
      note?: string,
      rects?: HighlightRect[]
    ) => {
      const cleaned = text.replace(/\s+/g, ' ').trim();
      if (!cleaned) return;
      const entry: HighlightEntry = {
        id: `hl-${Date.now()}-${Math.random().toString(36).slice(2, 6)}`,
        page: pageNumber,
        text: cleaned.slice(0, 420),
        color,
        style,
        note: note?.trim() || undefined,
        rects: rects && rects.length > 0 ? rects : undefined,
        createdAt: Date.now(),
      };
      setHighlights((prev) => {
        const next = [entry, ...prev].slice(0, 300);
        saveHighlights(book.id, next);
        return next;
      });
      setSelection(null);
      window.getSelection()?.removeAllRanges();
    },
    [book.id, pageNumber]
  );

  const updateHighlight = useCallback(
    (id: string, patch: Partial<Pick<HighlightEntry, 'color' | 'style' | 'note'>>) => {
      setHighlights((prev) => {
        const next = prev.map((h) => (h.id === id ? { ...h, ...patch } : h));
        saveHighlights(book.id, next);
        return next;
      });
      setEditingHighlight((prev) =>
        prev && prev.entry.id === id ? { ...prev, entry: { ...prev.entry, ...patch } } : prev
      );
    },
    [book.id]
  );

  const removeHighlight = useCallback(
    (id: string) => {
      setHighlights((prev) => {
        const next = prev.filter((h) => h.id !== id);
        saveHighlights(book.id, next);
        return next;
      });
      setEditingHighlight((prev) => (prev?.entry.id === id ? null : prev));
    },
    [book.id]
  );

  const swipePreviewRef = useRef<{ targetPage: number; slotIdx: 0 | 1 } | null>(null);

  // Cancel any in-flight compositor animations cleanly
  const cancelActiveAnims = useCallback(() => {
    for (const anim of activeAnimsRef.current) {
      try {
        anim.cancel();
      } catch {
        // Ignore already-finished animation errors
      }
    }
    activeAnimsRef.current = [];
  }, []);

  // Reset slot positions cleanly (opaque sheets, pure transform, zero opacity fade)
  const resetSlots = useCallback(
    (activeIdx: 0 | 1) => {
      cancelActiveAnims();
      swipePreviewRef.current = null;
      const hiddenIdx: 0 | 1 = activeIdx === 0 ? 1 : 0;
      const activeSlot = slotRefs.current[activeIdx];
      const hiddenSlot = slotRefs.current[hiddenIdx];
      if (activeSlot) {
        activeSlot.style.zIndex = '2';
        activeSlot.style.visibility = 'visible';
        activeSlot.style.transform = 'translate3d(0px, 0, 0)';
        activeSlot.style.pointerEvents = 'auto';
      }
      if (hiddenSlot) {
        hiddenSlot.style.zIndex = '1';
        hiddenSlot.style.visibility = 'hidden';
        hiddenSlot.style.transform = 'translate3d(100%, 0, 0)';
        hiddenSlot.style.pointerEvents = 'none';
      }
    },
    [cancelActiveAnims]
  );

  // Continuous solid-sheet slide: both pages stay 100% opaque and move in exact lockstep
  // (zero double-text overlap, zero blink/dimming, zero snap-back)
  const runDualSlotSwap = useCallback(
    (outIdx: 0 | 1, inIdx: 0 | 1, direction: 'next' | 'prev', swipeStartX: number) => {
      const outSlot = slotRefs.current[outIdx];
      const inSlot = slotRefs.current[inIdx];
      const outText = textLayerRefs.current[outIdx];
      if (outText) outText.innerHTML = '';

      cancelActiveAnims();
      swipePreviewRef.current = null;

      const reducedMotion =
        typeof window !== 'undefined' &&
        window.matchMedia?.('(prefers-reduced-motion: reduce)').matches;

      const width = stageRef.current?.clientWidth || window.innerWidth || 800;
      if (!outSlot || !inSlot || reducedMotion || typeof inSlot.animate !== 'function') {
        resetSlots(inIdx);
        return;
      }

      const dirSign = direction === 'next' ? 1 : -1;
      const outFromX = swipeStartX;
      const outToX = -dirSign * width;
      const inFromX = dirSign * width + swipeStartX;
      const ease = 'cubic-bezier(0.22, 1, 0.36, 1)';
      const remainingRatio = Math.min(1, Math.max(0.32, Math.abs(inFromX) / Math.max(1, width)));
      const duration = Math.abs(swipeStartX) > 4 ? Math.round(remainingRatio * 240) : 250;

      outSlot.style.zIndex = '1';
      outSlot.style.visibility = 'visible';
      outSlot.style.pointerEvents = 'none';
      outSlot.style.transform = `translate3d(${outFromX}px, 0, 0)`;

      inSlot.style.zIndex = '2';
      inSlot.style.visibility = 'visible';
      inSlot.style.pointerEvents = 'auto';
      inSlot.style.transform = `translate3d(${inFromX}px, 0, 0)`;

      const outAnim = outSlot.animate(
        [
          { transform: `translate3d(${outFromX}px, 0, 0)` },
          { transform: `translate3d(${outToX}px, 0, 0)` },
        ],
        { duration, easing: ease, fill: 'forwards' }
      );

      const inAnim = inSlot.animate(
        [
          { transform: `translate3d(${inFromX}px, 0, 0)` },
          { transform: 'translate3d(0px, 0, 0)' },
        ],
        { duration, easing: ease, fill: 'forwards' }
      );

      activeAnimsRef.current = [outAnim, inAnim];

      inAnim.onfinish = () => {
        if (activeSlotRef.current === inIdx) {
          inSlot.style.transform = 'translate3d(0px, 0, 0)';
        }
      };
      outAnim.onfinish = () => {
        if (activeSlotRef.current !== outIdx) {
          outSlot.style.visibility = 'hidden';
          outSlot.style.transform = 'translate3d(100%, 0, 0)';
        }
      };
    },
    [cancelActiveAnims, resetSlots]
  );

  useEffect(() => {
    return () => {
      cancelActiveAnims();
      if (prefetchTimerRef.current) window.clearTimeout(prefetchTimerRef.current);
    };
  }, [cancelActiveAnims]);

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
    activeSlotRef.current = 0;
    pendingTurnDirRef.current = 'none';
    pendingSwipeStartXRef.current = 0;
    liveDragXRef.current = 0;
    resetSlots(0);
    setPageNumber(clampPage(book.currentPage, book.pageCount));
    setPageCount(book.pageCount);
    pendingReflowFractionRef.current = book.reflowOffset > 0 ? book.reflowOffset : null;

    (async () => {
      try {
        const bytes = await loadPdfBytes(book);
        if (!bytes) {
          throw new Error('Could not find this file.');
        }

        if (book.fileType === 'md' || book.fileType === 'docx') {
          const parsed = await parseDocumentBytes(book.fileType, bytes, book.fileName);
          if (!active) return;
          setReflowBlocks(parsed.blocks);
          setOutline(parsed.outline);
          setPageCount(parsed.estimatedPages);
          setPageNumber((prev) => clampPage(prev, parsed.estimatedPages));
          setIsLoadingDoc(false);
          return;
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
          setLoadError(err instanceof Error ? err.message : 'Unable to open this file.');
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

  // True dual-buffered render: paint the incoming page into the hidden slot while
  // the outgoing page stays completely untouched, then swap & glide on the GPU compositor
  useEffect(() => {
    if (isLoadingDoc || !pdfDoc || isTextMode || stageSize.width <= 0 || stageSize.height <= 0) return;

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
      while (cache.size > 9) {
        const oldestKey = cache.keys().next().value;
        if (!oldestKey) break;
        cache.delete(oldestKey);
      }
    };

    const attachTextLayer = async (
      slotIdx: 0 | 1,
      cssW: number,
      cssH: number,
      scale: number
    ) => {
      const tlContainer = textLayerRefs.current[slotIdx];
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

    const blitAndReveal = (entry: {
      canvas: HTMLCanvasElement;
      cssW: number;
      cssH: number;
      scale: number;
    }): 0 | 1 => {
      const dir = pendingTurnDirRef.current;
      const swipeStartX = pendingSwipeStartXRef.current;
      pendingTurnDirRef.current = 'none';
      pendingSwipeStartXRef.current = 0;

      const currentIdx = activeSlotRef.current;
      const shouldAnimate = dir !== 'none' && Boolean(canvasRefs.current[currentIdx]?.width);
      const targetIdx: 0 | 1 = shouldAnimate ? (currentIdx === 0 ? 1 : 0) : currentIdx;
      const targetCanvas = canvasRefs.current[targetIdx];
      const alreadyBlitted =
        shouldAnimate &&
        swipePreviewRef.current?.targetPage === pageNumber &&
        swipePreviewRef.current?.slotIdx === targetIdx &&
        Boolean(targetCanvas?.width);

      if (targetCanvas && !alreadyBlitted) {
        targetCanvas.width = entry.canvas.width;
        targetCanvas.height = entry.canvas.height;
        targetCanvas.style.width = `${entry.cssW}px`;
        targetCanvas.style.height = `${entry.cssH}px`;
        const ctx = targetCanvas.getContext('2d');
        if (ctx) {
          ctx.clearRect(0, 0, targetCanvas.width, targetCanvas.height);
          ctx.drawImage(entry.canvas, 0, 0);
        }
      }

      activeSlotRef.current = targetIdx;
      if (shouldAnimate) {
        runDualSlotSwap(currentIdx, targetIdx, dir, swipeStartX);
      } else {
        resetSlots(targetIdx);
      }
      return targetIdx;
    };

    const scheduleAdjacentPrefetch = () => {
      if (prefetchTimerRef.current) window.clearTimeout(prefetchTimerRef.current);
      prefetchTimerRef.current = window.setTimeout(async () => {
        if (cancelled) return;
        const neighbors = [pageNumber + 1, pageNumber + 2, pageNumber - 1].filter(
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
      }, 60);
    };

    const cached = pageCacheRef.current.get(activeKey);
    if (cached) {
      // Instant zero-flash blit from prefetched offscreen canvas
      const slotIdx = blitAndReveal(cached);
      void attachTextLayer(slotIdx, cached.cssW, cached.cssH, cached.scale);
      scheduleAdjacentPrefetch();
      return () => {
        cancelled = true;
        if (prefetchTimerRef.current) window.clearTimeout(prefetchTimerRef.current);
        activeTextLayerRef.current?.cancel();
      };
    }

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
        const slotIdx = blitAndReveal(entry);
        void attachTextLayer(slotIdx, entry.cssW, entry.cssH, entry.scale);
        scheduleAdjacentPrefetch();
      } catch (err) {
        const isCancel =
          err instanceof Error &&
          (err.name === 'RenderingCancelledException' || err.message.includes('Rendering cancelled'));
        if (!isCancel && !cancelled) {
          pendingTurnDirRef.current = 'none';
          pendingSwipeStartXRef.current = 0;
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
    runDualSlotSwap,
    resetSlots,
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
        const tl =
          !isTextMode ? textLayerRefs.current[activeSlotRef.current] : null;
        const normalizedRects = tl ? captureNormalizedRects(range, tl) : undefined;
        const nodeText = range.commonAncestorContainer.textContent ?? '';
        setEditingHighlight(null);
        setSelection({
          text: text.slice(0, 420),
          context: nodeText.replace(/\s+/g, ' ').trim().slice(0, 280),
          rect: {
            left: rect.left,
            top: rect.top,
            right: rect.right,
            bottom: rect.bottom,
          },
          normalizedRects,
        });
      }, 120);
    };

    document.addEventListener('selectionchange', onSelectionChange);
    return () => {
      if (debounceTimer) window.clearTimeout(debounceTimer);
      document.removeEventListener('selectionchange', onSelectionChange);
    };
  }, [panel, lookupState, isTextMode]);

  const handleSearchSelection = useCallback(async () => {
    if (!selection) return;
    const query = selection.text.slice(0, 180);
    const context = selection.context;
    const anchor = selection.rect;
    setSelection(null);
    if (import.meta.env.VITE_OFFLINE_ONLY === 'true') {
      window.open(
        `https://www.google.com/search?q=${encodeURIComponent(query)}`,
        '_blank',
        'noopener,noreferrer'
      );
      return;
    }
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

  const goNext = useCallback(
    (swipeStartX = 0) => {
      clearSelectionOverlays();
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
          pendingTurnDirRef.current = 'next';
          pendingSwipeStartXRef.current = swipeStartX;
          return prev + 1;
        });
      }
    },
    [isTextMode, reflowTotalPages, pageCount, clearSelectionOverlays]
  );

  const goPrev = useCallback(
    (swipeStartX = 0) => {
      clearSelectionOverlays();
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
          pendingTurnDirRef.current = 'prev';
          pendingSwipeStartXRef.current = swipeStartX;
          return prev - 1;
        });
      }
    },
    [isTextMode, reflowTotalPages, pageCount, clearSelectionOverlays]
  );

  const jumpToPdfPage = useCallback(
    (target: number) => {
      clearSelectionOverlays();
      const clamped = clampPage(target, pageCount);
      if (clamped !== pageNumber && !isTextMode) {
        pendingTurnDirRef.current = clamped > pageNumber ? 'next' : 'prev';
        pendingSwipeStartXRef.current = 0;
      }
      setPageNumber(clamped);
      if (isTextMode && reflowTotalPages > 1) {
        const idx = Math.round(((clamped - 1) / Math.max(1, pageCount - 1)) * (reflowTotalPages - 1));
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
    if (target.closest('button, input, a, aside, [role="dialog"], [role="toolbar"], .reads-highlight-rect')) return;

    const rect = e.currentTarget.getBoundingClientRect();
    const zone = resolveTapZone(e.clientX, rect.left, rect.width);
    if (zone === 'prev') {
      goPrev();
    } else if (zone === 'next') {
      goNext();
    } else {
      setEditingHighlight(null);
      setChromeVisible((v) => !v);
    }
  };

  const handleTouchStart = (e: TouchEvent<HTMLDivElement>) => {
    if (e.touches.length !== 1) return;
    const sel = window.getSelection();
    if (sel && sel.rangeCount > 0 && !sel.isCollapsed && sel.toString().trim().length > 0) {
      touchStartRef.current = null;
      return;
    }
    touchStartRef.current = { x: e.touches[0].clientX, y: e.touches[0].clientY };
    liveDragXRef.current = 0;
  };

  const handleTouchMove = (e: TouchEvent<HTMLDivElement>) => {
    if (!touchStartRef.current || e.touches.length !== 1) return;
    const sel = window.getSelection();
    if (sel && sel.rangeCount > 0 && !sel.isCollapsed && sel.toString().trim().length > 0) {
      touchStartRef.current = null;
      return;
    }
    const dx = e.touches[0].clientX - touchStartRef.current.x;
    const dy = e.touches[0].clientY - touchStartRef.current.y;
    if (Math.abs(dx) > Math.abs(dy) && Math.abs(dx) > 6) {
      if (isTextMode) {
        const clamped = Math.max(-180, Math.min(180, dx));
        liveDragXRef.current = clamped;
        setDragOffsetX(clamped);
        return;
      }

      // Live 1:1 physical sheet drag with adjacent cached page attached right beside your finger
      const width = stageRef.current?.clientWidth || window.innerWidth || 800;
      const canMoveNext = pageNumber < pageCount;
      const canMovePrev = pageNumber > 1;
      const dampedDx =
        (dx < 0 && !canMoveNext) || (dx > 0 && !canMovePrev)
          ? dx * 0.22
          : Math.max(-width, Math.min(width, dx));
      liveDragXRef.current = dampedDx;

      const activeIdx = activeSlotRef.current;
      const backIdx: 0 | 1 = activeIdx === 0 ? 1 : 0;
      const activeSlot = slotRefs.current[activeIdx];
      const backSlot = slotRefs.current[backIdx];

      if (activeSlot) {
        cancelActiveAnims();
        activeSlot.style.zIndex = '2';
        activeSlot.style.visibility = 'visible';
        activeSlot.style.transform = `translate3d(${dampedDx}px, 0, 0)`;
      }

      const targetPage = dampedDx < 0 ? pageNumber + 1 : pageNumber - 1;
      if (backSlot) {
        const cacheKey = `${targetPage}:${stageSize.width}x${stageSize.height}:${settings.fitMode}:${settings.zoom.toFixed(2)}`;
        const entry =
          targetPage >= 1 && targetPage <= pageCount
            ? pageCacheRef.current.get(cacheKey)
            : undefined;
        if (entry) {
          if (swipePreviewRef.current?.targetPage !== targetPage) {
            const backCanvas = canvasRefs.current[backIdx];
            if (backCanvas) {
              backCanvas.width = entry.canvas.width;
              backCanvas.height = entry.canvas.height;
              backCanvas.style.width = `${entry.cssW}px`;
              backCanvas.style.height = `${entry.cssH}px`;
              const ctx = backCanvas.getContext('2d');
              if (ctx) {
                ctx.clearRect(0, 0, backCanvas.width, backCanvas.height);
                ctx.drawImage(entry.canvas, 0, 0);
              }
            }
            swipePreviewRef.current = { targetPage, slotIdx: backIdx };
          }
          const offset = dampedDx < 0 ? width + dampedDx : -width + dampedDx;
          backSlot.style.zIndex = '1';
          backSlot.style.visibility = 'visible';
          backSlot.style.transform = `translate3d(${offset}px, 0, 0)`;
        } else {
          swipePreviewRef.current = null;
          backSlot.style.visibility = 'hidden';
        }
      }
    }
  };

  const handleTouchEnd = (e: TouchEvent<HTMLDivElement>) => {
    if (!touchStartRef.current) return;
    const end = e.changedTouches[0];
    const dx = end.clientX - touchStartRef.current.x;
    const dy = end.clientY - touchStartRef.current.y;
    const releasedX = liveDragXRef.current;
    touchStartRef.current = null;
    liveDragXRef.current = 0;

    const action = resolveSwipeAction(dx, dy, 38);
    if (isTextMode) {
      setDragOffsetX(0);
      if (action === 'next') goNext();
      else if (action === 'prev') goPrev();
      return;
    }

    if (action === 'next' && pageNumber < pageCount) {
      // Continue directly from finger position (100% seamless lockstep)
      goNext(releasedX);
    } else if (action === 'prev' && pageNumber > 1) {
      goPrev(releasedX);
    } else if (Math.abs(releasedX) > 1 || swipePreviewRef.current !== null) {
      // Cancelled swipe gently glides both sheets back to rest
      const width = stageRef.current?.clientWidth || window.innerWidth || 800;
      const activeSlot = slotRefs.current[activeSlotRef.current];
      const backIdx: 0 | 1 = activeSlotRef.current === 0 ? 1 : 0;
      const backSlot = slotRefs.current[backIdx];
      const preview = swipePreviewRef.current;
      swipePreviewRef.current = null;

      if (Math.abs(releasedX) <= 1) {
        resetSlots(activeSlotRef.current);
      } else if (activeSlot && typeof activeSlot.animate === 'function') {
        cancelActiveAnims();
        const anims: Animation[] = [];
        const springBack = activeSlot.animate(
          [
            { transform: `translate3d(${releasedX}px, 0, 0)` },
            { transform: 'translate3d(0px, 0, 0)' },
          ],
          { duration: 200, easing: 'cubic-bezier(0.22, 1, 0.36, 1)', fill: 'forwards' }
        );
        anims.push(springBack);
        springBack.onfinish = () => {
          activeSlot.style.transform = 'translate3d(0px, 0, 0)';
          springBack.cancel();
        };
        if (backSlot && preview) {
          const fromOffset = releasedX < 0 ? width + releasedX : -width + releasedX;
          const toOffset = releasedX < 0 ? width : -width;
          const backAnim = backSlot.animate(
            [
              { transform: `translate3d(${fromOffset}px, 0, 0)` },
              { transform: `translate3d(${toOffset}px, 0, 0)` },
            ],
            { duration: 200, easing: 'cubic-bezier(0.22, 1, 0.36, 1)', fill: 'forwards' }
          );
          anims.push(backAnim);
          backAnim.onfinish = () => {
            backSlot.style.visibility = 'hidden';
            backSlot.style.transform = 'translate3d(100%, 0, 0)';
            backAnim.cancel();
          };
        }
        activeAnimsRef.current = anims;
      } else {
        resetSlots(activeSlotRef.current);
      }
    }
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
        className={`reads-reader-stage flex-1 relative w-full h-full flex items-center justify-center pt-12 pb-12 ${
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
          /* Solid side-by-side opaque PDF sheets (zero overlap, zero opacity flash, zero dimming) */
          <div className="relative w-full h-full overflow-hidden">
            {([0, 1] as const).map((slotIdx) => {
              const isActiveSlot = activeSlotRef.current === slotIdx;
              const pageHighlights = isActiveSlot
                ? highlights.filter((h) => h.page === pageNumber && h.rects && h.rects.length > 0)
                : [];
              return (
                <div
                  key={slotIdx}
                  ref={(el) => {
                    slotRefs.current[slotIdx] = el;
                  }}
                  data-page-slot={slotIdx}
                  className="absolute inset-0 flex items-center justify-center bg-[var(--bg-canvas)]"
                  style={{
                    zIndex: slotIdx === 0 ? 2 : 1,
                    visibility: slotIdx === 0 ? 'visible' : 'hidden',
                    transform: slotIdx === 0 ? 'translate3d(0px, 0, 0)' : 'translate3d(100%, 0, 0)',
                    pointerEvents: slotIdx === 0 ? 'auto' : 'none',
                    willChange: 'transform',
                  }}
                >
                  <div className="relative" style={{ contain: 'layout paint' }}>
                    <canvas
                      ref={(el) => {
                        canvasRefs.current[slotIdx] = el;
                      }}
                      data-testid={slotIdx === 0 ? 'pdf-page-canvas' : 'pdf-page-canvas-alt'}
                      className="block max-w-none"
                      style={{
                        filter: getPdfCanvasFilter(settings.theme, settings.pdfInkMode),
                        transform: 'translateZ(0)',
                      }}
                    />
                    {/* Persistent pixel-accurate saved highlight overlays */}
                    <div className="reads-highlight-layer" aria-hidden="true">
                      {pageHighlights.map((hl) => {
                        const swatch = getHighlightSwatch(hl.color);
                        const isUnderline = hl.style === 'underline';
                        return hl.rects!.map((r, rIdx) => (
                          <div
                            key={`${hl.id}-${rIdx}`}
                            className={`reads-highlight-rect ${
                              isUnderline ? 'reads-highlight-rect--underline' : ''
                            }`}
                            style={{
                              left: `${r.x * 100}%`,
                              top: `${r.y * 100}%`,
                              width: `${r.w * 100}%`,
                              height: `${r.h * 100}%`,
                              backgroundColor: isUnderline ? 'transparent' : swatch.fill,
                              ['--hl-dot-color' as string]: swatch.dot,
                            }}
                            title={hl.note ? `Note: ${hl.note}` : 'Tap to edit highlight'}
                            onClick={(e) => {
                              e.stopPropagation();
                              const box = e.currentTarget.getBoundingClientRect();
                              setSelection(null);
                              setEditingHighlight({
                                entry: hl,
                                rect: {
                                  left: box.left,
                                  top: box.top,
                                  right: box.right,
                                  bottom: box.bottom,
                                },
                              });
                            }}
                          />
                        ));
                      })}
                    </div>
                    <div
                      ref={(el) => {
                        textLayerRefs.current[slotIdx] = el;
                      }}
                      className="reads-text-layer"
                    />
                  </div>
                </div>
              );
            })}
          </div>
        ) : (
          /* Reflowed Horizontal Multi-Column Book View with highlights & smooth compositor slide */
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
                className="overflow-hidden relative reads-selectable-text"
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
                    transform: `translate3d(${-reflowPageIdx * stride + dragOffsetX}px, 0, 0)`,
                    transition: dragOffsetX
                      ? 'none'
                      : 'transform 260ms cubic-bezier(0.22, 1, 0.36, 1)',
                    willChange: 'transform',
                    color: 'var(--ink-primary)',
                  }}
                >
                  {reflowBlocks.map((block, idx) => {
                    const key = `${block.sourcePage}-${idx}`;
                    if (block.kind === 'heading') {
                      const lvl = Math.min(6, Math.max(1, block.level ?? 2));
                      const scale =
                        lvl === 1 ? 1.42 : lvl === 2 ? 1.24 : lvl === 3 ? 1.12 : 1.02;
                      return (
                        <h2
                          key={key}
                          className="font-semibold tracking-tight break-after-avoid break-inside-avoid pt-1"
                          style={{
                            fontSize: `${Math.round(settings.fontSize * scale)}px`,
                            lineHeight: 1.32,
                            marginTop: idx === 0 ? 0 : '1.35em',
                            marginBottom: '0.55em',
                          }}
                        >
                          {renderInlineSpans(block.spans, block.text, highlights)}
                        </h2>
                      );
                    }
                    if (block.kind === 'quote') {
                      return (
                        <blockquote
                          key={key}
                          className="pl-3.5 border-l-2 border-[var(--accent)]/60 text-[var(--ink-secondary)] italic break-inside-avoid"
                          style={{ marginBottom: '0.9em' }}
                        >
                          {renderInlineSpans(block.spans, block.text, highlights)}
                        </blockquote>
                      );
                    }
                    if (block.kind === 'list-item') {
                      return (
                        <div
                          key={key}
                          className="flex items-start gap-2.5"
                          style={{ marginBottom: '0.45em', paddingLeft: '0.25em' }}
                        >
                          <span
                            aria-hidden="true"
                            className="shrink-0 text-[var(--ink-muted)] tabular-nums select-none"
                            style={{ minWidth: block.ordered ? '1.2em' : '0.6em' }}
                          >
                            {block.ordered ? `${block.listIndex ?? 1}.` : '•'}
                          </span>
                          <span className="flex-1 min-w-0">
                            {renderInlineSpans(block.spans, block.text, highlights)}
                          </span>
                        </div>
                      );
                    }
                    if (block.kind === 'code') {
                      return (
                        <pre
                          key={key}
                          className="p-3 rounded-xl bg-[var(--bg-surface)] border border-[var(--border-hairline)] font-mono text-[0.78em] leading-[1.5] whitespace-pre-wrap break-words break-inside-avoid text-[var(--ink-primary)]"
                          style={{ marginBottom: '0.95em' }}
                        >
                          <code>{block.text}</code>
                        </pre>
                      );
                    }
                    if (block.kind === 'hr') {
                      return (
                        <hr
                          key={key}
                          className="border-0 border-t border-[var(--border-hairline)] my-5"
                        />
                      );
                    }
                    if (block.kind === 'table' && block.rows && block.rows.length > 0) {
                      return (
                        <div
                          key={key}
                          className="overflow-x-auto break-inside-avoid"
                          style={{ marginBottom: '1em' }}
                        >
                          <table className="w-full border-collapse text-[0.84em]">
                            <tbody>
                              {block.rows.map((row, rIdx) => (
                                <tr
                                  key={rIdx}
                                  className="border-b border-[var(--border-hairline)]"
                                >
                                  {row.map((cell, cIdx) =>
                                    rIdx === 0 ? (
                                      <th
                                        key={cIdx}
                                        className="py-1.5 pr-3 text-left font-semibold text-[var(--ink-primary)]"
                                      >
                                        {cell}
                                      </th>
                                    ) : (
                                      <td
                                        key={cIdx}
                                        className="py-1.5 pr-3 text-left text-[var(--ink-secondary)]"
                                      >
                                        {cell}
                                      </td>
                                    )
                                  )}
                                </tr>
                              ))}
                            </tbody>
                          </table>
                        </div>
                      );
                    }
                    return (
                      <p
                        key={key}
                        style={{
                          marginBottom: '0.9em',
                          textWrap: 'pretty',
                        }}
                      >
                        {renderInlineSpans(block.spans, block.text, highlights)}
                      </p>
                    );
                  })}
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
            onClick={() => goPrev()}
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
            onClick={() => goNext()}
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
          onHighlight={(color, style, note) =>
            addHighlight(selection.text, color, style, note, selection.normalizedRects)
          }
          onSearch={() => void handleSearchSelection()}
          onClose={() => setSelection(null)}
        />
      )}

      {/* Floating Highlight Editor when tapping a saved PDF highlight */}
      {editingHighlight && !selection && !lookupState && panel === 'none' && (
        <HighlightEditorPopover
          highlight={editingHighlight.entry}
          anchor={editingHighlight.rect}
          onUpdate={updateHighlight}
          onDelete={removeHighlight}
          onClose={() => setEditingHighlight(null)}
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
