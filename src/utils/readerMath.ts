import type {
  BookmarkEntry,
  LineSpacing,
  MarginSize,
  PdfInkMode,
  ReflowBlock,
  ThemeDefinition,
  ThemeTone,
} from '../types';

export function hexToUnitTuple(hex: string): [number, number, number] {
  const clean = hex.replace('#', '');
  const r = parseInt(clean.slice(0, 2), 16) / 255;
  const g = parseInt(clean.slice(2, 4), 16) / 255;
  const b = parseInt(clean.slice(4, 6), 16) / 255;
  return [r, g, b];
}

function buildTablePair(blackTargetHex: string, whiteTargetHex: string): {
  tableR: string;
  tableG: string;
  tableB: string;
} {
  const dark = hexToUnitTuple(blackTargetHex);
  const light = hexToUnitTuple(whiteTargetHex);
  const fmt = (v: number) => v.toFixed(4);
  return {
    tableR: `${fmt(dark[0])} ${fmt(light[0])}`,
    tableG: `${fmt(dark[1])} ${fmt(light[1])}`,
    tableB: `${fmt(dark[2])} ${fmt(light[2])}`,
  };
}

export const THEMES: Record<ThemeTone, ThemeDefinition> = {
  night: {
    id: 'night',
    label: 'Night',
    isDark: true,
    canvas: '#121210',
    surface: '#191916',
    ink: '#c8c4ba',
    secondary: '#8e8a80',
    ...buildTablePair('#c8c4ba', '#121210'),
    colorFilter: 'invert(0.92) hue-rotate(180deg) sepia(0.06) brightness(0.9) contrast(0.92)',
  },
  charcoal: {
    id: 'charcoal',
    label: 'Charcoal',
    isDark: true,
    canvas: '#1c1c1a',
    surface: '#232320',
    ink: '#d2cec5',
    secondary: '#9a968c',
    ...buildTablePair('#d2cec5', '#1c1c1a'),
    colorFilter: 'invert(0.89) hue-rotate(180deg) sepia(0.05) brightness(0.92) contrast(0.92)',
  },
  paper: {
    id: 'paper',
    label: 'Paper',
    isDark: false,
    canvas: '#f3f0e9',
    surface: '#eae6dd',
    ink: '#24221f',
    secondary: '#5e5a52',
    ...buildTablePair('#24221f', '#f3f0e9'),
    colorFilter: 'sepia(0.08) brightness(0.97) contrast(0.96)',
  },
  sepia: {
    id: 'sepia',
    label: 'Sepia',
    isDark: false,
    canvas: '#e7dec9',
    surface: '#ddd3bc',
    ink: '#342e24',
    secondary: '#645b4d',
    ...buildTablePair('#342e24', '#e7dec9'),
    colorFilter: 'sepia(0.24) brightness(0.93) contrast(0.93)',
  },
};

export const THEME_ORDER: ThemeTone[] = ['night', 'charcoal', 'paper', 'sepia'];

export function getThemeDefinition(tone: ThemeTone): ThemeDefinition {
  return THEMES[tone];
}

export function isDarkTheme(tone: ThemeTone): boolean {
  return THEMES[tone].isDark;
}

/**
 * Toggles quickly between comfortable dark and comfortable light while preserving
 * the user's preferred shade if already in that polarity.
 */
export function toggleThemePolarity(current: ThemeTone, lastDark: ThemeTone = 'night', lastLight: ThemeTone = 'paper'): ThemeTone {
  return isDarkTheme(current) ? lastLight : lastDark;
}

export function getPdfCanvasFilter(tone: ThemeTone, inkMode: PdfInkMode): string {
  if (inkMode === 'original') {
    return 'none';
  }
  if (inkMode === 'color') {
    return THEMES[tone].colorFilter;
  }
  return `url(#reads-tone-${tone})`;
}

export function clampPage(page: number, totalPages: number): number {
  const safeTotal = Math.max(1, Math.floor(totalPages));
  if (!Number.isFinite(page)) return 1;
  return Math.min(safeTotal, Math.max(1, Math.floor(page)));
}

export function computeProgressPercent(currentPage: number, totalPages: number): number {
  if (totalPages <= 0) return 0;
  if (totalPages === 1) return 100;
  const clamped = clampPage(currentPage, totalPages);
  return Math.round(((clamped - 1) / (totalPages - 1)) * 100);
}

export type TapZone = 'prev' | 'center' | 'next';

/**
 * Resolves a tap/click horizontal coordinate into a book navigation zone.
 * Outer edges flip pages; generous center band toggles reading chrome.
 */
export function resolveTapZone(clientX: number, containerLeft: number, containerWidth: number): TapZone {
  if (containerWidth <= 0) return 'center';
  const ratio = (clientX - containerLeft) / containerWidth;
  if (ratio <= 0.24) return 'prev';
  if (ratio >= 0.76) return 'next';
  return 'center';
}

export type SwipeAction = 'prev' | 'next' | 'none';

