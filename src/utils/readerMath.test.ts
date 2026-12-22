import test from 'node:test';
import assert from 'node:assert/strict';
import {
  THEMES,
  clampPage,
  computePopoverPosition,
  computeProgressPercent,
  computeUploadPercent,
  deriveBookTitle,
  extractPageReflowBlocks,
  formatFileSize,
  getPdfCanvasFilter,
  getRelativeContrast,
  resolveSwipeAction,
  resolveTapZone,
  toggleBookmarkList,
  toggleThemePolarity,
} from './readerMath';
import { SAMPLE_BOOKS, buildPdfBytes } from './samplePdf';

test('theme color chemistry meets WCAG AA contrast without harsh pure black/white', () => {
  for (const tone of Object.values(THEMES)) {
    assert.notEqual(tone.canvas.toLowerCase(), '#000000', `${tone.id} should not use pure black`);
    assert.notEqual(tone.canvas.toLowerCase(), '#ffffff', `${tone.id} should not use blinding white`);
    assert.ok(
      getRelativeContrast(tone.ink, tone.canvas) >= 9,
      `${tone.id} primary ink contrast should be comfortably above 9:1`
    );
    assert.ok(
      getRelativeContrast(tone.secondary, tone.canvas) >= 4.5,
      `${tone.id} secondary ink contrast should pass WCAG AA (4.5:1)`
    );
  }
});

test('toggleThemePolarity flips between dark and light preserving preferred shades', () => {
  assert.equal(toggleThemePolarity('night', 'night', 'paper'), 'paper');
  assert.equal(toggleThemePolarity('charcoal', 'charcoal', 'sepia'), 'sepia');
  assert.equal(toggleThemePolarity('paper', 'charcoal', 'paper'), 'charcoal');
  assert.equal(toggleThemePolarity('sepia', 'night', 'sepia'), 'night');
});

test('getPdfCanvasFilter returns SVG tone filter, color filter, or none', () => {
  assert.equal(getPdfCanvasFilter('night', 'tone'), 'url(#reads-tone-night)');
  assert.equal(getPdfCanvasFilter('paper', 'original'), 'none');
  assert.ok(getPdfCanvasFilter('night', 'color').includes('hue-rotate'));
});

test('clampPage and computeProgressPercent handle boundaries cleanly', () => {
  assert.equal(clampPage(-3, 10), 1);
  assert.equal(clampPage(0, 10), 1);
  assert.equal(clampPage(4.9, 10), 4);
  assert.equal(clampPage(99, 10), 10);
  assert.equal(computeProgressPercent(1, 10), 0);
  assert.equal(computeProgressPercent(10, 10), 100);
  assert.equal(computeProgressPercent(1, 1), 100);
  assert.equal(computeProgressPercent(6, 11), 50);
});

test('resolveTapZone splits screen into prev, center chrome toggle, and next', () => {
  assert.equal(resolveTapZone(50, 0, 400), 'prev');
  assert.equal(resolveTapZone(200, 0, 400), 'center');
  assert.equal(resolveTapZone(360, 0, 400), 'next');
});

test('resolveSwipeAction distinguishes horizontal turns from vertical scrolls', () => {
  assert.equal(resolveSwipeAction(-80, 10), 'next');
  assert.equal(resolveSwipeAction(80, -12), 'prev');
  assert.equal(resolveSwipeAction(-20, 4), 'none');
  assert.equal(resolveSwipeAction(-60, 80), 'none');
});

test('toggleBookmarkList adds, sorts, and removes bookmarks', () => {
  let list = toggleBookmarkList([], 7, 100);
  list = toggleBookmarkList(list, 2, 200);
  assert.deepEqual(list.map((b) => b.page), [2, 7]);
  list = toggleBookmarkList(list, 7, 300);
  assert.deepEqual(list.map((b) => b.page), [2]);
});

