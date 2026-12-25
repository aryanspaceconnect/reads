import { useState, type FormEvent } from 'react';
import {
  Check,
  Copy,
  ExternalLink,
  Highlighter,
  Search,
  StickyNote,
  Trash2,
  Underline,
  X,
} from 'lucide-react';
import type { HighlightColor, HighlightEntry, HighlightStyle, LookupResult } from '../types';
import { computePopoverPosition, type RectBox } from '../utils/readerMath';
import { Squircle } from './Squircle';

export const HIGHLIGHT_SWATCHES: Array<{
  id: HighlightColor;
  label: string;
  dot: string;
  fill: string;
}> = [
  { id: 'amber', label: 'Amber', dot: 'var(--hl-amber-dot)', fill: 'var(--hl-amber)' },
  { id: 'sage', label: 'Sage', dot: 'var(--hl-sage-dot)', fill: 'var(--hl-sage)' },
  { id: 'slate', label: 'Slate', dot: 'var(--hl-slate-dot)', fill: 'var(--hl-slate)' },
  { id: 'rose', label: 'Rose', dot: 'var(--hl-rose-dot)', fill: 'var(--hl-rose)' },
  { id: 'lavender', label: 'Lavender', dot: 'var(--hl-lavender-dot)', fill: 'var(--hl-lavender)' },
];

export function getHighlightSwatch(color: HighlightColor) {
  return HIGHLIGHT_SWATCHES.find((s) => s.id === color) ?? HIGHLIGHT_SWATCHES[0];
}

interface SelectionToolbarProps {
  text: string;
  anchor: RectBox;
  onHighlight: (color: HighlightColor, style: HighlightStyle, note?: string) => void;
  onSearch: () => void;
  onClose: () => void;
}

