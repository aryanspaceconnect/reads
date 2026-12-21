import { Minus, Plus, RotateCcw } from 'lucide-react';
import type {
  FitMode,
  LineSpacing,
  MarginSize,
  PdfInkMode,
  ReaderSettings,
  ReadingFont,
  ThemeTone,
} from '../types';
import { THEMES, THEME_ORDER } from '../utils/readerMath';

interface DisplayPanelProps {
  settings: ReaderSettings;
  onChange: (patch: Partial<ReaderSettings>) => void;
  onClose: () => void;
}

export function DisplayPanel({ settings, onChange, onClose }: DisplayPanelProps) {
  const isTextMode = settings.viewMode === 'text';

  return (
    <>
      <button
        type="button"
        aria-label="Close display settings"
        onClick={onClose}
        className="fixed inset-0 z-40 cursor-default bg-black/25 dark:bg-black/45"
      />
      <div
        role="dialog"
        aria-label="Display settings"
        className="fixed z-50 bottom-0 left-0 right-0 md:bottom-auto md:left-auto md:top-14 md:right-4 md:w-[320px] rounded-t-xl md:rounded-lg border-t md:border border-[var(--border-hairline)] bg-[var(--bg-surface)] text-[var(--ink-primary)] p-5 pb-safe space-y-5"
      >
        {/* Tone selector */}
        <div className="space-y-2.5">
          <div className="text-xs font-medium text-[var(--ink-secondary)]">Surface</div>
          <div className="grid grid-cols-4 gap-2">
            {THEME_ORDER.map((toneId: ThemeTone) => {
              const t = THEMES[toneId];
              const active = settings.theme === toneId;
              return (
                <button
                  key={toneId}
                  type="button"
                  onClick={() => onChange({ theme: toneId })}
                  aria-pressed={active}
                  className={`flex flex-col items-center justify-center gap-1.5 min-h-[56px] rounded-md border text-xs transition-colors focus-visible:outline-1 focus-visible:outline-[var(--accent)] ${
                    active
                      ? 'border-[var(--accent)] bg-[var(--bg-elevated)] font-medium'
                      : 'border-[var(--border-hairline)] hover:border-[var(--border-strong)]'
                  }`}
                >
                  <span
                    className="w-5 h-5 rounded-full border border-[var(--border-strong)] flex items-center justify-center text-[10px] font-reading-serif"
                    style={{ backgroundColor: t.canvas, color: t.ink }}
                  >
                    A
                  </span>
                  <span className="whitespace-nowrap">{t.label}</span>
                </button>
              );
            })}
          </div>
        </div>

        {/* View Mode */}
        <div className="space-y-2.5">
          <div className="text-xs font-medium text-[var(--ink-secondary)]">Layout</div>
          <div className="grid grid-cols-2 p-0.5 rounded-md bg-[var(--bg-canvas)] border border-[var(--border-hairline)]">
            {(['page', 'text'] as const).map((mode) => {
              const active = settings.viewMode === mode;
              return (
                <button
                  key={mode}
                  type="button"
                  onClick={() => onChange({ viewMode: mode })}
                  aria-pressed={active}
                  className={`min-h-[38px] text-xs font-medium rounded-sm transition-colors whitespace-nowrap focus-visible:outline-1 focus-visible:outline-[var(--accent)] ${
                    active
                      ? 'bg-[var(--bg-elevated)] text-[var(--ink-primary)]'
                      : 'text-[var(--ink-secondary)] hover:text-[var(--ink-primary)]'
                  }`}
                >
                  {mode === 'page' ? 'PDF Page' : 'Reflow Text'}
                </button>
              );
            })}
          </div>
        </div>

        {!isTextMode ? (
          <>
            {/* PDF Ink adaptation */}
            <div className="space-y-2.5">
              <div className="text-xs font-medium text-[var(--ink-secondary)]">Page ink</div>
              <div className="grid grid-cols-3 p-0.5 rounded-md bg-[var(--bg-canvas)] border border-[var(--border-hairline)]">
                {(
                  [
                    { id: 'tone', label: 'Tinted' },
                    { id: 'color', label: 'Color' },
                    { id: 'original', label: 'Original' },
                  ] as Array<{ id: PdfInkMode; label: string }>
                ).map((opt) => {
                  const active = settings.pdfInkMode === opt.id;
                  return (
                    <button
                      key={opt.id}
                      type="button"
                      onClick={() => onChange({ pdfInkMode: opt.id })}
                      aria-pressed={active}
                      className={`min-h-[36px] text-xs font-medium rounded-sm transition-colors whitespace-nowrap focus-visible:outline-1 focus-visible:outline-[var(--accent)] ${
                        active
                          ? 'bg-[var(--bg-elevated)] text-[var(--ink-primary)]'
                          : 'text-[var(--ink-secondary)] hover:text-[var(--ink-primary)]'
                      }`}
                    >
                      {opt.label}
                    </button>
                  );
                })}
              </div>
            </div>

            {/* Fit & Zoom */}
            <div className="space-y-2.5">
              <div className="flex items-center justify-between">
                <span className="text-xs font-medium text-[var(--ink-secondary)]">Scale</span>
                <span className="text-xs tabular-nums text-[var(--ink-secondary)]">
                  {Math.round(settings.zoom * 100)}%
                </span>
              </div>
              <div className="grid grid-cols-2 p-0.5 rounded-md bg-[var(--bg-canvas)] border border-[var(--border-hairline)]">
                {(
                  [
                    { id: 'page', label: 'Fit page' },
                    { id: 'width', label: 'Fit width' },
                  ] as Array<{ id: FitMode; label: string }>
                ).map((opt) => {
                  const active = settings.fitMode === opt.id;
                  return (
                    <button
                      key={opt.id}
                      type="button"
                      onClick={() => onChange({ fitMode: opt.id, zoom: 1 })}
                      aria-pressed={active}
                      className={`min-h-[36px] text-xs font-medium rounded-sm transition-colors whitespace-nowrap focus-visible:outline-1 focus-visible:outline-[var(--accent)] ${
                        active
                          ? 'bg-[var(--bg-elevated)] text-[var(--ink-primary)]'
                          : 'text-[var(--ink-secondary)] hover:text-[var(--ink-primary)]'
                      }`}
                    >
                      {opt.label}
                    </button>
                  );
                })}
              </div>
              <div className="flex items-center gap-2">
                <button
                  type="button"
                  aria-label="Zoom out"
                  onClick={() => onChange({ zoom: Math.max(0.7, Number((settings.zoom - 0.1).toFixed(2))) })}
                  className="flex-1 min-h-[40px] flex items-center justify-center rounded-md border border-[var(--border-hairline)] hover:bg-[var(--bg-elevated)] transition-colors focus-visible:outline-1 focus-visible:outline-[var(--accent)]"
                >
                  <Minus className="w-4 h-4" />
                </button>
                <button
                  type="button"
                  aria-label="Reset zoom"
                  onClick={() => onChange({ zoom: 1 })}
                  className="min-h-[40px] px-3 flex items-center justify-center rounded-md border border-[var(--border-hairline)] text-xs hover:bg-[var(--bg-elevated)] transition-colors focus-visible:outline-1 focus-visible:outline-[var(--accent)]"
                >
                  <RotateCcw className="w-3.5 h-3.5" />
                </button>
                <button
                  type="button"
                  aria-label="Zoom in"
                  onClick={() => onChange({ zoom: Math.min(2.2, Number((settings.zoom + 0.1).toFixed(2))) })}
                  className="flex-1 min-h-[40px] flex items-center justify-center rounded-md border border-[var(--border-hairline)] hover:bg-[var(--bg-elevated)] transition-colors focus-visible:outline-1 focus-visible:outline-[var(--accent)]"
                >
                  <Plus className="w-4 h-4" />
                </button>
              </div>
            </div>
          </>
        ) : (
          <>
            {/* Font Family */}
            <div className="space-y-2.5">
              <div className="text-xs font-medium text-[var(--ink-secondary)]">Typeface</div>
              <div className="grid grid-cols-2 p-0.5 rounded-md bg-[var(--bg-canvas)] border border-[var(--border-hairline)]">
                {(
                  [
                    { id: 'serif', label: 'Serif', cls: 'font-reading-serif' },
                    { id: 'sans', label: 'Sans', cls: 'font-reading-sans' },
                  ] as Array<{ id: ReadingFont; label: string; cls: string }>
                ).map((opt) => {
                  const active = settings.font === opt.id;
                  return (
                    <button
                      key={opt.id}
                      type="button"
                      onClick={() => onChange({ font: opt.id })}
                      aria-pressed={active}
                      className={`min-h-[38px] text-sm rounded-sm transition-colors whitespace-nowrap ${opt.cls} focus-visible:outline-1 focus-visible:outline-[var(--accent)] ${
                        active
                          ? 'bg-[var(--bg-elevated)] text-[var(--ink-primary)] font-medium'
                          : 'text-[var(--ink-secondary)] hover:text-[var(--ink-primary)]'
                      }`}
                    >
                      {opt.label}
                    </button>
                  );
                })}
              </div>
            </div>

            {/* Font Size */}
            <div className="space-y-2.5">
              <div className="flex items-center justify-between">
                <span className="text-xs font-medium text-[var(--ink-secondary)]">Text size</span>
                <span className="text-xs tabular-nums text-[var(--ink-secondary)]">{settings.fontSize}px</span>
              </div>
              <div className="flex items-center gap-2">
                <button
                  type="button"
                  aria-label="Decrease text size"
                  onClick={() => onChange({ fontSize: Math.max(14, settings.fontSize - 1) })}
                  className="flex-1 min-h-[40px] flex items-center justify-center rounded-md border border-[var(--border-hairline)] hover:bg-[var(--bg-elevated)] transition-colors focus-visible:outline-1 focus-visible:outline-[var(--accent)]"
                >
                  <Minus className="w-4 h-4" />
                </button>
                <button
                  type="button"
                  aria-label="Increase text size"
                  onClick={() => onChange({ fontSize: Math.min(30, settings.fontSize + 1) })}
                  className="flex-1 min-h-[40px] flex items-center justify-center rounded-md border border-[var(--border-hairline)] hover:bg-[var(--bg-elevated)] transition-colors focus-visible:outline-1 focus-visible:outline-[var(--accent)]"
                >
                  <Plus className="w-4 h-4" />
                </button>
              </div>
            </div>

            {/* Line Spacing & Margin */}
            <div className="grid grid-cols-2 gap-3">
              <div className="space-y-2">
                <div className="text-xs font-medium text-[var(--ink-secondary)]">Spacing</div>
                <div className="grid grid-cols-3 p-0.5 rounded-md bg-[var(--bg-canvas)] border border-[var(--border-hairline)]">
                  {(
                    [
                      { id: 'compact', label: 'Tight' },
                      { id: 'normal', label: 'Mid' },
                      { id: 'airy', label: 'Open' },
                    ] as Array<{ id: LineSpacing; label: string }>
                  ).map((opt) => {
                    const active = settings.lineSpacing === opt.id;
                    return (
                      <button
                        key={opt.id}
                        type="button"
                        onClick={() => onChange({ lineSpacing: opt.id })}
                        aria-pressed={active}
                        className={`min-h-[34px] text-[11px] font-medium rounded-sm transition-colors focus-visible:outline-1 focus-visible:outline-[var(--accent)] ${
                          active
                            ? 'bg-[var(--bg-elevated)] text-[var(--ink-primary)]'
                            : 'text-[var(--ink-secondary)] hover:text-[var(--ink-primary)]'
                        }`}
                      >
                        {opt.label}
                      </button>
                    );
                  })}
                </div>
              </div>

              <div className="space-y-2">
                <div className="text-xs font-medium text-[var(--ink-secondary)]">Margins</div>
                <div className="grid grid-cols-3 p-0.5 rounded-md bg-[var(--bg-canvas)] border border-[var(--border-hairline)]">
                  {(
                    [
                      { id: 'narrow', label: 'S' },
                      { id: 'medium', label: 'M' },
                      { id: 'wide', label: 'L' },
                    ] as Array<{ id: MarginSize; label: string }>
                  ).map((opt) => {
                    const active = settings.margin === opt.id;
                    return (
                      <button
                        key={opt.id}
                        type="button"
                        onClick={() => onChange({ margin: opt.id })}
                        aria-pressed={active}
                        className={`min-h-[34px] text-[11px] font-medium rounded-sm transition-colors focus-visible:outline-1 focus-visible:outline-[var(--accent)] ${
                          active
                            ? 'bg-[var(--bg-elevated)] text-[var(--ink-primary)]'
                            : 'text-[var(--ink-secondary)] hover:text-[var(--ink-primary)]'
                        }`}
                      >
                        {opt.label}
                      </button>
                    );
                  })}
                </div>
              </div>
            </div>
          </>
        )}
      </div>
    </>
  );
}
