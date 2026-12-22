import test from 'node:test';
import assert from 'node:assert/strict';
import {
  dedupeSources,
  isSafeHttpUrl,
  isSingleWordQuery,
  normalizeLookupQuery,
  pickBestLookupResult,
  stripHtmlTags,
  truncateSentences,
} from './lookupEngine.ts';

test('isSafeHttpUrl only permits http and https URLs', () => {
  assert.equal(isSafeHttpUrl('https://en.wikipedia.org/wiki/Stoicism'), true);
  assert.equal(isSafeHttpUrl('http://example.com/a'), true);
  assert.equal(isSafeHttpUrl('javascript:alert(1)'), false);
  assert.equal(isSafeHttpUrl('data:text/html,hi'), false);
  assert.equal(isSafeHttpUrl('not a url'), false);
});

test('stripHtmlTags and normalizeLookupQuery remove markup and control chars', () => {
  assert.equal(
    stripHtmlTags('<span class="searchmatch">Sun Tzu</span> &amp; &quot;war&quot;'),
    'Sun Tzu & "war"'
  );
  assert.equal(normalizeLookupQuery('  stoic\n\tphilosophy  '), 'stoic philosophy');
  assert.equal(normalizeLookupQuery('a'.repeat(240)).length, 180);
});

test('truncateSentences keeps summaries crisp and bounded', () => {
  const text =
    'Stoicism is a school of Hellenistic philosophy. It teaches self-control and fortitude. It also discusses ethics extensively in ancient Greece.';
  assert.equal(
    truncateSentences(text, 2, 220),
    'Stoicism is a school of Hellenistic philosophy. It teaches self-control and fortitude.'
  );
  assert.ok(truncateSentences('x'.repeat(300), 2, 100).length <= 101);
});

test('isSingleWordQuery detects dictionary candidates accurately', () => {
  assert.equal(isSingleWordQuery('ephemeral'), true);
  assert.equal(isSingleWordQuery('self-control'), true);
  assert.equal(isSingleWordQuery('Sun Tzu'), false);
  assert.equal(isSingleWordQuery('a'), false);
});

test('pickBestLookupResult prefers dictionary for single words and Wikipedia for topics', () => {
  const single = pickBestLookupResult('ephemeral', {
    dictionary: {
      summary: '(adjective) Lasting for a very short time.',
      source: { title: 'Dictionary', url: 'https://en.wiktionary.org/wiki/ephemeral' },
    },
    wikiExact: {
      summary: 'Ephemeral is something transitory.',
      source: { title: 'Wikipedia · Ephemeral', url: 'https://en.wikipedia.org/wiki/Ephemeral' },
    },
  });
  assert.ok(single.summary.startsWith('(adjective)'));
  assert.equal(single.sources.length, 2);

  const concept = pickBestLookupResult('Sun Tzu', {
    wikiExact: {
      summary: 'Sun Tzu was a Chinese military general and philosopher. He authored The Art of War.',
      source: { title: 'Wikipedia · Sun Tzu', url: 'https://en.wikipedia.org/wiki/Sun_Tzu' },
    },
  });
  assert.ok(concept.summary.includes('Sun Tzu was a Chinese military general'));
  assert.equal(concept.sources[0]?.url, 'https://en.wikipedia.org/wiki/Sun_Tzu');
});

test('pickBestLookupResult falls back to DuckDuckGo and then direct web search links', () => {
  const ddg = pickBestLookupResult('minimalism', {
    ddg: {
      summary: 'Minimalism is a style using pared-down design elements.',
      source: { title: 'Wikipedia', url: 'https://en.wikipedia.org/wiki/Minimalism' },
    },
  });
  assert.ok(ddg.summary.includes('pared-down'));

  const empty = pickBestLookupResult('obscure invented phrase xyz', {});
  assert.ok(empty.summary.includes('No instant summary found'));
  assert.ok(empty.sources.some((s) => s.url.includes('duckduckgo.com')));
  assert.ok(empty.sources.some((s) => s.url.includes('en.wikipedia.org')));
});

test('dedupeSources removes unsafe and duplicate URLs', () => {
  const list = dedupeSources([
    { title: 'A', url: 'https://example.com' },
    { title: 'Dup', url: 'https://example.com' },
    { title: 'Bad', url: 'javascript:void(0)' },
    { title: 'B', url: 'https://en.wikipedia.org/wiki/Test' },
  ]);
  assert.equal(list.length, 2);
});
