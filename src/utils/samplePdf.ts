import { ART_OF_WAR_CHAPTERS } from './artOfWarBook';

/**
 * Minimal pure-TypeScript PDF 1.4 generator for bundled sample books.
 * Produces real, standards-compliant multi-page PDF binaries parsed directly
 * through pdfjs-dist so samples exercise the exact same rendering, dark-mode
 * tone mapping, outline, and text-reflow pipelines as user-uploaded PDFs.
 */

export interface SamplePageContent {
  heading?: string;
  subheading?: string;
  paragraphs: string[];
}

export interface SampleBookSpec {
  key: string;
  title: string;
  author: string;
  fileName: string;
  pages: SamplePageContent[];
  outline?: Array<{ title: string; pageIndex: number }>;
}

function escapePdfString(input: string): string {
  return input
    .replace(/\\/g, '\\\\')
    .replace(/\(/g, '\\(')
    .replace(/\)/g, '\\)')
    .replace(/[\u2018\u2019]/g, "'")
    .replace(/[\u201C\u201D]/g, '"')
    .replace(/[\u2013\u2014]/g, '--')
    .replace(/\u2026/g, '...')
    .replace(/[^\x20-\x7E]/g, '');
}

function wrapText(text: string, maxChars: number): string[] {
  const words = text.trim().split(/\s+/);
  const lines: string[] = [];
  let line = '';
  for (const word of words) {
    if (!line) {
      line = word;
    } else if (line.length + 1 + word.length <= maxChars) {
      line += ` ${word}`;
    } else {
      lines.push(line);
      line = word;
    }
  }
  if (line) lines.push(line);
  return lines;
}

function paginateChapters(
  chapters: Array<{ heading: string; paragraphs: string[] }>,
  titlePageParagraphs: string[]
): { pages: SamplePageContent[]; outline: Array<{ title: string; pageIndex: number }> } {
  const pages: SamplePageContent[] = [{ paragraphs: titlePageParagraphs }];
  const outline: Array<{ title: string; pageIndex: number }> = [{ title: 'Title Page', pageIndex: 0 }];

  const minY = 72;
  const startY = 612 - 76;
  const maxChars = 50;
  const lineStep = 16.5;
  const paraGap = 10;

  for (const chapter of chapters) {
    outline.push({ title: chapter.heading, pageIndex: pages.length });
    let currentParas: string[] = [];
    let currentHeading: string | undefined = chapter.heading;
    let y = startY - 26;

    for (const rawPara of chapter.paragraphs) {
      const wrapped = wrapText(rawPara, maxChars);
      const needed = wrapped.length * lineStep + paraGap;
      if (currentParas.length > 0 && y - needed < minY) {
        pages.push({ heading: currentHeading, paragraphs: currentParas });
        currentHeading = undefined;
        currentParas = [];
        y = startY;
      }
      // If a single long paragraph exceeds the whole page, split cleanly by wrapped lines
      if (wrapped.length * lineStep > startY - minY - 30) {
        let idx = 0;
        while (idx < wrapped.length) {
          const roomLines = Math.max(1, Math.floor((y - minY) / lineStep));
          const slice = wrapped.slice(idx, idx + roomLines);
          currentParas.push(slice.join(' '));
          idx += slice.length;
          y -= slice.length * lineStep + paraGap;
          if (idx < wrapped.length) {
            pages.push({ heading: currentHeading, paragraphs: currentParas });
            currentHeading = undefined;
            currentParas = [];
            y = startY;
          }
        }
      } else {
        currentParas.push(rawPara);
        y -= needed;
      }
    }

    if (currentParas.length > 0) {
      pages.push({ heading: currentHeading, paragraphs: currentParas });
    }
  }

  return { pages, outline };
}

