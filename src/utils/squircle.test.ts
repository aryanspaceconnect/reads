import test from 'node:test';
import assert from 'node:assert/strict';
import {
  generateSquirclePath,
  generateSuperellipsePath,
  getSquircleClipPath,
  getSuperellipseClipPath,
} from './squircle';

function assertValidPath(d: string, label: string) {
  assert.ok(d.length > 0, `${label} path must be non-empty`);
  assert.ok(d.startsWith('M '), `${label} path must begin with M`);
  assert.ok(d.endsWith(' Z'), `${label} path must close with Z`);
  assert.equal(d.includes('NaN'), false, `${label} path must not contain NaN`);
  assert.equal(d.includes('Infinity'), false, `${label} path must not contain Infinity`);
}

test('generateSquirclePath produces valid smooth cubic paths for arbitrary 2D dimensions', () => {
  const square = generateSquirclePath({ width: 100, height: 100, radius: 24, smoothing: 0.6 });
  assertValidPath(square, 'square');
  assert.ok(square.includes(' C '), 'smoothed squircle should contain cubic bezier curves');

  const wide = generateSquirclePath({ width: 320, height: 42, radius: 12, smoothing: 0.65 });
  assertValidPath(wide, 'wide button');

  const tall = generateSquirclePath({ width: 220, height: 308, radius: 18, smoothing: 0.6 });
  assertValidPath(tall, 'tall book cover');

  // Oversized radius clamps cleanly to half shortest edge
  const clamped = generateSquirclePath({ width: 120, height: 40, radius: 999, smoothing: 0.8 });
  assertValidPath(clamped, 'clamped');
});

test('generateSquirclePath handles zero smoothing, zero radius, and invalid sizes safely', () => {
  const arcOnly = generateSquirclePath({ width: 80, height: 80, radius: 16, smoothing: 0 });
  assertValidPath(arcOnly, 'arc-only');
  assert.equal(arcOnly.includes(' C '), false, 'zero smoothing uses circular arcs only');

  const sharp = generateSquirclePath({ width: 80, height: 80, radius: 0, smoothing: 0.6 });
  assertValidPath(sharp, 'sharp');
  assert.equal(sharp.includes(' C '), false);

  assert.equal(generateSquirclePath({ width: 0, height: 40, radius: 8 }), '');
  assert.equal(generateSquirclePath({ width: 40, height: -5, radius: 8 }), '');
});

test('generateSuperellipsePath produces closed symmetric loops within bounds', () => {
  const d = generateSuperellipsePath({ width: 64, height: 64, exponent: 4.6, segments: 64 });
  assertValidPath(d, 'superellipse');

  const coords = d.match(/-?\d+(\.\d+)?/g)?.map(Number) ?? [];
  assert.ok(coords.length >= 32);
  for (const c of coords) {
    assert.ok(c >= -0.01 && c <= 64.01, `coord ${c} out of 0..64 bounds`);
  }

  assert.equal(getSuperellipseClipPath({ width: 48, height: 48 }).startsWith("path('M "), true);
  assert.equal(getSquircleClipPath({ width: 48, height: 48, radius: 12 }).startsWith("path('M "), true);
});
