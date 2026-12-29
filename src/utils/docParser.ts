import type { BookFileType, InlineSpan, OutlineItem, ReflowBlock } from '../types';

export interface ParsedDocumentResult {
  title: string;
  author?: string;
  blocks: ReflowBlock[];
  outline: OutlineItem[];
  estimatedPages: number;
}

export function detectFileType(fileName: string, mimeType?: string): BookFileType | null {
  const lower = fileName.toLowerCase();
  const mime = (mimeType || '').toLowerCase();
  if (lower.endsWith('.pdf') || mime === 'application/pdf') return 'pdf';
  if (
    lower.endsWith('.md') ||
    lower.endsWith('.markdown') ||
    lower.endsWith('.mdown') ||
    lower.endsWith('.mkd') ||
    lower.endsWith('.txt') ||
    mime === 'text/markdown' ||
    mime === 'text/x-markdown' ||
    mime === 'text/plain'
  ) {
    return 'md';
  }
  if (
    lower.endsWith('.docx') ||
    mime === 'application/vnd.openxmlformats-officedocument.wordprocessingml.document'
  ) {
    return 'docx';
  }
  return null;
}

function cleanFileTitle(fileName: string): string {
  return fileName
    .replace(/\.(pdf|md|markdown|mdown|mkd|txt|docx)$/i, '')
    .replace(/[_-]+/g, ' ')
    .replace(/\s+/g, ' ')
    .trim() || 'Untitled';
}

function estimatePageCount(blocks: ReflowBlock[]): number {
  const totalChars = blocks.reduce((sum, b) => {
    if (b.kind === 'table' && b.rows) {
      return sum + b.rows.flat().join(' ').length;
    }
    return sum + b.text.length;
  }, 0);
  // Rough ~1,400 chars per mobile reading screen
  return Math.max(1, Math.ceil(totalChars / 1400));
}

function buildOutlineAndAssignPages(blocks: ReflowBlock[]): {
  outline: OutlineItem[];
  estimatedPages: number;
} {
  const outline: OutlineItem[] = [];
  let chars = 0;
  for (const b of blocks) {
    const page = Math.max(1, Math.floor(chars / 1400) + 1);
    b.sourcePage = page;
    if (b.kind === 'heading' && b.text.trim()) {
      outline.push({
        title: b.text.trim().slice(0, 120),
        page,
        level: Math.max(0, (b.level ?? 1) - 1),
      });
    }
    chars += b.kind === 'table' && b.rows ? b.rows.flat().join(' ').length : b.text.length + 40;
  }
  return {
    outline,
    estimatedPages: Math.max(1, Math.floor(chars / 1400) + 1),
  };
}

// --- Inline Markdown tokenizer ---