export function buildPdfBytes(spec: SampleBookSpec): Uint8Array {
  // Standard trade paperback ratio (5.5 x 8.5 in => 396 x 612 pt)
  const pageWidth = 396;
  const pageHeight = 612;
  const marginX = 52;
  const startY = pageHeight - 76;

  // Object allocation:
  // 1: Catalog
  // 2: Pages
  // 3: Font Regular (Times-Roman)
  // 4: Font Bold (Times-Bold)
  // 5: Font Italic (Times-Italic)
  // 6: Info
  // 7..(6 + 2*N): for each page i -> (pageObj, contentObj)
  const numPages = spec.pages.length;
  const pageObjNums: number[] = [];
  const objects: Array<{ id: number; body: string }> = [];

  for (let i = 0; i < numPages; i++) {
    const pageId = 7 + i * 2;
    const contentId = pageId + 1;
    pageObjNums.push(pageId);

    const page = spec.pages[i];
    const commands: string[] = [];
    // Crisp white paper background so night-mode conversion demonstrates clearly
    commands.push(`1 1 1 rg 0 0 ${pageWidth} ${pageHeight} re f`);
    commands.push('0 0 0 rg');

    let y = startY;

    if (i === 0) {
      // Quiet book title page
      y = 390;
      commands.push(`BT /F2 22 Tf ${marginX} ${y} Td (${escapePdfString(spec.title)}) Tj ET`);
      y -= 28;
      commands.push(`BT /F3 12 Tf ${marginX} ${y} Td (${escapePdfString(spec.author)}) Tj ET`);
      y -= 44;
      commands.push(`0.6 0.6 0.6 RG 0.5 w ${marginX} ${y} m ${pageWidth - marginX} ${y} l S`);
      y -= 28;
      commands.push('0 0 0 rg');
      for (const p of page.paragraphs) {
        for (const ln of wrapText(p, 48)) {
          if (y < 76) break;
          commands.push(`BT /F1 10.5 Tf ${marginX} ${y} Td (${escapePdfString(ln)}) Tj ET`);
          y -= 17;
        }
        y -= 10;
      }
    } else {
      if (page.heading) {
        commands.push(`BT /F2 14 Tf ${marginX} ${y} Td (${escapePdfString(page.heading)}) Tj ET`);
        y -= 26;
      }
      if (page.subheading) {
        commands.push(`BT /F3 10.5 Tf ${marginX} ${y} Td (${escapePdfString(page.subheading)}) Tj ET`);
        y -= 22;
      }
      for (const p of page.paragraphs) {
        for (const ln of wrapText(p, 50)) {
          if (y < 72) break;
          commands.push(`BT /F1 10.5 Tf ${marginX} ${y} Td (${escapePdfString(ln)}) Tj ET`);
          y -= 16.5;
        }
        y -= 10;
      }
      // Subtle centered page numeral at footer
      const pageLabel = String(i + 1);
      const labelX = Math.round(pageWidth / 2 - pageLabel.length * 2.5);
      commands.push(`BT /F1 9 Tf ${labelX} 36 Td (${pageLabel}) Tj ET`);
    }

    const stream = commands.join('\n');
    objects.push({
      id: pageId,
      body: `<< /Type /Page /Parent 2 0 R /MediaBox [0 0 ${pageWidth} ${pageHeight}] /Resources << /Font << /F1 3 0 R /F2 4 0 R /F3 5 0 R >> >> /Contents ${contentId} 0 R >>`,
    });
    objects.push({
      id: contentId,
      body: `<< /Length ${stream.length} >>\nstream\n${stream}\nendstream`,
    });
  }

  // Optional outline objects
  let outlinesRef = '';
  if (spec.outline && spec.outline.length > 0) {
    const outlineRootId = 7 + numPages * 2;
    const itemIds = spec.outline.map((_, idx) => outlineRootId + 1 + idx);
    outlinesRef = ` /Outlines ${outlineRootId} 0 R`;
    objects.push({
      id: outlineRootId,
      body: `<< /Type /Outlines /First ${itemIds[0]} 0 R /Last ${itemIds[itemIds.length - 1]} 0 R /Count ${itemIds.length} >>`,
    });
    spec.outline.forEach((entry, idx) => {
      const targetPageObj = pageObjNums[Math.min(Math.max(0, entry.pageIndex), pageObjNums.length - 1)];
      const prev = idx > 0 ? ` /Prev ${itemIds[idx - 1]} 0 R` : '';
      const next = idx < itemIds.length - 1 ? ` /Next ${itemIds[idx + 1]} 0 R` : '';
      objects.push({
        id: itemIds[idx],
        body: `<< /Title (${escapePdfString(entry.title)}) /Parent ${outlineRootId} 0 R${prev}${next} /Dest [${targetPageObj} 0 R /Fit] >>`,
      });
    });
  }

  const headerObjs: Array<{ id: number; body: string }> = [
    { id: 1, body: `<< /Type /Catalog /Pages 2 0 R${outlinesRef} >>` },
    {
      id: 2,
      body: `<< /Type /Pages /Kids [${pageObjNums.map((n) => `${n} 0 R`).join(' ')}] /Count ${numPages} >>`,
    },
    { id: 3, body: '<< /Type /Font /Subtype /Type1 /BaseFont /Times-Roman >>' },
    { id: 4, body: '<< /Type /Font /Subtype /Type1 /BaseFont /Times-Bold >>' },
    { id: 5, body: '<< /Type /Font /Subtype /Type1 /BaseFont /Times-Italic >>' },
    {
      id: 6,
      body: `<< /Title (${escapePdfString(spec.title)}) /Author (${escapePdfString(spec.author)}) /Creator (reads) >>`,
    },
  ];

  const allObjects = [...headerObjs, ...objects].sort((a, b) => a.id - b.id);
  const parts: string[] = ['%PDF-1.4\n'];
  const offsets: number[] = [0];
  let bytePos = parts[0].length;

  for (const obj of allObjects) {
    offsets.push(bytePos);
    const chunk = `${obj.id} 0 obj\n${obj.body}\nendobj\n`;
    parts.push(chunk);
    bytePos += chunk.length;
  }

  const xrefOffset = bytePos;
  const xrefLines = [`xref\n0 ${allObjects.length + 1}\n`, '0000000000 65535 f \n'];
  for (let i = 1; i < offsets.length; i++) {
    xrefLines.push(`${String(offsets[i]).padStart(10, '0')} 00000 n \n`);
  }
  const trailer = `trailer\n<< /Size ${allObjects.length + 1} /Root 1 0 R /Info 6 0 R >>\nstartxref\n${xrefOffset}\n%%EOF\n`;

  const fullText = parts.join('') + xrefLines.join('') + trailer;
  const bytes = new Uint8Array(fullText.length);
  for (let i = 0; i < fullText.length; i++) {
    bytes[i] = fullText.charCodeAt(i) & 0xff;
  }
  return bytes;
}