export function SelectionToolbar({
  text,
  anchor,
  onHighlight,
  onSearch,
}: SelectionToolbarProps) {
  const [copied, setCopied] = useState(false);
  const [styleMode, setStyleMode] = useState<HighlightStyle>('fill');
  const [noteOpen, setNoteOpen] = useState(false);
  const [noteText, setNoteText] = useState('');
  const [selectedColor, setSelectedColor] = useState<HighlightColor>('amber');

  const vw = typeof window !== 'undefined' ? window.innerWidth : 1024;
  const vh = typeof window !== 'undefined' ? window.innerHeight : 768;
  const isTouch =
    typeof window !== 'undefined' &&
    (window.matchMedia?.('(pointer: coarse)').matches || vw < 960);
  const width = Math.min(340, vw - 24);
  const height = noteOpen ? 132 : 48;
  const pos = computePopoverPosition({
    anchor,
    popoverWidth: width,
    popoverHeight: height,
    viewportWidth: vw,
    viewportHeight: vh,
    gap: 12,
    preferSide: 'above',
  });

  // On touch/Android WebView, Android draws its own Copy/Select all/Share bar directly
  // above the selection and drag handles directly below it. Dock our toolbar cleanly
  // at the opposite screen edge so nothing ever overlaps.
  const selectionNearBottom = anchor.bottom > vh * 0.72;
  const toolbarStyle = isTouch
    ? {
        left: '0px',
        right: '0px',
        marginInline: 'auto',
        width: `${width}px`,
        ...(selectionNearBottom
          ? { top: 'max(16px, env(safe-area-inset-top))' }
          : { bottom: 'max(20px, env(safe-area-inset-bottom))' }),
      }
    : {
        left: `${pos.left}px`,
        top: `${pos.top}px`,
        width: `${width}px`,
      };

  const handleCopy = async () => {
    try {
      await navigator.clipboard.writeText(text);
      setCopied(true);
      window.setTimeout(() => setCopied(false), 1200);
    } catch {
      // Ignore clipboard failures in restricted environments
    }
  };

  const handleNoteSubmit = (e: FormEvent) => {
    e.preventDefault();
    onHighlight(selectedColor, styleMode, noteText.trim() || undefined);
  };

  return (
    <div
      role="toolbar"
      aria-label="Selection actions"
      onMouseDown={(e) => {
        if (!noteOpen) e.preventDefault();
      }}
      onTouchStart={(e) => e.stopPropagation()}
      onClick={(e) => e.stopPropagation()}
      className="morph-popover fixed z-50"
      style={toolbarStyle}
    >
      <Squircle
        radius={15}
        smoothing={0.68}
        strokeColor="var(--border-strong)"
        strokeWidth={1}
        innerClassName="bg-[var(--bg-surface)] px-2 py-1.5 space-y-2"
      >
        <div className="h-[34px] flex items-center justify-between gap-0.5">
          <div className="flex items-center gap-0.5">
            {HIGHLIGHT_SWATCHES.map((s) => (
              <button
                key={s.id}
                type="button"
                aria-label={`${s.label} ${styleMode === 'underline' ? 'underline' : 'highlight'}`}
                title={`${s.label} ${styleMode === 'underline' ? 'underline' : 'highlight'}`}
                onClick={() => {
                  setSelectedColor(s.id);
                  if (!noteOpen) {
                    onHighlight(s.id, styleMode);
                  }
                }}
                className={`w-7 h-7 flex items-center justify-center rounded-lg hover:bg-[var(--bg-elevated)] active:scale-[0.9] transition-all ${
                  noteOpen && selectedColor === s.id ? 'bg-[var(--bg-elevated)] ring-1 ring-[var(--border-strong)]' : ''
                }`}
              >
                <span
                  className="w-3.5 h-3.5 rounded-full"
                  style={{
                    backgroundColor: styleMode === 'underline' ? 'transparent' : s.dot,
                    borderBottom: styleMode === 'underline' ? `2.5px solid ${s.dot}` : undefined,
                    borderRadius: styleMode === 'underline' ? '0px' : '9999px',
                    height: styleMode === 'underline' ? '10px' : '14px',
                  }}
                />
              </button>
            ))}
          </div>

          <span className="h-4 w-px bg-[var(--border-hairline)] shrink-0 mx-0.5" aria-hidden="true" />

          <button
            type="button"
            onClick={() => setStyleMode((m) => (m === 'fill' ? 'underline' : 'fill'))}
            aria-label={styleMode === 'fill' ? 'Switch to underline style' : 'Switch to highlight style'}
            title={styleMode === 'fill' ? 'Underline mode' : 'Highlight mode'}
            className={`w-7 h-7 flex items-center justify-center rounded-lg transition-all active:scale-[0.92] ${
              styleMode === 'underline'
                ? 'bg-[var(--bg-elevated)] text-[var(--accent)]'
                : 'text-[var(--ink-secondary)] hover:text-[var(--ink-primary)] hover:bg-[var(--bg-elevated)]'
            }`}
          >
            {styleMode === 'underline' ? (
              <Underline className="w-3.5 h-3.5" />
            ) : (
              <Highlighter className="w-3.5 h-3.5" />
            )}
          </button>

          <button
            type="button"
            onClick={() => setNoteOpen((v) => !v)}
            aria-label="Add note"
            title="Add note"
            className={`w-7 h-7 flex items-center justify-center rounded-lg transition-all active:scale-[0.92] ${
              noteOpen
                ? 'bg-[var(--bg-elevated)] text-[var(--accent)]'
                : 'text-[var(--ink-secondary)] hover:text-[var(--ink-primary)] hover:bg-[var(--bg-elevated)]'
            }`}
          >
            <StickyNote className="w-3.5 h-3.5" />
          </button>

          <button
            type="button"
            onClick={onSearch}
            aria-label="Search phrase"
            title="Search"
            className="w-7 h-7 flex items-center justify-center rounded-lg text-[var(--ink-secondary)] hover:text-[var(--ink-primary)] hover:bg-[var(--bg-elevated)] active:scale-[0.92] transition-all"
          >
            <Search className="w-3.5 h-3.5" />
          </button>

          <button
            type="button"
            onClick={() => void handleCopy()}
            aria-label="Copy selection"
            title="Copy"
            className="w-7 h-7 flex items-center justify-center rounded-lg text-[var(--ink-secondary)] hover:text-[var(--ink-primary)] hover:bg-[var(--bg-elevated)] active:scale-[0.92] transition-all"
          >
            {copied ? <Check className="w-3.5 h-3.5 text-[var(--accent)]" /> : <Copy className="w-3.5 h-3.5" />}
          </button>
        </div>

        {noteOpen && (
          <form onSubmit={handleNoteSubmit} className="pt-1 border-t border-[var(--border-hairline)] space-y-2">
            <input
              type="text"
              autoFocus
              value={noteText}
              onChange={(e) => setNoteText(e.target.value)}
              placeholder="Add a note for this highlight…"
              maxLength={400}
              className="w-full h-8 px-2.5 text-xs rounded-lg border border-[var(--border-strong)] bg-[var(--bg-canvas)] text-[var(--ink-primary)] placeholder:text-[var(--ink-muted)] focus:outline-none focus:border-[var(--accent)]"
            />
            <div className="flex justify-end gap-1.5">
              <button
                type="button"
                onClick={() => setNoteOpen(false)}
                className="h-7 px-2.5 rounded-lg text-[11px] text-[var(--ink-secondary)] hover:bg-[var(--bg-elevated)]"
              >
                Cancel
              </button>
              <button
                type="submit"
                className="h-7 px-3 rounded-lg text-[11px] font-medium bg-[var(--ink-primary)] text-[var(--ink-inverse)]"
              >
                Save highlight
              </button>
            </div>
          </form>
        )}
      </Squircle>
    </div>
  );
}