test('deriveBookTitle and formatFileSize format cleanly', () => {
  assert.equal(deriveBookTitle('the_great_gatsby-1925.pdf', ''), 'the great gatsby 1925');
  assert.equal(deriveBookTitle('scan01.pdf', 'On Quiet Reading'), 'On Quiet Reading');
  assert.equal(deriveBookTitle('notes.pdf', 'Microsoft Word - Draft'), 'notes');
  assert.equal(formatFileSize(500), '1 KB');
  assert.equal(formatFileSize(2 * 1024 * 1024), '2.0 MB');
});

test('extractPageReflowBlocks detects headings, merges hyphens, and strips bare page numbers', () => {
  const blocks = extractPageReflowBlocks(
    [
      { str: 'Chapter One', x: 50, y: 500, height: 18, hasEOL: true },
      { str: 'Reading gently eases atten-', x: 50, y: 465, height: 11, hasEOL: true },
      { str: 'tion during long evenings.', x: 50, y: 450, height: 11, hasEOL: true },
      { str: 'Quiet margins help focus.', x: 50, y: 420, height: 11, hasEOL: true },
      { str: '12', x: 200, y: 40, height: 10, hasEOL: true },
    ],
    12
  );

  assert.equal(blocks.length, 3);
  assert.deepEqual(blocks[0], { kind: 'heading', text: 'Chapter One', sourcePage: 12 });
  assert.deepEqual(blocks[1], {
    kind: 'paragraph',
    text: 'Reading gently eases attention during long evenings.',
    sourcePage: 12,
  });
  assert.deepEqual(blocks[2], { kind: 'paragraph', text: 'Quiet margins help focus.', sourcePage: 12 });
});

test('buildPdfBytes generates valid PDF 1.4 documents for bundled samples', () => {
  for (const sample of SAMPLE_BOOKS) {
    const bytes = buildPdfBytes(sample);
    const text = new TextDecoder('latin1').decode(bytes);
    assert.ok(text.startsWith('%PDF-1.4'), `${sample.key} must start with %PDF-1.4`);
    assert.ok(text.includes('xref'), `${sample.key} must contain xref table`);
    assert.ok(text.includes('%%EOF'), `${sample.key} must terminate with %%EOF`);
    assert.ok(text.includes(`/Count ${sample.pages.length}`), `${sample.key} page count matches`);
  }
});

test('the-art-of-war sample includes all 13 chapters and title outline entry', () => {
  const artOfWar = SAMPLE_BOOKS.find((b) => b.key === 'the-art-of-war');
  assert.ok(artOfWar, 'the-art-of-war sample must exist');
  assert.ok(artOfWar.pages.length >= 20, `expected full book (>=20 pages), got ${artOfWar.pages.length}`);
  assert.equal(artOfWar.outline?.length, 14, 'expected Title Page + 13 chapters in outline');
});

test('computePopoverPosition never overlaps anchor rect and clamps within viewport margins', () => {
  // Plenty of space above -> places strictly above
  const above = computePopoverPosition({
    anchor: { left: 300, top: 400, right: 460, bottom: 424 },
    popoverWidth: 280,
    popoverHeight: 140,
    viewportWidth: 900,
    viewportHeight: 800,
  });
  assert.equal(above.side, 'above');
  assert.ok(above.top + 140 <= 400, 'popover bottom must stay above selection top');
  assert.ok(above.left >= 12 && above.left + 280 <= 888, 'popover stays inside horizontal margins');

  // Tight near top edge -> flips strictly below
  const below = computePopoverPosition({
    anchor: { left: 20, top: 84, right: 180, bottom: 108 },
    popoverWidth: 320,
    popoverHeight: 160,
    viewportWidth: 390,
    viewportHeight: 844,
  });
  assert.equal(below.side, 'below');
  assert.ok(below.top >= 108, 'popover top must stay below selection bottom');
  assert.ok(below.left >= 12 && below.left + 320 <= 378, 'mobile popover stays inside viewport');
});

test('computeUploadPercent handles zero, normal, and boundary byte counts safely', () => {
  assert.equal(computeUploadPercent(0, 0), 0);
  assert.equal(computeUploadPercent(-5, 100), 0);
  assert.equal(computeUploadPercent(420, 1000), 42);
  assert.equal(computeUploadPercent(1000, 1000), 100);
  assert.equal(computeUploadPercent(1500, 1000), 100);
});

