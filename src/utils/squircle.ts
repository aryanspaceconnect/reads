/**
 * Continuous-curvature 2D squircle geometry engine.
 *
 * Implements Apple/Figma-style smooth corners (cubic Bézier arc blending)
 * for arbitrary 2D dimensions (width x height), corner radii, and smoothing
 * values, plus a pure superellipse generator (|x/a|^n + |y/b|^n = 1).
 */

export interface SquircleOptions {
  width: number;
  height: number;
  radius: number;
  /** 0 = standard circular arc, 0.6 = Apple iOS default, 1 = maximum smooth transition */
  smoothing?: number;
  /** Optional inset for rendering crisp inner borders/strokes without clipping */
  inset?: number;
}

export interface SuperellipseOptions {
  width: number;
  height: number;
  /** Exponent n (2 = ellipse, ~4.6 = Apple app icon squircle, higher = sharper box) */
  exponent?: number;
  /** Number of vertices per full loop (default 64, always rounded to multiple of 4) */
  segments?: number;
  inset?: number;
}

interface CornerGeometry {
  p: number;
  a: number;
  b: number;
  c: number;
  d: number;
  arcRadius: number;
}

function clamp(value: number, min: number, max: number): number {
  return Math.min(max, Math.max(min, value));
}

function fmt(n: number): string {
  // Keep paths compact while preserving sub-pixel precision
  const rounded = Math.round(n * 100) / 100;
  return Object.is(rounded, -0) ? '0' : String(rounded);
}

function computeCornerGeometry(
  rawRadius: number,
  smoothing: number,
  maxCornerLength: number
): CornerGeometry {
  const radius = clamp(rawRadius, 0, maxCornerLength);
  if (radius <= 0.01) {
    return { p: 0, a: 0, b: 0, c: 0, d: 0, arcRadius: 0 };
  }

  // Smooth corner extension distance p capped at half of shortest edge
  const p = Math.min((1 + smoothing) * radius, maxCornerLength);

  // Angle budget matching Figma's smooth-corner specification
  const angleAlpha = 90 * (1 - smoothing);
  const angleBeta = (90 - angleAlpha) / 2;
  const degToRad = Math.PI / 180;

  const p3 = radius * Math.tan((angleBeta / 2) * degToRad);
  const circularSectionLength = Math.sin((angleAlpha / 2) * degToRad) * radius * Math.SQRT2;

  const c = p3 * Math.cos(angleBeta * degToRad);
  const d = c * Math.tan(angleBeta * degToRad);
  const b = (p - circularSectionLength - c - d) / 3;
  const a = 2 * b;

  return {
    p,
    a: Math.max(0, a),
    b: Math.max(0, b),
    c: Math.max(0, c),
    d: Math.max(0, d),
    arcRadius: radius,
  };
}

/**
 * Generates an SVG path string for a 2D smooth-corner squircle rectangle.
 * Works cleanly for square buttons, tall book covers, wide toolbars, and sheets.
 */
