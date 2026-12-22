import * as pdfjsLib from 'pdfjs-dist';
import pdfWorkerUrl from 'pdfjs-dist/build/pdf.worker.min.mjs?url';
import type { PDFDocumentProxy } from 'pdfjs-dist';
import type { OutlineItem, ReflowBlock } from '../types';
import { deriveBookTitle, extractPageReflowBlocks } from './readerMath';

pdfjsLib.GlobalWorkerOptions.workerSrc = pdfWorkerUrl;

export interface ParsedPdfMetadata {
  pageCount: number;
  title: string;
  author?: string;
  coverDataUrl?: string;
}

export async function openPdfDocument(bytes: Uint8Array): Promise<PDFDocumentProxy> {
  // Always clone buffer because pdf.js transfers it to the worker
  const copy = bytes.slice();
  const loadingTask = pdfjsLib.getDocument({
    data: copy,
    useSystemFonts: true,
  });
  return loadingTask.promise;
}

export async function inspectPdf(bytes: Uint8Array, fileName: string): Promise<ParsedPdfMetadata> {
  const doc = await openPdfDocument(bytes);
  try {
    const meta = await doc.getMetadata().catch(() => null);
    const info = (meta?.info ?? {}) as Record<string, unknown>;
    const rawTitle = typeof info.Title === 'string' ? info.Title : undefined;
    const rawAuthor = typeof info.Author === 'string' ? info.Author.trim() : undefined;
    const title = deriveBookTitle(fileName, rawTitle);

    let coverDataUrl: string | undefined;
    try {
      const page = await doc.getPage(1);
      const baseViewport = page.getViewport({ scale: 1 });
      const scale = Math.min(360 / baseViewport.width, 480 / baseViewport.height);
      const viewport = page.getViewport({ scale: Math.max(0.2, scale) });
      const canvas = document.createElement('canvas');
      canvas.width = Math.ceil(viewport.width);
      canvas.height = Math.ceil(viewport.height);
      const ctx = canvas.getContext('2d');
      if (ctx) {
        ctx.fillStyle = '#ffffff';
        ctx.fillRect(0, 0, canvas.width, canvas.height);
        await page.render({ canvas, canvasContext: ctx, viewport }).promise;
        coverDataUrl = canvas.toDataURL('image/jpeg', 0.8);
      }
      page.cleanup();
    } catch {
      coverDataUrl = undefined;
    }

    return {
      pageCount: doc.numPages,
      title,
      author: rawAuthor || undefined,
      coverDataUrl,
    };
  } finally {
    await doc.loadingTask.destroy().catch(() => undefined);
  }
}

export async function extractPdfOutline(doc: PDFDocumentProxy): Promise<OutlineItem[]> {
  try {
    const raw = await doc.getOutline();
    if (!raw || raw.length === 0) return [];
    const items: OutlineItem[] = [];

    const walk = async (nodes: typeof raw, level: number) => {
      for (const node of nodes) {
        if (items.length >= 200) break;
        let pageNumber: number | null = null;
        try {
          let dest = node.dest;
          if (typeof dest === 'string') {
            dest = await doc.getDestination(dest);
          }
          if (Array.isArray(dest) && dest[0]) {
            const pageIdx = await doc.getPageIndex(dest[0] as Parameters<PDFDocumentProxy['getPageIndex']>[0]);
            pageNumber = pageIdx + 1;
          }
        } catch {
          pageNumber = null;
        }
        if (pageNumber !== null && node.title?.trim()) {
          items.push({ title: node.title.trim(), page: pageNumber, level });
        }
        if (node.items && node.items.length > 0) {
          await walk(node.items, level + 1);
        }
      }
    };

    await walk(raw, 0);
    return items;
  } catch {
    return [];
  }
}

export async function extractPageBlocksFromDoc(doc: PDFDocumentProxy, pageNumber: number): Promise<ReflowBlock[]> {
  const page = await doc.getPage(pageNumber);
  try {
    const textContent = await page.getTextContent();
    const rawItems = textContent.items
      .filter((item): item is Extract<typeof item, { str: string }> => 'str' in item)
      .map((item) => {
        const transform = item.transform as number[];
        return {
          str: item.str,
          x: transform[4] ?? 0,
          y: transform[5] ?? 0,
          height: item.height || Math.abs(transform[3] ?? 0) || Math.abs(transform[0] ?? 0) || 12,
          hasEOL: Boolean(item.hasEOL),
        };
      });
    return extractPageReflowBlocks(rawItems, pageNumber);
  } finally {
    page.cleanup();
  }
}

export async function renderPageThumbnail(
  doc: PDFDocumentProxy,
  pageNumber: number,
  targetWidth = 148
): Promise<string | null> {
  try {
    const page = await doc.getPage(pageNumber);
    try {
      const baseViewport = page.getViewport({ scale: 1 });
      const scale = Math.max(0.12, targetWidth / Math.max(1, baseViewport.width));
      const viewport = page.getViewport({ scale });
      const canvas = document.createElement('canvas');
      canvas.width = Math.max(1, Math.ceil(viewport.width));
      canvas.height = Math.max(1, Math.ceil(viewport.height));
      const ctx = canvas.getContext('2d');
      if (!ctx) return null;
      ctx.fillStyle = '#ffffff';
      ctx.fillRect(0, 0, canvas.width, canvas.height);
      await page.render({ canvas, canvasContext: ctx, viewport }).promise;
      return canvas.toDataURL('image/jpeg', 0.72);
    } finally {
      page.cleanup();
    }
  } catch {
    return null;
  }
}
