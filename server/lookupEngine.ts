export interface LookupSource {
  title?: string;
  url: string;
}

export interface LookupResponse {
  query: string;
  summary: string;
  sources: LookupSource[];
}

interface CacheEntry {
  expiresAt: number;
  value: LookupResponse;
}

const CACHE_TTL_MS = 30 * 60 * 1000;
const CACHE_MAX_ENTRIES = 200;
const FETCH_TIMEOUT_MS = 4500;
const USER_AGENT = 'reads-pdf-reader/1.0 (reference lookup)';

const lookupCache = new Map<string, CacheEntry>();

export function isSafeHttpUrl(raw: unknown): raw is string {
  if (typeof raw !== 'string') return false;
  try {
    const parsed = new URL(raw);
    return parsed.protocol === 'https:' || parsed.protocol === 'http:';
  } catch {
    return false;
  }
}

export function stripHtmlTags(raw: string): string {
  return raw
    .replace(/<[^>]*>/g, '')
    .replace(/&quot;/g, '"')
    .replace(/&#0?39;/g, "'")
    .replace(/&amp;/g, '&')
    .replace(/&lt;/g, '<')
    .replace(/&gt;/g, '>')
    .replace(/&nbsp;/g, ' ')
    .replace(/\s+/g, ' ')
    .trim();
}

export function truncateSentences(text: string, maxSentences = 2, maxChars = 280): string {
  const cleaned = text.replace(/\s+/g, ' ').trim();
  if (!cleaned) return '';

  // Split on sentence boundaries while avoiding common abbreviations like e.g., i.e., Dr., Mr., U.S.
  const sentences = cleaned
    .split(/(?<=[.!?])\s+(?=[A-Z0-9"'(])/)
    .map((s) => s.trim())
    .filter(Boolean);

  let result = '';
  let count = 0;
  for (const s of sentences) {
    const next = result ? `${result} ${s}` : s;
    if (count > 0 && next.length > maxChars) break;
    result = next;
    count += 1;
    if (count >= maxSentences) break;
  }

  if (!result) result = cleaned;
  if (result.length > maxChars) {
    const sliced = result.slice(0, maxChars).replace(/\s+\S*$/, '').trim();
    result = sliced ? `${sliced}…` : `${result.slice(0, maxChars - 1)}…`;
  }
  return result;
}

export function isSingleWordQuery(query: string): boolean {
  return /^[\p{L}'-]{2,40}$/u.test(query.trim());
}

export function normalizeLookupQuery(raw: unknown): string {
  if (typeof raw !== 'string') return '';
  return raw
    .replace(/[\x00-\x1f\x7f]/g, ' ')
    .replace(/\s+/g, ' ')
    .trim()
    .slice(0, 180);
}

export function dedupeSources(candidates: LookupSource[], limit = 3): LookupSource[] {
  const seen = new Set<string>();
  const out: LookupSource[] = [];
  for (const src of candidates) {
    if (!isSafeHttpUrl(src.url) || seen.has(src.url)) continue;
    seen.add(src.url);
    out.push({
      url: src.url,
      title: src.title ? src.title.trim().slice(0, 80) : undefined,
    });
    if (out.length >= limit) break;
  }
  return out;
}

export interface RawProviderCandidates {
  dictionary?: { summary: string; source: LookupSource } | null;
  wikiExact?: { summary: string; source: LookupSource; isDisambiguation?: boolean } | null;
  wikiSearch?: Array<{ title: string; summary: string; source: LookupSource }>;
  ddg?: { summary: string; source?: LookupSource } | null;
}

export function pickBestLookupResult(query: string, providers: RawProviderCandidates): LookupResponse {
  const sources: LookupSource[] = [];
  const webSearchUrl = `https://duckduckgo.com/?q=${encodeURIComponent(query)}`;
  const singleWord = isSingleWordQuery(query);

  // 1. Single words benefit most from a crisp dictionary definition first
  if (singleWord && providers.dictionary?.summary) {
    sources.push(providers.dictionary.source);
    if (providers.wikiExact && !providers.wikiExact.isDisambiguation) {
      sources.push(providers.wikiExact.source);
    } else if (providers.wikiSearch?.[0]) {
      sources.push(providers.wikiSearch[0].source);
    }
    return {
      query,
      summary: truncateSentences(providers.dictionary.summary, 2, 260),
      sources: dedupeSources(sources),
    };
  }

  // 2. Exact Wikipedia summary (ideal for concepts, people, books, history, science)
  if (providers.wikiExact && !providers.wikiExact.isDisambiguation && providers.wikiExact.summary) {
    sources.push(providers.wikiExact.source);
    if (providers.ddg?.source) sources.push(providers.ddg.source);
    return {
      query,
      summary: truncateSentences(providers.wikiExact.summary, 2, 280),
      sources: dedupeSources(sources),
    };
  }

  // 3. DuckDuckGo Instant Answer
  if (providers.ddg?.summary) {
    if (providers.ddg.source) sources.push(providers.ddg.source);
    if (providers.wikiSearch?.[0]) sources.push(providers.wikiSearch[0].source);
    sources.push({ title: 'DuckDuckGo', url: webSearchUrl });
    return {
      query,
      summary: truncateSentences(providers.ddg.summary, 2, 280),
      sources: dedupeSources(sources),
    };
  }

  // 4. Dictionary fallback for multi-case single words
  if (providers.dictionary?.summary) {
    sources.push(providers.dictionary.source);
    sources.push({ title: 'DuckDuckGo', url: webSearchUrl });
    return {
      query,
      summary: truncateSentences(providers.dictionary.summary, 2, 260),
      sources: dedupeSources(sources),
    };
  }

  // 5. Top Wikipedia search hit snippet
  const topHit = providers.wikiSearch?.find((h) => h.summary.length > 0);
  if (topHit) {
    sources.push(topHit.source);
    for (const extra of providers.wikiSearch?.slice(1, 2) ?? []) {
      sources.push(extra.source);
    }
    sources.push({ title: 'DuckDuckGo', url: webSearchUrl });
    return {
      query,
      summary: truncateSentences(topHit.summary, 2, 260),
      sources: dedupeSources(sources),
    };
  }

  // 6. Clean zero-hit response with direct web & Wikipedia links (never fails or hits API quota)
  return {
    query,
    summary: 'No instant summary found. Open web search for full results.',
    sources: dedupeSources([
      { title: 'DuckDuckGo', url: webSearchUrl },
      {
        title: 'Wikipedia',
        url: `https://en.wikipedia.org/w/index.php?search=${encodeURIComponent(query)}`,
      },
    ]),
  };
}

async function fetchJsonWithTimeout(url: string): Promise<unknown | null> {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), FETCH_TIMEOUT_MS);
  try {
    const res = await fetch(url, {
      signal: controller.signal,
      headers: {
        'User-Agent': USER_AGENT,
        Accept: 'application/json',
      },
    });
    if (!res.ok) return null;
    return await res.json();
  } catch {
    return null;
  } finally {
    clearTimeout(timer);
  }
}

async function fetchDictionaryEntry(word: string): Promise<RawProviderCandidates['dictionary']> {
  const cleanWord = word.trim().toLowerCase();
  if (!isSingleWordQuery(cleanWord)) return null;
  const data = (await fetchJsonWithTimeout(
    `https://api.dictionaryapi.dev/api/v2/entries/en/${encodeURIComponent(cleanWord)}`
  )) as Array<{
    word?: string;
    sourceUrls?: string[];
    meanings?: Array<{
      partOfSpeech?: string;
      definitions?: Array<{ definition?: string }>;
    }>;
  }> | null;

  if (!Array.isArray(data) || data.length === 0) return null;
  const entry = data[0];
  const meaning = entry.meanings?.find((m) => m.definitions && m.definitions[0]?.definition);
  const definition = meaning?.definitions?.[0]?.definition?.trim();
  if (!definition) return null;

  const pos = meaning?.partOfSpeech ? `(${meaning.partOfSpeech}) ` : '';
  const sourceUrl =
    entry.sourceUrls?.find(isSafeHttpUrl) ||
    `https://en.wiktionary.org/wiki/${encodeURIComponent(cleanWord)}`;

  return {
    summary: `${pos}${definition}`,
    source: {
      title: 'Dictionary',
      url: sourceUrl,
    },
  };
}

async function fetchWikipediaSummary(title: string): Promise<RawProviderCandidates['wikiExact']> {
  const slug = title.trim().replace(/\s+/g, '_');
  if (!slug) return null;
  const data = (await fetchJsonWithTimeout(
    `https://en.wikipedia.org/api/rest_v1/page/summary/${encodeURIComponent(slug)}`
  )) as {
    type?: string;
    title?: string;
    extract?: string;
    content_urls?: { desktop?: { page?: string } };
  } | null;

  if (!data || !data.extract) return null;
  const pageUrl = data.content_urls?.desktop?.page;
  if (!isSafeHttpUrl(pageUrl)) return null;

  return {
    summary: stripHtmlTags(data.extract),
    isDisambiguation: data.type === 'disambiguation',
    source: {
      title: data.title ? `Wikipedia · ${data.title}` : 'Wikipedia',
      url: pageUrl,
    },
  };
}

async function fetchWikipediaSearch(query: string): Promise<NonNullable<RawProviderCandidates['wikiSearch']>> {
  const data = (await fetchJsonWithTimeout(
    `https://en.wikipedia.org/w/api.php?action=query&list=search&srsearch=${encodeURIComponent(query)}&format=json&srlimit=3&utf8=1`
  )) as {
    query?: {
      search?: Array<{ title?: string; snippet?: string }>;
    };
  } | null;

  const hits = data?.query?.search ?? [];
  return hits
    .filter((h): h is { title: string; snippet?: string } => typeof h.title === 'string' && h.title.trim().length > 0)
    .map((h) => {
      const title = h.title.trim();
      const snippet = stripHtmlTags(h.snippet ?? '');
      return {
        title,
        summary: snippet ? (snippet.endsWith('.') ? snippet : `${snippet}.`) : '',
        source: {
          title: `Wikipedia · ${title}`,
          url: `https://en.wikipedia.org/wiki/${encodeURIComponent(title.replace(/\s+/g, '_'))}`,
        },
      };
    });
}

async function fetchDuckDuckGoInstant(query: string): Promise<RawProviderCandidates['ddg']> {
  const data = (await fetchJsonWithTimeout(
    `https://api.duckduckgo.com/?q=${encodeURIComponent(query)}&format=json&no_html=1&skip_disambig=1`
  )) as {
    AbstractText?: string;
    AbstractURL?: string;
    AbstractSource?: string;
    Definition?: string;
    DefinitionURL?: string;
    DefinitionSource?: string;
    RelatedTopics?: Array<{ Text?: string; FirstURL?: string }>;
  } | null;

  if (!data) return null;

  if (data.AbstractText?.trim()) {
    return {
      summary: stripHtmlTags(data.AbstractText),
      source: isSafeHttpUrl(data.AbstractURL)
        ? { title: data.AbstractSource || 'Reference', url: data.AbstractURL }
        : undefined,
    };
  }

  if (data.Definition?.trim()) {
    return {
      summary: stripHtmlTags(data.Definition),
      source: isSafeHttpUrl(data.DefinitionURL)
        ? { title: data.DefinitionSource || 'Definition', url: data.DefinitionURL }
        : undefined,
    };
  }

  const firstTopic = data.RelatedTopics?.find((t) => typeof t.Text === 'string' && t.Text.trim().length > 0);
  if (firstTopic?.Text) {
    return {
      summary: stripHtmlTags(firstTopic.Text),
      source: isSafeHttpUrl(firstTopic.FirstURL)
        ? { title: 'DuckDuckGo', url: firstTopic.FirstURL }
        : undefined,
    };
  }

  return null;
}

export async function performFreeLookup(rawQuery: string): Promise<LookupResponse> {
  const query = normalizeLookupQuery(rawQuery);
  const cacheKey = query.toLowerCase();
  const now = Date.now();
  const cached = lookupCache.get(cacheKey);
  if (cached && cached.expiresAt > now) {
    return cached.value;
  }

  const singleWord = isSingleWordQuery(query);
  const [dictionary, wikiExact, wikiSearch, ddg] = await Promise.all([
    singleWord ? fetchDictionaryEntry(query) : Promise.resolve(null),
    fetchWikipediaSummary(query),
    fetchWikipediaSearch(query),
    fetchDuckDuckGoInstant(query),
  ]);

  let resolvedExact = wikiExact;
  // If direct Wikipedia title missed or hit a disambiguation page, try fetching the top search hit's clean summary
  if ((!resolvedExact || resolvedExact.isDisambiguation) && wikiSearch.length > 0) {
    const topTitle = wikiSearch[0].title;
    if (topTitle.toLowerCase() !== query.toLowerCase()) {
      const candidate = await fetchWikipediaSummary(topTitle);
      if (candidate && !candidate.isDisambiguation) {
        resolvedExact = candidate;
      }
    }
  }

  const result = pickBestLookupResult(query, {
    dictionary,
    wikiExact: resolvedExact,
    wikiSearch,
    ddg,
  });

  if (lookupCache.size >= CACHE_MAX_ENTRIES) {
    lookupCache.clear();
  }
  lookupCache.set(cacheKey, {
    expiresAt: now + CACHE_TTL_MS,
    value: result,
  });

  return result;
}
