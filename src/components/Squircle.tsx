import { useLayoutEffect, useMemo, useRef, useState, type ReactNode } from 'react';
import { generateSquirclePath, generateSuperellipsePath } from '../utils/squircle';

interface SquircleProps {
  children: ReactNode;
  /** Corner radius in px for continuous smooth-corner mode */
  radius?: number;
  /** Corner smoothing (0 = circle arc, 0.6 = Apple iOS default, 1 = max smooth) */
  smoothing?: number;
  /** Use pure superellipse geometry (|x/a|^n + |y/b|^n = 1) */
  mode?: 'smooth' | 'superellipse';
  exponent?: number;
  /** Optional SVG hairline border that follows the exact squircle curvature */
  strokeColor?: string;
  strokeWidth?: number;
  className?: string;
  innerClassName?: string;
}

/**
 * Reusable 2D Apple squircle container that dynamically measures any
 * width x height via ResizeObserver and applies crisp continuous-curvature
 * clipping plus an optional curvature-matched hairline border.
 */
export function Squircle({
  children,
  radius = 16,
  smoothing = 0.65,
  mode = 'smooth',
  exponent = 4.6,
  strokeColor,
  strokeWidth = 1,
  className = '',
  innerClassName = '',
}: SquircleProps) {
  const ref = useRef<HTMLDivElement>(null);
  const [size, setSize] = useState({ width: 0, height: 0 });

  useLayoutEffect(() => {
    const el = ref.current;
    if (!el) return;
    const measure = () => {
      // offsetWidth/offsetHeight ignore CSS transform scale(), matching the
      // coordinate space of clip-path: path(...) and the SVG overlay.
      const width = el.offsetWidth;
      const height = el.offsetHeight;
      setSize((prev) =>
        prev.width === width && prev.height === height ? prev : { width, height }
      );
    };
    measure();
    const ro = new ResizeObserver(measure);
    ro.observe(el);
    return () => ro.disconnect();
  }, []);

  const { clipPath, strokePath } = useMemo(() => {
    if (size.width <= 0 || size.height <= 0) {
      return { clipPath: undefined, strokePath: '' };
    }
    if (mode === 'superellipse') {
      const clip = generateSuperellipsePath({ width: size.width, height: size.height, exponent });
      const border = strokeColor
        ? generateSuperellipsePath({
            width: size.width,
            height: size.height,
            exponent,
            inset: strokeWidth / 2,
          })
        : '';
      return { clipPath: clip ? `path('${clip}')` : undefined, strokePath: border };
    }
    const clip = generateSquirclePath({
      width: size.width,
      height: size.height,
      radius,
      smoothing,
    });
    const border = strokeColor
      ? generateSquirclePath({
          width: size.width,
          height: size.height,
          radius: Math.max(0, radius - strokeWidth / 2),
          smoothing,
          inset: strokeWidth / 2,
        })
      : '';
    return { clipPath: clip ? `path('${clip}')` : undefined, strokePath: border };
  }, [size.width, size.height, mode, exponent, radius, smoothing, strokeColor, strokeWidth]);

  return (
    <div ref={ref} className={`relative ${className}`}>
      <div
        className={`w-full h-full ${innerClassName}`}
        style={{
          clipPath,
          borderRadius: clipPath ? undefined : `${radius}px`,
        }}
      >
        {children}
      </div>
      {strokeColor && strokePath && size.width > 0 && size.height > 0 && (
        <svg
          aria-hidden="true"
          focusable="false"
          width={size.width}
          height={size.height}
          viewBox={`0 0 ${size.width} ${size.height}`}
          className="pointer-events-none absolute inset-0 w-full h-full"
        >
          <path
            d={strokePath}
            fill="none"
            stroke={strokeColor}
            strokeWidth={strokeWidth}
            vectorEffect="non-scaling-stroke"
          />
        </svg>
      )}
    </div>
  );
}