/**
 * Determines whether a touch drag qualifies as an intentional horizontal page turn.
 */
export function resolveSwipeAction(deltaX: number, deltaY: number, minDistance = 42): SwipeAction {
  const absX = Math.abs(deltaX);
  const absY = Math.abs(deltaY);
  if (absX < minDistance) return 'none';
  if (absX <= absY * 1.25) return 'none';
  return deltaX < 0 ? 'next' : 'prev';
}

export function toggleBookmarkList(bookmarks: BookmarkEntry[], page: number, now = Date.now()): BookmarkEntry[] {
  const existing = bookmarks.some((b) => b.page === page);
  if (existing) {
    return bookmarks.filter((b) => b.page !== page);
  }
  return [...bookmarks, { page, createdAt: now }].sort((a, b) => a.page - b.page);
}

export function formatFileSize(bytes: number): string {
  if (!Number.isFinite(bytes) || bytes <= 0) return '0 KB';
  if (bytes < 1024 * 1024) {
    return `${Math.max(1, Math.round(bytes / 1024))} KB`;
  }
  return `${(bytes / (1024 * 1024)).toFixed(1)} MB`;
}

export function computeUploadPercent(loaded: number, total: number): number {
  if (!Number.isFinite(total) || total <= 0) return 0;
  if (!Number.isFinite(loaded) || loaded <= 0) return 0;
  return Math.min(100, Math.max(0, Math.round((loaded / total) * 100)));
}

export function deriveBookTitle(fileName: string, pdfTitle?: string | null): string {
  const trimmedMeta = pdfTitle?.trim();
  if (trimmedMeta && trimmedMeta.length >= 2 && !/^(untitled|document|microsoft word)/i.test(trimmedMeta)) {
    return trimmedMeta;
  }
  return fileName
    .replace(/\.pdf$/i, '')
    .replace(/[_-]+/g, ' ')
    .replace(/\s+/g, ' ')
    .trim() || 'Untitled';
}

export interface RawPdfTextItem {
  str: string;
  x: number;
  y: number;
  height: number;
  hasEOL?: boolean;
}

/**
 * Reconstructs clean readable paragraphs and headings from a single PDF page's
 * raw positioned text items so Text (Reflow) mode reads like a typeset book.
 */
export function extractPageReflowBlocks(items: RawPdfTextItem[], sourcePage: number): ReflowBlock[] {
  const nonEmpty = items
    .map((item) => ({
      str: item.str.replace(/\u00a0/g, ' '),
      x: item.x,
      y: item.y,
      height: item.height > 0 ? item.height : 12,
      hasEOL: Boolean(item.hasEOL),
    }))
    .filter((item) => item.str.trim().length > 0);

  if (nonEmpty.length === 0) return [];

  // Estimate body text height as median item height
  const heights = nonEmpty.map((i) => i.height).sort((a, b) => a - b);
  const medianHeight = heights[Math.floor(heights.length / 2)] || 12;

  // Group into visual lines by baseline proximity (PDF y grows upwards)
  const lines: Array<{ y: number; height: number; text: string }> = [];
  let currentLine: { y: number; height: number; parts: Array<{ x: number; str: string }> } | null = null;

  for (const item of nonEmpty) {
    const tolerance = Math.max(3, Math.min(item.height, currentLine?.height ?? item.height) * 0.45);
    if (!currentLine || Math.abs(item.y - currentLine.y) > tolerance) {
      if (currentLine) {
        lines.push({
          y: currentLine.y,
          height: currentLine.height,
          text: joinLineParts(currentLine.parts),
        });
      }
      currentLine = { y: item.y, height: item.height, parts: [{ x: item.x, str: item.str }] };
    } else {
      currentLine.parts.push({ x: item.x, str: item.str });
      currentLine.height = Math.max(currentLine.height, item.height);
    }

    if (item.hasEOL && currentLine) {
      lines.push({
        y: currentLine.y,
        height: currentLine.height,
        text: joinLineParts(currentLine.parts),
      });
      currentLine = null;
    }
  }

  if (currentLine) {
    lines.push({
      y: currentLine.y,
      height: currentLine.height,
      text: joinLineParts(currentLine.parts),
    });
  }

  // Merge consecutive lines into headings or flowing paragraphs
  const blocks: ReflowBlock[] = [];
  let paragraphBuf: string[] = [];

  const flushParagraph = () => {
    if (paragraphBuf.length === 0) return;
    const joined = mergeHyphenatedLines(paragraphBuf).trim();
    if (joined) {
      blocks.push({ kind: 'paragraph', text: joined, sourcePage });
    }
    paragraphBuf = [];
  };

  for (let i = 0; i < lines.length; i++) {
    const line = lines[i];
    const text = line.text.trim();
    if (!text) continue;

    // Skip isolated bare page numbers at top/bottom edge
    if ((i === 0 || i === lines.length - 1) && /^\d{1,4}$/.test(text)) {
      continue;
    }

    const isHeading = line.height >= medianHeight * 1.24 && text.length <= 110;
    const prev = i > 0 ? lines[i - 1] : null;
    const verticalGap = prev ? Math.abs(prev.y - line.y) : 0;
    const isParagraphBreak = prev !== null && verticalGap > medianHeight * 1.72;

    if (isHeading) {
      flushParagraph();
      blocks.push({ kind: 'heading', text, sourcePage });
      continue;
    }

    if (isParagraphBreak) {
      flushParagraph();
    }

    paragraphBuf.push(text);
  }

  flushParagraph();
  return blocks;
}