function parseInlineMarkdown(input: string): InlineSpan[] {
  const spans: InlineSpan[] = [];
  const regex =
    /(`[^`]+`)|(\*\*\*[^*]+\*\*\*)|(\*\*[^*]+\*\*)|(__[^_]+__)|(\*[^*\n]+\*)|(_[^_\n]+_)|(~~[^~]+~~)|(\[([^\]]+)\]\((https?:\/\/[^\s)]+)\))/g;
  let last = 0;
  let m: RegExpExecArray | null;
  while ((m = regex.exec(input)) !== null) {
    if (m.index > last) {
      spans.push({ text: input.slice(last, m.index) });
    }
    if (m[1]) {
      spans.push({ text: m[1].slice(1, -1), code: true });
    } else if (m[2]) {
      spans.push({ text: m[2].slice(3, -3), bold: true, italic: true });
    } else if (m[3]) {
      spans.push({ text: m[3].slice(2, -2), bold: true });
    } else if (m[4]) {
      spans.push({ text: m[4].slice(2, -2), bold: true });
    } else if (m[5]) {
      spans.push({ text: m[5].slice(1, -1), italic: true });
    } else if (m[6]) {
      spans.push({ text: m[6].slice(1, -1), italic: true });
    } else if (m[7]) {
      spans.push({ text: m[7].slice(2, -2), strike: true });
    } else if (m[8]) {
      spans.push({ text: m[9], href: m[10] });
    }
    last = regex.lastIndex;
  }
  if (last < input.length) {
    spans.push({ text: input.slice(last) });
  }
  return spans.length > 0 ? spans : [{ text: input }];
}

function stripInlineMarkdown(input: string): string {
  return parseInlineMarkdown(input)
    .map((s) => s.text)
    .join('');
}

// --- Markdown parser ---

export function parseMarkdown(bytes: Uint8Array, fileName: string): ParsedDocumentResult {
  const raw = new TextDecoder('utf-8', { fatal: false }).decode(bytes).replace(/\r\n?/g, '\n');
  const lines = raw.split('\n');
  const blocks: ReflowBlock[] = [];
  let title: string | null = null;

  let i = 0;
  // Skip YAML frontmatter if present
  if (lines[0]?.trim() === '---') {
    let fmEnd = -1;
    for (let j = 1; j < Math.min(lines.length, 60); j++) {
      if (lines[j].trim() === '---') {
        fmEnd = j;
        break;
      }
      const tm = lines[j].match(/^title:\s*["']?(.+?)["']?\s*$/i);
      if (tm) title = tm[1].trim();
    }
    if (fmEnd !== -1) i = fmEnd + 1;
  }

  let paragraphBuf: string[] = [];
  const flushParagraph = () => {
    if (paragraphBuf.length === 0) return;
    const joined = paragraphBuf.join(' ').replace(/\s+/g, ' ').trim();
    paragraphBuf = [];
    if (!joined) return;
    const spans = parseInlineMarkdown(joined);
    blocks.push({
      kind: 'paragraph',
      text: spans.map((s) => s.text).join(''),
      spans,
      sourcePage: 1,
    });
  };

  while (i < lines.length) {
    const line = lines[i];
    const trimmed = line.trim();

    // Blank line
    if (!trimmed) {
      flushParagraph();
      i += 1;
      continue;
    }

    // Fenced code block
    if (/^(```|~~~)/.test(trimmed)) {
      flushParagraph();
      const fence = trimmed.slice(0, 3);
      i += 1;
      const codeLines: string[] = [];
      while (i < lines.length && !lines[i].trim().startsWith(fence)) {
        codeLines.push(lines[i]);
        i += 1;
      }
      i += 1;
      blocks.push({
        kind: 'code',
        text: codeLines.join('\n'),
        sourcePage: 1,
      });
      continue;
    }

    // Horizontal rule
    if (/^(\*\s*\*\s*\*|-\s*-\s*-|_\s*_\s*_)\s*$/.test(trimmed)) {
      flushParagraph();
      blocks.push({ kind: 'hr', text: '', sourcePage: 1 });
      i += 1;
      continue;
    }

    // ATX Heading (# .. ######)
    const hm = trimmed.match(/^(#{1,6})\s+(.+?)\s*#*\s*$/);
    if (hm) {
      flushParagraph();
      const level = hm[1].length;
      const spans = parseInlineMarkdown(hm[2]);
      const plain = spans.map((s) => s.text).join('');
      if (!title && level === 1) title = plain;
      blocks.push({
        kind: 'heading',
        level,
        text: plain,
        spans,
        sourcePage: 1,
      });
      i += 1;
      continue;
    }

    // GFM Table
    if (
      trimmed.includes('|') &&
      i + 1 < lines.length &&
      /^\|?[\s:|-]+\|[\s:|-]*$/.test(lines[i + 1].trim())
    ) {
      flushParagraph();
      const parseRow = (rowLine: string) =>
        rowLine
          .trim()
          .replace(/^\|/, '')
          .replace(/\|$/, '')
          .split('|')
          .map((c) => stripInlineMarkdown(c.trim()));
      const rows: string[][] = [parseRow(trimmed)];
      i += 2; // skip separator row
      while (i < lines.length && lines[i].trim().includes('|')) {
        rows.push(parseRow(lines[i]));
        i += 1;
      }
      blocks.push({
        kind: 'table',
        text: rows.map((r) => r.join(' · ')).join('\n'),
        rows,
        sourcePage: 1,
      });
      continue;
    }

    // Blockquote
    if (trimmed.startsWith('>')) {
      flushParagraph();
      const qLines: string[] = [];
      while (i < lines.length && lines[i].trim().startsWith('>')) {
        qLines.push(lines[i].trim().replace(/^>\s?/, ''));
        i += 1;
      }
      const joined = qLines.join(' ').replace(/\s+/g, ' ').trim();
      const spans = parseInlineMarkdown(joined);
      blocks.push({
        kind: 'quote',
        text: spans.map((s) => s.text).join(''),
        spans,
        sourcePage: 1,
      });
      continue;
    }

    // Unordered list item
    const ulm = trimmed.match(/^[-*+]\s+(.+)$/);
    if (ulm) {
      flushParagraph();
      const spans = parseInlineMarkdown(ulm[1]);
      blocks.push({
        kind: 'list-item',
        ordered: false,
        text: spans.map((s) => s.text).join(''),
        spans,
        sourcePage: 1,
      });
      i += 1;
      continue;
    }

    // Ordered list item
    const olm = trimmed.match(/^(\d+)[.)]\s+(.+)$/);
    if (olm) {
      flushParagraph();
      const spans = parseInlineMarkdown(olm[2]);
      blocks.push({
        kind: 'list-item',
        ordered: true,
        listIndex: Number(olm[1]),
        text: spans.map((s) => s.text).join(''),
        spans,
        sourcePage: 1,
      });
      i += 1;
      continue;
    }

    paragraphBuf.push(trimmed);
    i += 1;
  }

  flushParagraph();
  const { outline, estimatedPages } = buildOutlineAndAssignPages(blocks);
  return {
    title: title || cleanFileTitle(fileName),
    blocks,
    outline,
    estimatedPages: Math.max(estimatedPages, estimatePageCount(blocks)),
  };
}

