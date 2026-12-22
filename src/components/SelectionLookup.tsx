import { useState } from 'react';
import { Check, Copy, ExternalLink, Search, X } from 'lucide-react';
import type { HighlightColor, LookupResult } from '../types';
import { computePopoverPosition, type RectBox } from '../utils/readerMath';
import { Squircle } from './Squircle';

interface SelectionToolbarProps {
  text: string;
  anchor: RectBox;
  onHighlight: (color: HighlightColor) => void;
  onSearch: () => void;
  onClose: () => void;
}

const SWATCHES: Array<{ id: HighlightColor; label: string; color: string }> = [
  { id: 'amber', label: 'Amber highlight', color: 'var(--hl-amber-dot)' },
  { id: 'sage', label: 'Sage highlight', color: 'var(--hl-sage-dot)' },
  { id: 'slate', label: 'Slate highlight', color: 'var(--hl-slate-dot)' },
];

export function SelectionToolbar({
  text,
  anchor,
  onHighlight,
  onSearch,
}: SelectionToolbarProps) {
  const [copied, setCopied] = useState(false);

  const vw = typeof window !== 'undefined' ? window.innerWidth : 1024;
  const vh = typeof window !== 'undefined' ? window.innerHeight : 768;
  const width = 236;
  const height = 44;
  const pos = computePopoverPosition({
    anchor,
    popoverWidth: width,
    popoverHeight: height,
    viewportWidth: vw,
    viewportHeight: vh,
    gap: 10,
    preferSide: 'above',
  });

  const handleCopy = async () => {
    try {
      await navigator.clipboard.writeText(text);
      setCopied(true);
      window.setTimeout(() => setCopied(false), 1200);
    } catch {
      // Ignore clipboard failures in restricted environments
    }
  };

  return (
    <div
      role="toolbar"
      aria-label="Selection actions"
      onMouseDown={(e) => e.preventDefault()}
      className="morph-popover fixed z-50"
      style={{
        left: `${pos.left}px`,
        top: `${pos.top}px`,
        width: `${width}px`,
      }}
    >
      <Squircle
        radius={15}
        smoothing={0.68}
        strokeColor="var(--border-strong)"
        strokeWidth={1}
        innerClassName="h-[44px] px-2 bg-[var(--bg-surface)] flex items-center justify-between gap-1"
      >
        <div className="flex items-center gap-1 pl-0.5">
          {SWATCHES.map((s) => (
            <button
              key={s.id}
              type="button"
              aria-label={s.label}
              title={s.label}
              onClick={() => onHighlight(s.id)}
              className="w-7 h-7 flex items-center justify-center rounded-lg hover:bg-[var(--bg-elevated)] active:scale-[0.9] transition-all"
            >
              <span
                className="w-3.5 h-3.5 rounded-full"
                style={{ backgroundColor: s.color }}
              />
            </button>
          ))}
        </div>

        <span className="h-4 w-px bg-[var(--border-hairline)] shrink-0" aria-hidden="true" />

        <button
          type="button"
          onClick={onSearch}
          aria-label="Search phrase"
          className="h-8 px-2.5 flex items-center gap-1.5 rounded-lg text-xs font-medium text-[var(--ink-primary)] hover:bg-[var(--bg-elevated)] active:scale-[0.96] transition-all"
        >
          <Search className="w-3.5 h-3.5 text-[var(--ink-secondary)]" />
          <span>Search</span>
        </button>

        <button
          type="button"
          onClick={() => void handleCopy()}
          aria-label="Copy selection"
          title="Copy"
          className="w-8 h-8 flex items-center justify-center rounded-lg text-[var(--ink-secondary)] hover:text-[var(--ink-primary)] hover:bg-[var(--bg-elevated)] active:scale-[0.92] transition-all"
        >
          {copied ? <Check className="w-3.5 h-3.5 text-[var(--accent)]" /> : <Copy className="w-3.5 h-3.5" />}
        </button>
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

  // On narrow phones, keep the card clearly opposite the selected phrase's half of the screen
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