function joinLineParts(parts: Array<{ x: number; str: string }>): string {
  const sorted = [...parts].sort((a, b) => a.x - b.x);
  let out = '';
  for (const part of sorted) {
    if (!out) {
      out = part.str;
    } else if (out.endsWith(' ') || part.str.startsWith(' ')) {
      out += part.str;
    } else {
      out += ` ${part.str}`;
    }
  }
  return out.replace(/\s+/g, ' ').trim();
}

function mergeHyphenatedLines(lines: string[]): string {
  let result = '';
  for (const raw of lines) {
    const line = raw.trim();
    if (!line) continue;
    if (!result) {
      result = line;
    } else if (/[a-zA-Z]-$/.test(result) && /^[a-z]/.test(line)) {
      result = result.slice(0, -1) + line;
    } else {
      result = `${result} ${line}`;
    }
  }
  return result;
}

export function getLineHeightValue(spacing: LineSpacing): number {
  switch (spacing) {
    case 'compact':
      return 1.5;
    case 'airy':
      return 1.92;
    case 'normal':
    default:
      return 1.7;
  }
}

export function getMarginPx(margin: MarginSize, isMobile: boolean): number {
  if (isMobile) {
    return margin === 'narrow' ? 18 : margin === 'wide' ? 32 : 24;
  }
  return margin === 'narrow' ? 40 : margin === 'wide' ? 88 : 64;
}

export function getRelativeContrast(hexA: string, hexB: string): number {
  const lum = (hex: string) => {
    const [r, g, b] = hexToUnitTuple(hex).map((c) =>
      c <= 0.03928 ? c / 12.92 : Math.pow((c + 0.055) / 1.055, 2.4)
    );
    return 0.2126 * r + 0.7152 * g + 0.0722 * b;
  };
  const l1 = lum(hexA);
  const l2 = lum(hexB);
  const brightest = Math.max(l1, l2);
  const darkest = Math.min(l1, l2);
  return (brightest + 0.05) / (darkest + 0.05);
}

export interface RectBox {
  left: number;
  top: number;
  right: number;
  bottom: number;
}

export interface PopoverPlacement {
  left: number;
  top: number;
  side: 'above' | 'below';
}

/**
 * Computes fixed-viewport coordinates for a floating toolbar or lookup card so
 * it stays inside viewport margins and NEVER overlaps the highlighted phrase rect.
 */
export function computePopoverPosition(params: {
  anchor: RectBox;
  popoverWidth: number;
  popoverHeight: number;
  viewportWidth: number;
  viewportHeight: number;
  margin?: number;
  gap?: number;
  preferSide?: 'above' | 'below';
}): PopoverPlacement {
  const margin = params.margin ?? 12;
  const gap = params.gap ?? 12;
  const topSafe = 56; // Clear reader header bar
  const bottomSafe = 56; // Clear reader footer bar

  const centerX = (params.anchor.left + params.anchor.right) / 2;
  const maxLeft = Math.max(margin, params.viewportWidth - params.popoverWidth - margin);
  const left = Math.round(Math.min(maxLeft, Math.max(margin, centerX - params.popoverWidth / 2)));

  const spaceAbove = params.anchor.top - topSafe - gap;
  const spaceBelow = params.viewportHeight - bottomSafe - params.anchor.bottom - gap;
  const preferAbove = (params.preferSide ?? 'above') === 'above';

  let side: 'above' | 'below';
  if (preferAbove) {
    if (spaceAbove >= params.popoverHeight || spaceAbove >= spaceBelow) {
      side = 'above';
    } else {
      side = 'below';
    }
  } else {
    if (spaceBelow >= params.popoverHeight || spaceBelow >= spaceAbove) {
      side = 'below';
    } else {
      side = 'above';
    }
  }

  let top: number;
  if (side === 'above') {
    const rawTop = params.anchor.top - gap - params.popoverHeight;
    // Clamp strictly above anchor.top when possible so we never cover the selection
    top = Math.round(Math.max(margin, Math.min(rawTop, params.anchor.top - gap - Math.min(params.popoverHeight, Math.max(24, params.anchor.top - margin - gap)))));
  } else {
    const rawTop = params.anchor.bottom + gap;
    const maxTop = Math.max(rawTop, params.viewportHeight - params.popoverHeight - margin);
    top = Math.round(Math.min(maxTop, Math.max(params.anchor.bottom + gap, rawTop)));
  }

  return { left, top, side };
}