// --- Zero-dependency ZIP reader for DOCX (using native DecompressionStream) ---

async function inflateRaw(compressed: Uint8Array): Promise<Uint8Array> {
  if (typeof DecompressionStream === 'undefined') {
    throw new Error('This device WebView does not support DOCX decompression.');
  }
  const ds = new DecompressionStream('deflate-raw');
  const writer = ds.writable.getWriter();
  const copy = compressed.slice();
  void writer.write(copy);
  void writer.close();
  const res = new Response(ds.readable);
  const buf = await res.arrayBuffer();
  return new Uint8Array(buf);
}

async function readZipEntries(
  zipBytes: Uint8Array,
  wantedNames: Set<string>
): Promise<Map<string, Uint8Array>> {
  const view = new DataView(zipBytes.buffer, zipBytes.byteOffset, zipBytes.byteLength);
  const decoder = new TextDecoder('utf-8');
  const found = new Map<string, Uint8Array>();

  // Locate End of Central Directory (EOCD) record near end of file
  let eocdOffset = -1;
  const searchStart = Math.max(0, zipBytes.byteLength - 65557);
  for (let p = zipBytes.byteLength - 22; p >= searchStart; p--) {
    if (view.getUint32(p, true) === 0x06054b50) {
      eocdOffset = p;
      break;
    }
  }
  if (eocdOffset === -1) {
    throw new Error('This file does not appear to be a valid DOCX document.');
  }

  const totalEntries = view.getUint16(eocdOffset + 10, true);
  let cdOffset = view.getUint32(eocdOffset + 16, true);

  for (let e = 0; e < totalEntries && cdOffset + 46 <= zipBytes.byteLength; e++) {
    if (view.getUint32(cdOffset, true) !== 0x02014b50) break;
    const method = view.getUint16(cdOffset + 10, true);
    const compressedSize = view.getUint32(cdOffset + 20, true);
    const nameLen = view.getUint16(cdOffset + 28, true);
    const extraLen = view.getUint16(cdOffset + 30, true);
    const commentLen = view.getUint16(cdOffset + 32, true);
    const localHeaderOffset = view.getUint32(cdOffset + 42, true);
    const name = decoder.decode(zipBytes.subarray(cdOffset + 46, cdOffset + 46 + nameLen));
    cdOffset += 46 + nameLen + extraLen + commentLen;

    if (!wantedNames.has(name)) continue;
    if (localHeaderOffset + 30 > zipBytes.byteLength) continue;
    if (view.getUint32(localHeaderOffset, true) !== 0x04034b50) continue;
    const lhNameLen = view.getUint16(localHeaderOffset + 26, true);
    const lhExtraLen = view.getUint16(localHeaderOffset + 28, true);
    const dataStart = localHeaderOffset + 30 + lhNameLen + lhExtraLen;
    const rawSlice = zipBytes.subarray(dataStart, dataStart + compressedSize);

    if (method === 0) {
      found.set(name, rawSlice.slice());
    } else if (method === 8) {
      found.set(name, await inflateRaw(rawSlice));
    }
  }

  return found;
}

