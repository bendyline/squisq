/**
 * A drawing or layout still exactly as Insert left it holds nothing to read,
 * yet Word and PDF printed its title, and a layout printed "Layout" twice
 * (its title, then its starter box's words). Formats that show a document as
 * a document leave such placeholders out; one the author has made theirs is
 * printed as before.
 */
import JSZip from 'jszip';
import { describe, expect, it, vi } from 'vitest';
import { parseMarkdown } from '@bendyline/squisq/markdown';
import { markdownToDoc } from '@bendyline/squisq/doc';
import { markdownDocToDocx, docToDocx } from '../docx/export';
import { markdownDocToEpub } from '../epub/export';
import { markdownDocToPdf } from '../pdf/export';
import { markdownDocToPlainHtml } from '../html/plainHtml';

/** What Insert → Drawing and Insert → Layout leave, untouched. */
const DRAWING = '## Drawing {[drawing]}\n\n';
const LAYOUT =
  '## Layout {[layout]}\n\n' +
  '###  {#text-1} {[text x=360 y=380 width=1200 height=320 fontSize=64 fontWeight=bold align=center valign=middle]}\n\n' +
  'Layout\n\n';

const plain = (sections = '') =>
  `# Offsite plan\n\nTwo days by the water.\n\n${sections}## Wrap-up\n\nSee you there.\n`;

/** The words of a Word file's body. */
async function wordText(bytes: ArrayBuffer): Promise<string[]> {
  const xml = await (await JSZip.loadAsync(bytes)).file('word/document.xml')!.async('string');
  return [...xml.matchAll(/<w:t(?:\s[^>]*)?>([^<]*)<\/w:t>/g)].map((match) => match[1]);
}

async function epubText(bytes: ArrayBuffer): Promise<string> {
  const zip = await JSZip.loadAsync(bytes);
  const names = Object.keys(zip.files)
    .filter((name) => name.endsWith('.xhtml'))
    .sort();
  return (await Promise.all(names.map((name) => zip.file(name)!.async('string')))).join('\n');
}

describe('untouched scene placeholders in page formats', () => {
  const WITH = plain(DRAWING + LAYOUT);

  it('are not in Word', async () => {
    for (const bytes of [
      await markdownDocToDocx(parseMarkdown(WITH)),
      await docToDocx(markdownToDoc(parseMarkdown(WITH))),
    ]) {
      const words = await wordText(bytes);
      expect(words).not.toContain('Layout');
      expect(words).not.toContain('Drawing');
      expect(words).toContain('See you there.');
    }
  });

  it('do not change a PDF', async () => {
    // A PDF records when it was made, in a compressed object stream, so two
    // exports a second apart can differ in size. Give both the same clock.
    vi.useFakeTimers({ toFake: ['Date'] });
    vi.setSystemTime(new Date('2026-01-01T00:00:00Z'));
    try {
      const withPlaceholders = await markdownDocToPdf(parseMarkdown(WITH));
      const without = await markdownDocToPdf(parseMarkdown(plain()));
      expect(withPlaceholders.byteLength).toBe(without.byteLength);
    } finally {
      vi.useRealTimers();
    }
  });

  it('are not in EPUB or on an HTML page', async () => {
    const xhtml = await epubText(await markdownDocToEpub(parseMarkdown(WITH)));
    expect(xhtml).not.toMatch(/>\s*(Layout|Drawing)\s*</);
    expect(xhtml).toContain('See you there.');
    expect(markdownDocToPlainHtml(parseMarkdown(WITH))).toBe(
      markdownDocToPlainHtml(parseMarkdown(plain())),
    );
  });

  it('are printed once the author has made them theirs', async () => {
    const touched = plain(
      '## Floor plan {[drawing]}\n\n' + LAYOUT.replace(/\nLayout\n/, '\nWelcome, team\n'),
    );
    const words = await wordText(await markdownDocToDocx(parseMarkdown(touched)));
    expect(words).toContain('Floor plan');
    expect(words).toContain('Welcome, team');
  });
});