export function generateSquirclePath(options: SquircleOptions): string {
  const inset = options.inset ?? 0;
  const width = options.width - inset * 2;
  const height = options.height - inset * 2;
  if (!Number.isFinite(width) || !Number.isFinite(height) || width <= 0 || height <= 0) {
    return '';
  }

  const smoothing = clamp(options.smoothing ?? 0.6, 0, 1);
  const maxCornerLength = Math.min(width, height) / 2;
  const g = computeCornerGeometry(options.radius, smoothing, maxCornerLength);

  const x0 = inset;
  const y0 = inset;
  const x1 = inset + width;
  const y1 = inset + height;

  if (g.arcRadius <= 0.01) {
    return `M ${fmt(x0)} ${fmt(y0)} L ${fmt(x1)} ${fmt(y0)} L ${fmt(x1)} ${fmt(y1)} L ${fmt(x0)} ${fmt(y1)} Z`;
  }

  // Fallback to pure circular arc when smoothing is 0
  if (smoothing <= 0.001) {
    const r = g.arcRadius;
    return [
      `M ${fmt(x0 + r)} ${fmt(y0)}`,
      `L ${fmt(x1 - r)} ${fmt(y0)}`,
      `A ${fmt(r)} ${fmt(r)} 0 0 1 ${fmt(x1)} ${fmt(y0 + r)}`,
      `L ${fmt(x1)} ${fmt(y1 - r)}`,
      `A ${fmt(r)} ${fmt(r)} 0 0 1 ${fmt(x1 - r)} ${fmt(y1)}`,
      `L ${fmt(x0 + r)} ${fmt(y1)}`,
      `A ${fmt(r)} ${fmt(r)} 0 0 1 ${fmt(x0)} ${fmt(y1 - r)}`,
      `L ${fmt(x0)} ${fmt(y0 + r)}`,
      `A ${fmt(r)} ${fmt(r)} 0 0 1 ${fmt(x0 + r)} ${fmt(y0)}`,
      'Z',
    ].join(' ');
  }

  const { p, a, b, c, d, arcRadius: r } = g;
  const arcOffset = p - a - b - c;

  // Trace clockwise: top -> top-right -> right -> bottom-right -> bottom -> bottom-left -> left -> top-left
  return [
    `M ${fmt(x0 + p)} ${fmt(y0)}`,
    `L ${fmt(x1 - p)} ${fmt(y0)}`,
    // Top-right corner
    `C ${fmt(x1 - (p - a))} ${fmt(y0)} ${fmt(x1 - (p - a - b))} ${fmt(y0)} ${fmt(x1 - arcOffset)} ${fmt(y0 + d)}`,
    `A ${fmt(r)} ${fmt(r)} 0 0 1 ${fmt(x1 - d)} ${fmt(y0 + arcOffset)}`,
    `C ${fmt(x1)} ${fmt(y0 + (p - a - b))} ${fmt(x1)} ${fmt(y0 + (p - a))} ${fmt(x1)} ${fmt(y0 + p)}`,

    `L ${fmt(x1)} ${fmt(y1 - p)}`,
    // Bottom-right corner
    `C ${fmt(x1)} ${fmt(y1 - (p - a))} ${fmt(x1)} ${fmt(y1 - (p - a - b))} ${fmt(x1 - d)} ${fmt(y1 - arcOffset)}`,
    `A ${fmt(r)} ${fmt(r)} 0 0 1 ${fmt(x1 - arcOffset)} ${fmt(y1 - d)}`,
    `C ${fmt(x1 - (p - a - b))} ${fmt(y1)} ${fmt(x1 - (p - a))} ${fmt(y1)} ${fmt(x1 - p)} ${fmt(y1)}`,

    `L ${fmt(x0 + p)} ${fmt(y1)}`,
    // Bottom-left corner
    `C ${fmt(x0 + (p - a))} ${fmt(y1)} ${fmt(x0 + (p - a - b))} ${fmt(y1)} ${fmt(x0 + arcOffset)} ${fmt(y1 - d)}`,
    `A ${fmt(r)} ${fmt(r)} 0 0 1 ${fmt(x0 + d)} ${fmt(y1 - arcOffset)}`,
    `C ${fmt(x0)} ${fmt(y1 - (p - a - b))} ${fmt(x0)} ${fmt(y1 - (p - a))} ${fmt(x0)} ${fmt(y1 - p)}`,

    `L ${fmt(x0)} ${fmt(y0 + p)}`,
    // Top-left corner
    `C ${fmt(x0)} ${fmt(y0 + (p - a))} ${fmt(x0)} ${fmt(y0 + (p - a - b))} ${fmt(x0 + d)} ${fmt(y0 + arcOffset)}`,
    `A ${fmt(r)} ${fmt(r)} 0 0 1 ${fmt(x0 + arcOffset)} ${fmt(y0 + d)}`,
    `C ${fmt(x0 + (p - a - b))} ${fmt(y0)} ${fmt(x0 + (p - a))} ${fmt(y0)} ${fmt(x0 + p)} ${fmt(y0)}`,

    'Z',
  ].join(' ');
}

/**
 * Generates an SVG path for a true 2D superellipse: |x/a|^n + |y/b|^n = 1.
 * Ideal for icon marks, avatars, and balanced square/rectangular tiles.
 */
export function generateSuperellipsePath(options: SuperellipseOptions): string {
  const inset = options.inset ?? 0;
  const width = options.width - inset * 2;
  const height = options.height - inset * 2;
  if (!Number.isFinite(width) || !Number.isFinite(height) || width <= 0 || height <= 0) {
    return '';
  }

  const n = clamp(options.exponent ?? 4.6, 1.2, 24);
  const rawSegments = options.segments ?? 64;
  const segments = Math.max(16, Math.round(rawSegments / 4) * 4);
  const rx = width / 2;
  const ry = height / 2;
  const cx = inset + rx;
  const cy = inset + ry;
  const power = 2 / n;

  const commands: string[] = [];
  for (let i = 0; i < segments; i++) {
    const t = (i / segments) * Math.PI * 2;
    const cos = Math.cos(t);
    const sin = Math.sin(t);
    const x = cx + Math.sign(cos) * Math.pow(Math.abs(cos), power) * rx;
    const y = cy + Math.sign(sin) * Math.pow(Math.abs(sin), power) * ry;
    commands.push(`${i === 0 ? 'M' : 'L'} ${fmt(x)} ${fmt(y)}`);
  }
  commands.push('Z');
  return commands.join(' ');
}

export function getSquircleClipPath(options: SquircleOptions): string {
  const d = generateSquirclePath(options);
  return d ? `path('${d}')` : 'none';
}

export function getSuperellipseClipPath(options: SuperellipseOptions): string {
  const d = generateSuperellipsePath(options);
  return d ? `path('${d}')` : 'none';
}