function getDirectChildren(el: Element, localName: string): Element[] {
  const out: Element[] = [];
  for (let i = 0; i < el.children.length; i++) {
    if (el.children[i].localName === localName) out.push(el.children[i]);
  }
  return out;
}

function getFirstChild(el: Element, localName: string): Element | null {
  for (let i = 0; i < el.children.length; i++) {
    if (el.children[i].localName === localName) return el.children[i];
  }
  return null;
}

function parseDocxParagraph(p: Element): ReflowBlock | null {
  const pPr = getFirstChild(p, 'pPr');
  let styleVal = '';
  let isList = false;
  if (pPr) {
    const pStyle = getFirstChild(pPr, 'pStyle');
    if (pStyle) {
      styleVal =
        pStyle.getAttribute('w:val') ||
        pStyle.getAttribute('val') ||
        '';
    }
    if (getFirstChild(pPr, 'numPr')) {
      isList = true;
    }
  }

  const spans: InlineSpan[] = [];
  const appendText = (text: string, fmt: Omit<InlineSpan, 'text'>) => {
    if (!text) return;
    const prev = spans[spans.length - 1];
    if (
      prev &&
      Boolean(prev.bold) === Boolean(fmt.bold) &&
      Boolean(prev.italic) === Boolean(fmt.italic) &&
      Boolean(prev.underline) === Boolean(fmt.underline) &&
      Boolean(prev.strike) === Boolean(fmt.strike) &&
      !prev.href &&
      !fmt.href
    ) {
      prev.text += text;
    } else {
      spans.push({ text, ...fmt });
    }
  };

  const readRun = (r: Element) => {
    const rPr = getFirstChild(r, 'rPr');
    let bold = false;
    let italic = false;
    let underline = false;
    let strike = false;
    if (rPr) {
      const bEl = getFirstChild(rPr, 'b');
      if (bEl && bEl.getAttribute('w:val') !== '0' && bEl.getAttribute('w:val') !== 'false') {
        bold = true;
      }
      const iEl = getFirstChild(rPr, 'i');
      if (iEl && iEl.getAttribute('w:val') !== '0' && iEl.getAttribute('w:val') !== 'false') {
        italic = true;
      }
      const uEl = getFirstChild(rPr, 'u');
      if (uEl && uEl.getAttribute('w:val') !== 'none') {
        underline = true;
      }
      const sEl = getFirstChild(rPr, 'strike');
      if (sEl && sEl.getAttribute('w:val') !== '0' && sEl.getAttribute('w:val') !== 'false') {
        strike = true;
      }
    }
    const fmt = { bold, italic, underline, strike };
    for (let i = 0; i < r.children.length; i++) {
      const c = r.children[i];
      if (c.localName === 't') {
        appendText(c.textContent || '', fmt);
      } else if (c.localName === 'tab') {
        appendText('  ', fmt);
      } else if (c.localName === 'br') {
        appendText('\n', fmt);
      }
    }
  };

  for (let i = 0; i < p.children.length; i++) {
    const child = p.children[i];
    if (child.localName === 'r') {
      readRun(child);
    } else if (child.localName === 'hyperlink') {
      for (const hr of getDirectChildren(child, 'r')) {
        readRun(hr);
      }
    }
  }

  const fullText = spans.map((s) => s.text).join('').trim();
  if (!fullText) return null;

  const lowerStyle = styleVal.toLowerCase();
  const headingMatch = lowerStyle.match(/^heading\s*(\d)$/);
  if (headingMatch) {
    return {
      kind: 'heading',
      level: Number(headingMatch[1]),
      text: fullText,
      spans,
      sourcePage: 1,
    };
  }
  if (lowerStyle === 'title') {
    return { kind: 'heading', level: 1, text: fullText, spans, sourcePage: 1 };
  }
  if (lowerStyle === 'subtitle') {
    return { kind: 'heading', level: 2, text: fullText, spans, sourcePage: 1 };
  }
  if (lowerStyle.includes('quote')) {
    return { kind: 'quote', text: fullText, spans, sourcePage: 1 };
  }
  if (isList || lowerStyle.includes('list')) {
    return { kind: 'list-item', ordered: false, text: fullText, spans, sourcePage: 1 };
  }
  return { kind: 'paragraph', text: fullText, spans, sourcePage: 1 };
}