interface HighlightEditorPopoverProps {
  highlight: HighlightEntry;
  anchor: RectBox;
  onUpdate: (id: string, patch: Partial<Pick<HighlightEntry, 'color' | 'style' | 'note'>>) => void;
  onDelete: (id: string) => void;
  onClose: () => void;
}

export function HighlightEditorPopover({
  highlight,
  anchor,
  onUpdate,
  onDelete,
  onClose,
}: HighlightEditorPopoverProps) {
  const [note, setNote] = useState(highlight.note ?? '');
  const [copied, setCopied] = useState(false);

  const vw = typeof window !== 'undefined' ? window.innerWidth : 1024;
  const vh = typeof window !== 'undefined' ? window.innerHeight : 768;
  const width = Math.min(296, vw - 24);
  const height = 166;
  const pos = computePopoverPosition({
    anchor,
    popoverWidth: width,
    popoverHeight: height,
    viewportWidth: vw,
    viewportHeight: vh,
    gap: 10,
    preferSide: 'below',
  });

  const currentStyle: HighlightStyle = highlight.style ?? 'fill';

  const handleCopy = async () => {
    try {
      await navigator.clipboard.writeText(
        highlight.note ? `"${highlight.text}"\nNote: ${highlight.note}` : highlight.text
      );
      setCopied(true);
      window.setTimeout(() => setCopied(false), 1200);
    } catch {
      // Ignore clipboard failures
    }
  };

  return (
    <div
      role="dialog"
      aria-label="Edit highlight"
      onMouseDown={(e) => e.stopPropagation()}
      onTouchStart={(e) => e.stopPropagation()}
      onClick={(e) => e.stopPropagation()}
      className="morph-popover fixed z-50"
      style={{ left: `${pos.left}px`, top: `${pos.top}px`, width: `${width}px` }}
    >
      <Squircle
        radius={16}
        smoothing={0.68}
        strokeColor="var(--border-strong)"
        strokeWidth={1}
        innerClassName="p-3 bg-[var(--bg-surface)] text-[var(--ink-primary)] space-y-2.5"
      >
        <div className="flex items-center justify-between gap-2">
          <div className="flex items-center gap-1">
            {HIGHLIGHT_SWATCHES.map((s) => (
              <button
                key={s.id}
                type="button"
                aria-label={`Change color to ${s.label}`}
                onClick={() => onUpdate(highlight.id, { color: s.id })}
                className={`w-6 h-6 flex items-center justify-center rounded-md transition-all ${
                  highlight.color === s.id ? 'bg-[var(--bg-elevated)] ring-1 ring-[var(--border-strong)]' : 'hover:bg-[var(--bg-elevated)]'
                }`}
              >
                <span className="w-3 h-3 rounded-full" style={{ backgroundColor: s.dot }} />
              </button>
            ))}
          </div>

          <div className="flex items-center gap-0.5">
            <button
              type="button"
              aria-label="Toggle underline style"
              title={currentStyle === 'underline' ? 'Switch to fill' : 'Switch to underline'}
              onClick={() => onUpdate(highlight.id, { style: currentStyle === 'underline' ? 'fill' : 'underline' })}
              className={`w-6 h-6 flex items-center justify-center rounded-md ${
                currentStyle === 'underline'
                  ? 'bg-[var(--bg-elevated)] text-[var(--accent)]'
                  : 'text-[var(--ink-secondary)] hover:bg-[var(--bg-elevated)]'
              }`}
            >
              {currentStyle === 'underline' ? <Underline className="w-3.5 h-3.5" /> : <Highlighter className="w-3.5 h-3.5" />}
            </button>
            <button
              type="button"
              aria-label="Copy quote"
              title="Copy"
              onClick={() => void handleCopy()}
              className="w-6 h-6 flex items-center justify-center rounded-md text-[var(--ink-secondary)] hover:bg-[var(--bg-elevated)]"
            >
              {copied ? <Check className="w-3.5 h-3.5 text-[var(--accent)]" /> : <Copy className="w-3.5 h-3.5" />}
            </button>
            <button
              type="button"
              aria-label="Delete highlight"
              title="Delete"
              onClick={() => {
                onDelete(highlight.id);
                onClose();
              }}
              className="w-6 h-6 flex items-center justify-center rounded-md text-[var(--danger)] hover:bg-[var(--bg-elevated)]"
            >
              <Trash2 className="w-3.5 h-3.5" />
            </button>
            <button
              type="button"
              aria-label="Close"
              onClick={onClose}
              className="w-6 h-6 flex items-center justify-center rounded-md text-[var(--ink-muted)] hover:bg-[var(--bg-elevated)]"
            >
              <X className="w-3.5 h-3.5" />
            </button>
          </div>
        </div>

        <form
          onSubmit={(e) => {
            e.preventDefault();
            onUpdate(highlight.id, { note: note.trim() || undefined });
            onClose();
          }}
          className="space-y-2"
        >
          <input
            type="text"
            value={note}
            onChange={(e) => setNote(e.target.value)}
            placeholder="Add or edit note…"
            maxLength={400}
            className="w-full h-8 px-2.5 text-xs rounded-lg border border-[var(--border-strong)] bg-[var(--bg-canvas)] text-[var(--ink-primary)] placeholder:text-[var(--ink-muted)] focus:outline-none focus:border-[var(--accent)]"
          />
          <div className="flex items-center justify-between gap-2">
            <span className="text-[11px] text-[var(--ink-muted)] tabular-nums">p. {highlight.page}</span>
            <button
              type="submit"
              className="h-7 px-3 rounded-lg text-[11px] font-medium bg-[var(--ink-primary)] text-[var(--ink-inverse)]"
            >
              Save note
            </button>
          </div>
        </form>
      </Squircle>
    </div>
  );
}

