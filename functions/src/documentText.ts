// A small, local keyword index. No embeddings, OCR, URLs, or provider files.
export type TextChunk = { text: string; page: number; terms: string[] };
export type RetrievedPassage = { text: string; documentId: string; chunkId: string; documentName: string; page: number };
export const NO_DOCUMENT_EVIDENCE = 'I couldn’t find supporting evidence in this child’s documents';
const STOP_WORDS = new Set(('a an and are as at be been but by can child children could did do does document documents ' +
  'for from had has have how i in is it may me my of on or our pdf please report reports say says should ' +
  'that the their them there these they this to use used using was we were what when where which who will with would you your according').split(' '));

export function keywords(text: string): string[] {
  return [...new Set((text.toLowerCase().match(/[\p{L}\p{N}]+/gu) || [])
    .filter(word => word.length > 2 && !STOP_WORDS.has(word))
    .map(word => word.length > 4 && word.endsWith('s') ? word.slice(0, -1) : word))];
}

export function relevance(question: string, terms: string[]): number {
  const wanted = keywords(question);
  const found = wanted.filter(term => terms.includes(term));
  // Abstain on common words, a name alone, or a weak first-ranked match.
  return found.length >= 2 && found.length === wanted.length ? found.length : 0;
}

export function isDocumentQuestion(question: { text?: unknown; searchDocuments?: unknown }): boolean {
  if (typeof question.searchDocuments === 'boolean') return question.searchDocuments;
  return typeof question.text === 'string' && /\b(documents?|pdfs?|iep|reports?)\b/i.test(question.text);
}

export function passageReply(passage: RetrievedPassage | null): string {
  if (!passage) return NO_DOCUMENT_EVIDENCE;
  return `Retrieved passage (mock; not generated advice):\n${passage.text}\n\nSource: ${passage.documentName} (PDF page ${passage.page}).`;
}

export async function extractPdfChunks(bytes: Uint8Array): Promise<{ pageCount: number; chunks: TextChunk[] }> {
  const { getDocument } = await import('pdfjs-dist/legacy/build/pdf.mjs');
  const task = getDocument({ data: Uint8Array.from(bytes),
    useSystemFonts: true, disableFontFace: true });
  try {
    const pdf = await task.promise;
    if (pdf.numPages > 200) throw new Error('pdf-too-large');
    const chunks: TextChunk[] = [];
    for (let page = 1; page <= pdf.numPages; page++) {
      const pdfPage = await pdf.getPage(page);
      const content = await pdfPage.getTextContent();
      const text = content.items.map(item => 'str' in item ? item.str + (item.hasEOL ? '\n' : ' ') : '')
        .join('').replace(/\s+/g, ' ').trim();
      // Chunks never cross PDF pages. Blank pages still count toward page numbers.
      for (let start = 0; start < text.length;) {
        let end = Math.min(start + 1600, text.length);
        if (end < text.length) {
          const space = text.lastIndexOf(' ', end);
          if (space > start + 800) end = space;
        }
        const passage = text.slice(start, end).trim();
        if (passage) chunks.push({ text: passage, page, terms: keywords(passage) });
        if (chunks.length > 400) throw new Error('pdf-too-large');
        if (end === text.length) break;
        start = end - 160;
      }
      pdfPage.cleanup();
    }
    return { pageCount: pdf.numPages, chunks };
  } finally {
    await task.destroy();
  }
}