export async function parseDocx(bytes: Uint8Array, fileName: string): Promise<ParsedDocumentResult> {
  const entries = await readZipEntries(bytes, new Set(['word/document.xml', 'docProps/core.xml']));
  const docXmlBytes = entries.get('word/document.xml');
  if (!docXmlBytes) {
    throw new Error('Could not find document body inside this DOCX file.');
  }

  const decoder = new TextDecoder('utf-8');
  const parser = new DOMParser();

  let title: string | undefined;
  let author: string | undefined;
  const coreBytes = entries.get('docProps/core.xml');
  if (coreBytes) {
    try {
      const coreDoc = parser.parseFromString(decoder.decode(coreBytes), 'application/xml');
      const t = coreDoc.getElementsByTagNameNS('*', 'title')[0]?.textContent?.trim();
      const a = coreDoc.getElementsByTagNameNS('*', 'creator')[0]?.textContent?.trim();
      if (t) title = t;
      if (a) author = a;
    } catch {
      // Ignore metadata parse errors
    }
  }

  const xmlDoc = parser.parseFromString(decoder.decode(docXmlBytes), 'application/xml');
  const body = xmlDoc.getElementsByTagNameNS('*', 'body')[0];
  if (!body) {
    throw new Error('This DOCX document appears to be empty.');
  }

  const blocks: ReflowBlock[] = [];
  for (let i = 0; i < body.children.length; i++) {
    const child = body.children[i];
    if (child.localName === 'p') {
      const block = parseDocxParagraph(child);
      if (block) blocks.push(block);
    } else if (child.localName === 'tbl') {
      const rows: string[][] = [];
      for (const tr of getDirectChildren(child, 'tr')) {
        const cells = getDirectChildren(tr, 'tc').map((tc) =>
          getDirectChildren(tc, 'p')
            .map((p) => parseDocxParagraph(p)?.text || '')
            .filter(Boolean)
            .join(' ')
            .trim()
        );
        if (cells.some(Boolean)) rows.push(cells);
      }
      if (rows.length > 0) {
        blocks.push({
          kind: 'table',
          text: rows.map((r) => r.join(' · ')).join('\n'),
          rows,
          sourcePage: 1,
        });
      }
    }
  }

  if (!title) {
    const firstHeading = blocks.find((b) => b.kind === 'heading');
    if (firstHeading) title = firstHeading.text.slice(0, 120);
  }

  const { outline, estimatedPages } = buildOutlineAndAssignPages(blocks);
  return {
    title: title || cleanFileTitle(fileName),
    author,
    blocks,
    outline,
    estimatedPages,
  };
}

export async function parseDocumentBytes(
  fileType: Exclude<BookFileType, 'pdf'>,
  bytes: Uint8Array,
  fileName: string
): Promise<ParsedDocumentResult> {
  if (fileType === 'md') {
    return parseMarkdown(bytes, fileName);
  }
  return parseDocx(bytes, fileName);
}