interface LookupPopoverProps {
  query: string;
  anchor: RectBox;
  isLoading: boolean;
  result: LookupResult | null;
  error: string | null;
  onClose: () => void;
}

export function LookupPopover({
  query,
  anchor,
  isLoading,
  result,
  error,
  onClose,
}: LookupPopoverProps) {
  const vw = typeof window !== 'undefined' ? window.innerWidth : 1024;
  const vh = typeof window !== 'undefined' ? window.innerHeight : 768;
  const isNarrow = vw < 560;
  const cardWidth = Math.min(312, vw - 24);
  const estHeight = 148;

  const pos = computePopoverPosition({
    anchor,
    popoverWidth: cardWidth,
    popoverHeight: estHeight,
    viewportWidth: vw,
    viewportHeight: vh,
    gap: 14,
    preferSide: 'below',
  });

  const mobileStyle =
    anchor.top > vh * 0.52
      ? { top: '56px', left: '12px', right: '12px' }
      : { bottom: '60px', left: '12px', right: '12px' };

  return (
    <div
      role="dialog"
      aria-label="Phrase lookup"
      onMouseDown={(e) => e.stopPropagation()}
      onClick={(e) => e.stopPropagation()}
      className="morph-popover fixed z-50"
      style={
        isNarrow
          ? mobileStyle
          : {
              left: `${pos.left}px`,
              top: `${pos.top}px`,
              width: `${cardWidth}px`,
            }
      }
    >
      <Squircle
        radius={18}
        smoothing={0.68}
        strokeColor="var(--border-strong)"
        strokeWidth={1}
        innerClassName="p-4 bg-[var(--bg-surface)] text-[var(--ink-primary)] space-y-2.5"
      >
        <div className="flex items-start justify-between gap-2">
          <div className="min-w-0">
            <div className="text-xs font-medium text-[var(--ink-primary)] line-clamp-2">
              {query}
            </div>
          </div>
          <button
            type="button"
            aria-label="Close lookup"
            onClick={onClose}
            className="w-6 h-6 -mr-1 -mt-0.5 flex items-center justify-center rounded-md text-[var(--ink-muted)] hover:text-[var(--ink-primary)] hover:bg-[var(--bg-elevated)] transition-colors shrink-0"
          >
            <X className="w-3.5 h-3.5" />
          </button>
        </div>

        {isLoading ? (
          <div className="space-y-1.5 py-1">
            <div className="h-2.5 w-11/12 rounded bg-[var(--bg-elevated)] animate-pulse" />
            <div className="h-2.5 w-4/5 rounded bg-[var(--bg-elevated)] animate-pulse" />
          </div>
        ) : error ? (
          <p className="text-xs text-[var(--danger)] leading-relaxed">{error}</p>
        ) : result ? (
          <div className="space-y-2.5">
            <p className="text-[12.5px] leading-[1.58] text-[var(--ink-primary)]">
              {result.summary}
            </p>
            {result.sources.length > 0 && (
              <div className="pt-2 border-t border-[var(--border-hairline)] flex flex-wrap gap-x-3 gap-y-1">
                {result.sources.map((src) => {
                  let label = src.title?.trim() || '';
                  if (!label) {
                    try {
                      label = new URL(src.url).hostname.replace(/^www\./, '');
                    } catch {
                      label = 'Source';
                    }
                  }
                  return (
                    <a
                      key={src.url}
                      href={src.url}
                      target="_blank"
                      rel="noopener noreferrer"
                      className="inline-flex items-center gap-1 text-[11px] text-[var(--ink-secondary)] hover:text-[var(--accent)] transition-colors max-w-[160px] truncate"
                    >
                      <span className="truncate">{label}</span>
                      <ExternalLink className="w-2.5 h-2.5 shrink-0" />
                    </a>
                  );
                })}
              </div>
            )}
          </div>
        ) : null}
      </Squircle>
    </div>
  );
}
