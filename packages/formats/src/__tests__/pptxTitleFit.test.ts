import { describe, expect, it } from 'vitest';
import { parseMarkdown } from '@bendyline/squisq/markdown';
import { buildPreviewDoc, markdownToDoc } from '@bendyline/squisq/doc';
import { VIEWPORT_PRESETS } from '@bendyline/squisq/schemas';
import { docToPptx } from '../pptx/export';
import { openPackage, getPartXml } from '../ooxml/reader';
import { NS_DRAWINGML, NS_PML } from '../ooxml/namespaces';

/**
 * Georgia Bold's average advance for ordinary English words, in em, as
 * Chromium and LibreOffice measure the installed face ("How the day flows"
 * at 50.75px is 477px). PowerPoint lays the title out with the same face.
 */
const GEORGIA_BOLD_EM = 0.553;
const SLIDE_WIDTH_EMU = 12_192_000;

interface TextShape {
  name: string;
  text: string;
  widthPx: number;
  heightPx: number;
  fontPx: number;
  bold: boolean;
  typeface: string;
  wraps: boolean;
  clips: boolean;
}

function textShapes(slide: Document): TextShape[] {
  const canvasPerEmu = VIEWPORT_PRESETS.landscape.width / SLIDE_WIDTH_EMU;
  return Array.from(slide.getElementsByTagNameNS(NS_PML, 'sp')).flatMap((shape) => {
    const text = Array.from(shape.getElementsByTagNameNS(NS_DRAWINGML, 't'))
      .map((node) => node.textContent ?? '')
      .join('');
    const extent = shape.getElementsByTagNameNS(NS_DRAWINGML, 'ext')[0];
    const run = shape.getElementsByTagNameNS(NS_DRAWINGML, 'rPr')[0];
    const bodyPr = shape.getElementsByTagNameNS(NS_DRAWINGML, 'bodyPr')[0];
    const latin = shape.getElementsByTagNameNS(NS_DRAWINGML, 'latin')[0];
    if (!text || !extent || !run || !bodyPr) return [];
    return [
      {
        name: shape.getElementsByTagNameNS(NS_PML, 'cNvPr')[0]?.getAttribute('name') ?? '(unnamed)',
        text,
        // One canvas px is half a point; `sz` is in hundredths of a point.
        widthPx: Number(extent.getAttribute('cx')) * canvasPerEmu,
        heightPx: Number(extent.getAttribute('cy')) * canvasPerEmu,
        fontPx: Number(run.getAttribute('sz')) / 50,
        bold: run.getAttribute('b') === '1',
        typeface: latin?.getAttribute('typeface') ?? '',
        wraps: bodyPr.getAttribute('wrap') !== 'none',
        clips: bodyPr.getAttribute('vertOverflow') === 'clip',
      },
    ];
  });
}

async function slidesXml(markdown: string, themeId: string): Promise<Document[]> {
  // The slideshow's own projection, as DocBlocks' Export runs it.
  const doc = buildPreviewDoc(markdownToDoc(parseMarkdown(markdown)), {
    omitUntouchedPlaceholders: true,
  });
  doc.themeId = themeId;
  const pkg = await openPackage(await docToPptx(doc, { themeId }));
  const slides: Document[] = [];
  for (let index = 1; ; index++) {
    const xml = await getPartXml(pkg, `ppt/slides/slide${index}.xml`);
    if (!xml) return slides;
    slides.push(xml);
  }
}

describe('PPTX one-line titles', () => {
  // A title beside a diagram gets a half-width box one line tall. When Office's
  // face is wider than the estimate, the title wraps and the clipped box hides
  // the second line: "How the day flows" exported as "How the day".
  it('fits a half-width title to its one-line box at Georgia Bold widths', async () => {
    const markdown = [
      '# Offsite plan',
      '',
      'Two days by the water to plan next year together.',
      '',
      '## Agenda',
      '',
      '- Arrive and settle in',
      '- Dinner at the harbour',
      '',
      '## How the day flows',
      '',
      'One day at a glance.',
      '',
      '```diagram',
      '        ┌─────────┐',
      '        │  Start  │',
      '        └────┬────┘',
      '             │',
      '             ▼',
      '        ┌────┴────┐',
      '        │  Next   │',
      '        └─────────┘',
      '```',
      '',
    ].join('\n');

    for (const themeId of ['gezellig', 'warm-earth', 'standard']) {
      const shapes = (await slidesXml(markdown, themeId)).flatMap(textShapes);
      const title = shapes.find((shape) => shape.text === 'How the day flows');
      expect(title, `${themeId}: title shape`).toBeDefined();
      const lineHeightPx = title!.fontPx * 1.2;
      // The box holds one line, so the title must fit on one line.
      expect(title, themeId).toMatchObject({ clips: true, wraps: true });
      expect(title!.heightPx, themeId).toBeLessThan(lineHeightPx * 2);
      const em =
        title!.typeface.toLowerCase().includes('georgia') && title!.bold ? GEORGIA_BOLD_EM : 0.53;
      expect(
        title!.text.length * title!.fontPx * em,
        `${themeId}: ${title!.typeface} ${title!.fontPx}px in a ${Math.round(title!.widthPx)}px box`,
      ).toBeLessThanOrEqual(title!.widthPx);
    }
  });
});
