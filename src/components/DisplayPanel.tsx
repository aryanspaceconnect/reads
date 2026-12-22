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
import { getSuperellipseClipPath } from '../utils/squircle';
import { Squircle } from './Squircle';
import { SlidingSegment } from './SlidingSegment';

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
        className="morph-backdrop fixed inset-0 z-40 cursor-default bg-black/20 dark:bg-black/35 md:bg-transparent md:dark:bg-transparent"
      />
      <div
        role="dialog"
        aria-label="Display settings"
        className="morph-sheet fixed z-50 bottom-2.5 left-2.5 right-2.5 md:bottom-auto md:left-auto md:top-14 md:right-4 md:w-[324px] origin-bottom md:origin-top-right"
      >
        <Squircle
          radius={22}
          smoothing={0.68}
          strokeColor="var(--border-hairline)"
          strokeWidth={1}
          innerClassName="bg-[var(--bg-surface)] text-[var(--ink-primary)] p-5 pb-[max(1.25rem,env(safe-area-inset-bottom))] space-y-5 max-h-[82vh] md:max-h-[calc(100vh-88px)] overflow-y-auto"
        >
          {/* Tone selector with Apple superellipse swatches */}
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
                    className={`flex flex-col items-center justify-center gap-1.5 min-h-[58px] rounded-xl border text-xs transition-all duration-200 focus-visible:outline-1 focus-visible:outline-[var(--accent)] ${
                      active
                        ? 'border-[var(--accent)] bg-[var(--bg-elevated)] font-medium scale-[1.02]'
                        : 'border-[var(--border-hairline)] hover:border-[var(--border-strong)]'
                    }`}
                  >
                    <span
                      className="w-6 h-6 flex items-center justify-center text-[11px] font-reading-serif"
                      style={{
                        backgroundColor: t.canvas,
                        color: t.ink,
                        clipPath: getSuperellipseClipPath({ width: 24, height: 24, exponent: 4.4 }),
                        boxShadow: 'inset 0 0 0 1px rgba(128,128,128,0.22)',
                      }}
                    >
                      A
                    </span>
                    <span className="whitespace-nowrap">{t.label}</span>
                  </button>
                );
              })}
            </div>
          </div>

          {/* Morphing View Mode switch */}
          <div className="space-y-2">
            <div className="text-xs font-medium text-[var(--ink-secondary)]">Layout</div>
            <SlidingSegment<'page' | 'text'>
              ariaLabel="Reading layout"
              value={settings.viewMode}
              onChange={(mode) => onChange({ viewMode: mode })}
              options={[
                { id: 'page', label: 'PDF Page' },
                { id: 'text', label: 'Reflow Text' },
              ]}
            />
          </div>

          {!isTextMode ? (
            <>
              <div className="space-y-2">
                <div className="text-xs font-medium text-[var(--ink-secondary)]">Page ink</div>
                <SlidingSegment<PdfInkMode>
                  ariaLabel="PDF ink adaptation"
                  value={settings.pdfInkMode}
                  onChange={(pdfInkMode) => onChange({ pdfInkMode })}
                  options={[
                    { id: 'tone', label: 'Tinted' },
                    { id: 'color', label: 'Color' },
                    { id: 'original', label: 'Original' },
                  ]}
                />
              </div>

              <div className="space-y-2.5">
                <div className="flex items-center justify-between">
                  <span className="text-xs font-medium text-[var(--ink-secondary)]">Scale</span>
                  <span className="text-xs tabular-nums text-[var(--ink-secondary)]">
                    {Math.round(settings.zoom * 100)}%
                  </span>
                </div>
                <SlidingSegment<FitMode>
                  ariaLabel="Page fit mode"
                  value={settings.fitMode}
                  onChange={(fitMode) => onChange({ fitMode, zoom: 1 })}
                  options={[
                    { id: 'page', label: 'Fit page' },
                    { id: 'width', label: 'Fit width' },
                  ]}
                />
                <div className="flex items-center gap-2">
                  <button
                    type="button"
                    aria-label="Zoom out"
                    onClick={() => onChange({ zoom: Math.max(0.7, Number((settings.zoom - 0.1).toFixed(2))) })}
                    className="flex-1 min-h-[40px] flex items-center justify-center rounded-xl border border-[var(--border-hairline)] hover:bg-[var(--bg-elevated)] active:scale-[0.97] transition-all focus-visible:outline-1 focus-visible:outline-[var(--accent)]"
                  >
                    <Minus className="w-4 h-4" />
                  </button>
                  <button
                    type="button"
                    aria-label="Reset zoom"
                    onClick={() => onChange({ zoom: 1 })}
                    className="min-h-[40px] px-3.5 flex items-center justify-center rounded-xl border border-[var(--border-hairline)] text-xs hover:bg-[var(--bg-elevated)] active:scale-[0.97] transition-all focus-visible:outline-1 focus-visible:outline-[var(--accent)]"
                  >
                    <RotateCcw className="w-3.5 h-3.5" />
                  </button>
                  <button
                    type="button"
                    aria-label="Zoom in"
                    onClick={() => onChange({ zoom: Math.min(2.2, Number((settings.zoom + 0.1).toFixed(2))) })}
                    className="flex-1 min-h-[40px] flex items-center justify-center rounded-xl border border-[var(--border-hairline)] hover:bg-[var(--bg-elevated)] active:scale-[0.97] transition-all focus-visible:outline-1 focus-visible:outline-[var(--accent)]"
                  >
                    <Plus className="w-4 h-4" />
                  </button>
                </div>
              </div>
            </>
          ) : (
            <>
              <div className="space-y-2">
                <div className="text-xs font-medium text-[var(--ink-secondary)]">Typeface</div>
                <SlidingSegment<ReadingFont>
                  ariaLabel="Reading typeface"
                  value={settings.font}
                  onChange={(font) => onChange({ font })}
                  options={[
                    { id: 'serif', label: 'Serif', className: 'font-reading-serif text-sm' },
                    { id: 'sans', label: 'Sans', className: 'font-reading-sans text-sm' },
                  ]}
                />
              </div>

              <div className="space-y-2">
                <div className="flex items-center justify-between">
                  <span className="text-xs font-medium text-[var(--ink-secondary)]">Text size</span>
                  <span className="text-xs tabular-nums text-[var(--ink-secondary)]">{settings.fontSize}px</span>
                </div>
                <div className="flex items-center gap-2">
                  <button
                    type="button"
                    aria-label="Decrease text size"
                    onClick={() => onChange({ fontSize: Math.max(14, settings.fontSize - 1) })}
                    className="flex-1 min-h-[40px] flex items-center justify-center rounded-xl border border-[var(--border-hairline)] hover:bg-[var(--bg-elevated)] active:scale-[0.97] transition-all focus-visible:outline-1 focus-visible:outline-[var(--accent)]"
                  >
                    <Minus className="w-4 h-4" />
                  </button>
                  <button
                    type="button"
                    aria-label="Increase text size"
                    onClick={() => onChange({ fontSize: Math.min(30, settings.fontSize + 1) })}
                    className="flex-1 min-h-[40px] flex items-center justify-center rounded-xl border border-[var(--border-hairline)] hover:bg-[var(--bg-elevated)] active:scale-[0.97] transition-all focus-visible:outline-1 focus-visible:outline-[var(--accent)]"
                  >
                    <Plus className="w-4 h-4" />
                  </button>
                </div>
              </div>

              <div className="grid grid-cols-2 gap-3">
                <div className="space-y-2">
                  <div className="text-xs font-medium text-[var(--ink-secondary)]">Spacing</div>
                  <SlidingSegment<LineSpacing>
                    size="sm"
                    ariaLabel="Line spacing"
                    value={settings.lineSpacing}
                    onChange={(lineSpacing) => onChange({ lineSpacing })}
                    options={[
                      { id: 'compact', label: 'Tight' },
                      { id: 'normal', label: 'Mid' },
                      { id: 'airy', label: 'Open' },
                    ]}
                  />
                </div>

                <div className="space-y-2">
                  <div className="text-xs font-medium text-[var(--ink-secondary)]">Margins</div>
                  <SlidingSegment<MarginSize>
                    size="sm"
                    ariaLabel="Page margins"
                    value={settings.margin}
                    onChange={(margin) => onChange({ margin })}
                    options={[
                      { id: 'narrow', label: 'S' },
                      { id: 'medium', label: 'M' },
                      { id: 'wide', label: 'L' },
                    ]}
                  />
                </div>
              </div>
            </>
          )}
        </Squircle>
      </div>
    </>
  );
}
