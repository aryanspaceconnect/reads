export type ThemeTone = 'night' | 'charcoal' | 'paper' | 'sepia';

export type ViewMode = 'page' | 'text';

export type PdfInkMode = 'tone' | 'color' | 'original';

export type ReadingFont = 'serif' | 'sans';

export type LineSpacing = 'compact' | 'normal' | 'airy';

export type MarginSize = 'narrow' | 'medium' | 'wide';

export type FitMode = 'page' | 'width';

export interface BookmarkEntry {
  page: number;
  label?: string;
  createdAt: number;
}

export type HighlightColor = 'amber' | 'sage' | 'slate' | 'rose' | 'lavender';

export type HighlightStyle = 'fill' | 'underline';

/** Normalized 0..1 page-space rectangle so PDF highlights survive zoom/resize/rotation */
export interface HighlightRect {
  x: number;
  y: number;
  w: number;
  h: number;
}

export interface HighlightEntry {
  id: string;
  page: number;
  text: string;
  color: HighlightColor;
  style?: HighlightStyle;
  note?: string;
  rects?: HighlightRect[];
  createdAt: number;
}

export interface LookupSource {
  title?: string;
  url: string;
}

export interface LookupResult {
  query: string;
  summary: string;
  sources: LookupSource[];
}

export type UploadPhase = 'reading' | 'uploading' | 'saving' | 'opening';

export interface UploadProgress {
  fileName: string;
  phase: UploadPhase;
  loaded: number;
  total: number;
  percent: number;
}

export type BookFileType = 'pdf' | 'md' | 'docx';

export interface BookRecord {
  id: string;
  title: string;
  author?: string;
  fileName: string;
  fileType?: BookFileType;
  fileSize: number;
  pageCount: number;
  currentPage: number;
  /** Progress fraction 0..1 when in reflow mode or general reading */
  reflowOffset: number;
  addedAt: number;
  lastOpenedAt: number;
  bookmarks: BookmarkEntry[];
  isSample?: boolean;
  sampleKey?: string;
  isCloud?: boolean;
  isArchived?: boolean;
  /** Optional rendered cover thumbnail data URL */
  coverDataUrl?: string;
}

export interface ReaderSettings {
  theme: ThemeTone;
  viewMode: ViewMode;
  pdfInkMode: PdfInkMode;
  fitMode: FitMode;
  zoom: number;
  font: ReadingFont;
  fontSize: number;
  lineSpacing: LineSpacing;
  margin: MarginSize;
}

export interface OutlineItem {
  title: string;
  page: number;
  level: number;
}

export interface InlineSpan {
  text: string;
  bold?: boolean;
  italic?: boolean;
  code?: boolean;
  strike?: boolean;
  underline?: boolean;
  href?: string;
}

export interface ReflowBlock {
  kind: 'heading' | 'paragraph' | 'quote' | 'list-item' | 'code' | 'hr' | 'table';
  text: string;
  sourcePage: number;
  level?: number;
  ordered?: boolean;
  listIndex?: number;
  spans?: InlineSpan[];
  rows?: string[][];
}

export interface ThemeDefinition {
  id: ThemeTone;
  label: string;
  isDark: boolean;
  canvas: string;
  surface: string;
  ink: string;
  secondary: string;
  /** RGB tuples in 0..1 for exact SVG feComponentTransfer mapping */
  tableR: string;
  tableG: string;
  tableB: string;
  /** Fallback hue-preserving CSS filter for PDFs with photos/charts */
  colorFilter: string;
}
