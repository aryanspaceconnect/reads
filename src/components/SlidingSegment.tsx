import { useLayoutEffect, useRef, useState } from 'react';
import { getSquircleClipPath } from '../utils/squircle';

export interface SegmentOption<T extends string> {
  id: T;
  label: string;
  className?: string;
}

interface SlidingSegmentProps<T extends string> {
  options: Array<SegmentOption<T>>;
  value: T;
  onChange: (value: T) => void;
  ariaLabel: string;
  size?: 'sm' | 'md';
  tabIndex?: number;
}

/**
 * Tactile segmented control with a morphing squircle highlight thumb that glides
 * horizontally between options using compositor-only transform transitions.
 */
export function SlidingSegment<T extends string>({
  options,
  value,
  onChange,
  ariaLabel,
  size = 'md',
  tabIndex,
}: SlidingSegmentProps<T>) {
  const containerRef = useRef<HTMLDivElement>(null);
  const [thumb, setThumb] = useState({ width: 0, height: 0, left: 0 });
  const activeIdx = Math.max(0, options.findIndex((o) => o.id === value));

  useLayoutEffect(() => {
    const container = containerRef.current;
    if (!container) return;
    const measure = () => {
      const buttons = container.querySelectorAll<HTMLButtonElement>('button[data-segment-item="true"]');
      const activeBtn = buttons[activeIdx];
      if (!activeBtn) return;
      setThumb({
        width: activeBtn.offsetWidth,
        height: activeBtn.offsetHeight,
        left: activeBtn.offsetLeft,
      });
    };
    measure();
    const ro = new ResizeObserver(measure);
    ro.observe(container);
    return () => ro.disconnect();
  }, [activeIdx, options.length]);

  const heightCls = size === 'sm' ? 'min-h-[30px] px-2.5 text-xs' : 'min-h-[36px] px-3 text-xs';
  const trackRadius = size === 'sm' ? 10 : 12;
  const thumbRadius = size === 'sm' ? 8 : 9;

  return (
    <div
      ref={containerRef}
      role="group"
      aria-label={ariaLabel}
      className="relative flex items-center p-0.5 bg-[var(--bg-canvas)] border border-[var(--border-hairline)]"
      style={{
        borderRadius: `${trackRadius}px`,
      }}
    >
      {thumb.width > 0 && thumb.height > 0 && (
        <span
          aria-hidden="true"
          className="absolute top-0.5 left-0 bg-[var(--bg-elevated)] pointer-events-none"
          style={{
            width: `${thumb.width}px`,
            height: `${thumb.height}px`,
            transform: `translateX(${thumb.left}px)`,
            clipPath: getSquircleClipPath({
              width: thumb.width,
              height: thumb.height,
              radius: thumbRadius,
              smoothing: 0.65,
            }),
            transition: 'transform 260ms cubic-bezier(0.22, 1, 0.36, 1), width 260ms cubic-bezier(0.22, 1, 0.36, 1)',
            willChange: 'transform, width',
          }}
        />
      )}
      {options.map((opt) => {
        const active = opt.id === value;
        return (
          <button
            key={opt.id}
            type="button"
            data-segment-item="true"
            tabIndex={tabIndex}
            aria-pressed={active}
            onClick={() => onChange(opt.id)}
            className={`relative z-10 flex-1 font-medium whitespace-nowrap transition-colors duration-150 focus-visible:outline-1 focus-visible:outline-[var(--accent)] ${heightCls} ${
              opt.className ?? ''
            } ${
              active
                ? 'text-[var(--ink-primary)]'
                : 'text-[var(--ink-secondary)] hover:text-[var(--ink-primary)]'
            }`}
          >
            {opt.label}
          </button>
        );
      })}
    </div>
  );
}