const artOfWarPaginated = paginateChapters(ART_OF_WAR_CHAPTERS, [
  'The complete thirteen chapters of Sun Tzu on strategy, restraint, and clarity, translated by Lionel Giles (1910).',
  'Public domain edition included with reads.',
]);

export const SAMPLE_BOOKS: SampleBookSpec[] = [
  {
    key: 'the-art-of-war',
    title: 'The Art of War',
    author: 'Sun Tzu',
    fileName: 'The Art of War.pdf',
    pages: artOfWarPaginated.pages,
    outline: artOfWarPaginated.outline,
  },
  {
    key: 'on-quiet-reading',
    title: 'On Quiet Reading',
    author: 'Notes on Attention & Type',
    fileName: 'On Quiet Reading.pdf',
    outline: [
      { title: 'Title Page', pageIndex: 0 },
      { title: 'I. Turning Instead of Scrolling', pageIndex: 1 },
      { title: 'II. Ink, Paper, and Darkness', pageIndex: 2 },
      { title: 'III. Measure and Breath', pageIndex: 3 },
      { title: 'IV. Disappearing Chrome', pageIndex: 4 },
      { title: 'V. Returning to the Page', pageIndex: 5 },
    ],
    pages: [
      {
        paragraphs: [
          'A short sample edition included with reads to test page turning, night-mode tone mapping, and text reflow.',
          'Tap the left or right margin to turn pages, or tap the center to hide every control.',
        ],
      },
      {
        heading: 'I. Turning Instead of Scrolling',
        subheading: 'Why discrete pages ease the eye',
        paragraphs: [
          'Scrolling was invented for instruments, ledgers, and endless feeds. When you drag a long paragraph steadily upward, the eye loses its fixed anchor and must chase every new line against moving geometry.',
          'A printed book behaves differently. Every word occupies a stable place on the sheet until you decide to turn it. That spatial permanence lets your peripheral vision build a quiet map of where an argument began and how much remains.',
          'By replacing vertical scrolling with discrete horizontal pages, a digital reader borrows the calmest property of print. Your thumb does less work, your attention settles sooner, and you remember where a sentence lived on the page.',
        ],
      },
      {
        heading: 'II. Ink, Paper, and Darkness',
        subheading: 'Avoiding harsh contrast at night',
        paragraphs: [
          'Most documents assume midday sunlight on bleached pulp. Opened at midnight on a backlit screen, pure white acts like a bare bulb held inches from the face, forcing pupils to contract while the surrounding room sits in shadow.',
          'Yet crude inversion creates its own strain. Stark white letters glowing against absolute black trigger halation, especially for readers with mild astigmatism. Each character appears to bloom outward and blur at the edges.',
          'Comfortable night reading sits between extremes: a deep warm charcoal ground paired with matte stone-gray ink. Contrast remains high enough for effortless scanning without turning every sentence into a strip of light.',
        ],
      },
      {
        heading: 'III. Measure and Breath',
        subheading: 'Typography that steps out of the way',
        paragraphs: [
          'Long prose favors a moderate line length, roughly sixty to seventy characters across. When lines stretch across a wide desktop monitor, the eye travels too far on each return sweep and accidentally repeats or skips a row.',
          'Generous margins are not wasted space. They give the text room to breathe and shield it from the hard frame of the device. Switching between original PDF pages and reflowed text lets you keep figures intact when you need layout, and let prose breathe when you just want to read.',
          'Line spacing works the same way. Slightly taller leading separates dense rows of serif glyphs so reading for an hour feels calm rather than cramped.',
        ],
      },
      {
        heading: 'IV. Disappearing Chrome',
        subheading: 'Functionalism in a reader',
        paragraphs: [
          'A good reading room has no flickering signs, no decorative banners, and no counters competing with the book in your lap. Software meant for reading owes you the same restraint.',
          'Controls belong at the edges of reach when you ask for them and completely out of sight while you read. A single hairline along the bottom edge carries all the orientation most readers need: where you are, without interrupting why you are there.',
          'Every button in a quiet interface should earn its place by solving a real physical discomfort: turning a page, dimming the sheet, enlarging the letters, or keeping your spot for tomorrow.',
        ],
      },
      {
        heading: 'V. Returning to the Page',
        subheading: 'Continuity across sessions',
        paragraphs: [
          'Reading happens in borrowed pockets of time: fifteen minutes on a train, twenty before sleep, a slow Sunday morning. Opening a book should never ask you to hunt for the paragraph you left behind.',
          'Your place, your tone, and your bookmarks stay right where you left them in local storage. Drop any PDF from your device into the library to read it privately without leaving this screen.',
          'End of sample edition.',
        ],
      },
    ],
  },
  {
    key: 'meditations-selection',
    title: 'Meditations (Selection)',
    author: 'Marcus Aurelius',
    fileName: 'Meditations Selection.pdf',
    outline: [
      { title: 'Title Page', pageIndex: 0 },
      { title: 'Book Two', pageIndex: 1 },
      { title: 'Book Four', pageIndex: 2 },
      { title: 'Book Six', pageIndex: 3 },
      { title: 'Book Eight', pageIndex: 4 },
    ],
    pages: [
      {
        paragraphs: [
          'Selected passages from the private notebooks of Marcus Aurelius, formatted as a pocket PDF edition.',
          'Public domain text.',
        ],
      },
      {
        heading: 'Book Two',
        subheading: 'Morning counsel',
        paragraphs: [
          'Begin the morning by saying to thyself, I shall meet with the busybody, the ungrateful, arrogant, deceitful, envious, unsocial. All these things happen to them by reason of their ignorance of what is good and evil.',
          'Since it is possible that thou mayest depart from life this very moment, regulate every act and thought accordingly. Nothing is so wretched as a man who traverses everything in a round and pries into the things beneath the earth without seeing that it is sufficient to attend only to the spirit within.',
          'Remember how long thou hast already put off these things, and how often thou hast received an opportunity from the gods, and yet dost not use it. There is a limit of time appointed for thee, which if thou dost not use for clearing away the clouds from thy mind, it will go and thou wilt go, and it will never return.',
        ],
      },
      {
        heading: 'Book Four',
        subheading: 'The inner retreat',
        paragraphs: [
          'Men seek retreats for themselves, houses in the country, seashores, and mountains. But this is altogether a mark of the most common sort of men, for it is in thy power whenever thou shalt choose to retire into thyself.',
          'For nowhere either with more quiet or more freedom from trouble does a man retire than into his own soul, particularly when he has within him such thoughts that by looking into them he is immediately in perfect tranquillity.',
          'Constantly then give to thyself this retreat, and renew thyself; and let thy principles be brief and fundamental, which, as soon as thou shalt recur to them, will be sufficient to cleanse the soul completely.',
        ],
      },
      {
        heading: 'Book Six',
        subheading: 'On craft and attention',
        paragraphs: [
          'Look within. Let neither the peculiar quality of anything nor its value escape thee.',
          'The best way of avenging thyself is not to become like the wrongdoer. Take pleasure in one thing and rest in it, in passing from one social act to another social act, thinking of what is just.',
          'Accustom thyself to attend carefully to what is said by another, and as much as it is possible, be in the speaker’s mind. That which is not good for the swarm, neither is it good for the bee.',
        ],
      },
      {
        heading: 'Book Eight',
        subheading: 'Steadiness under pressure',
        paragraphs: [
          'It is a shame for the soul to be first to give way in this life, when thy body does not give way.',
          'If thou art pained by any external thing, it is not this thing that disturbs thee, but thy own judgment about it. And it is in thy power to wipe out this judgment now.',
          'Receive wealth or prosperity without arrogance; and be ready to let it go. Do not wander anymore, for neither art thou likely to read thy own memoirs, nor the acts of the ancient Romans and Hellenes, which thou hast reserved for old age. Hasten then to the end which thou hast before thee.',
        ],
      },
    ],
  },
];

const sampleBytesCache = new Map<string, Uint8Array>();

export function getSampleBookBytes(key: string): Uint8Array | null {
  const cached = sampleBytesCache.get(key);
  if (cached) return cached;
  const spec = SAMPLE_BOOKS.find((b) => b.key === key);
  if (!spec) return null;
  const bytes = buildPdfBytes(spec);
  sampleBytesCache.set(key, bytes);
  return bytes;
}
