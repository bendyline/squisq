import { describe, expect, it } from 'vitest';
import { createTemplateContext } from '../../../schemas/BlockTemplates.js';
import type { ImageLayer, PathLayer, TextLayer } from '../../../schemas/Doc.js';
import { DEFAULT_THEME } from '../../../schemas/themeLibrary.js';
import { VIEWPORT_PRESETS } from '../../../schemas/Viewport.js';
import { estimateProseLineCount } from '../captionUtils.js';
import { markdownToDoc } from '../../markdownToDoc.js';
import { materializeBlockLayers } from '../../materializeBlockLayers.js';
import { parseMarkdown } from '../../../markdown/parse.js';
import { transcriptBlock } from '../transcriptBlock.js';

const context = () => createTemplateContext(DEFAULT_THEME, 0, 1, VIEWPORT_PRESETS.landscape);

const base = {
  template: 'transcript' as const,
  id: 'beat-1',
  duration: 6,
  audioSegment: 0,
};

describe('transcriptBlock', () => {
  it('renders speaker name, bubble, and message; initials medallion without an avatar', () => {
    const layers = transcriptBlock(
      { ...base, speaker: 'Ada Lovelace', text: 'The payment module carries the risk.' },
      context(),
    );
    const ids = layers.map((layer) => layer.id);
    expect(ids).toContain('speaker-name');
    expect(ids).toContain('bubble');
    expect(ids).toContain('message');
    // No speakerImage → initials medallion, never a broken image.
    expect(ids).toContain('speaker-avatar-bg');
    const initials = layers.find(
      (layer): layer is TextLayer => layer.id === 'speaker-avatar-initials',
    );
    expect(initials?.content.text).toBe('AL');
    expect(layers.some((layer) => layer.type === 'image')).toBe(false);
  });

  it('uses the avatar image when provided', () => {
    const layers = transcriptBlock(
      { ...base, speaker: 'Ada', speakerImage: 'media/poppetje/ada.headshot.svg', text: 'Hello.' },
      context(),
    );
    const avatar = layers.find((layer): layer is ImageLayer => layer.id === 'speaker-avatar');
    expect(avatar?.content.src).toBe('media/poppetje/ada.headshot.svg');
  });

  it('thought variant renders muted italics; tool variant renders the mono chip + result', () => {
    const thought = transcriptBlock(
      { ...base, speaker: 'Ada', variant: 'thought', text: 'Considering the options…' },
      context(),
    );
    const thoughtMsg = thought.find((layer): layer is TextLayer => layer.id === 'message');
    expect(thoughtMsg?.content.style.fontStyle).toBe('italic');

    const tool = transcriptBlock(
      {
        ...base,
        speaker: 'Rex',
        variant: 'tool',
        toolName: 'read_file ×4',
        text: 'src/payment.js',
        resultText: '212 lines',
      },
      context(),
    );
    const chip = tool.find((layer): layer is TextLayer => layer.id === 'tool-name');
    expect(chip?.content.text).toBe('read_file ×4');
    const result = tool.find((layer): layer is TextLayer => layer.id === 'tool-result');
    expect(result?.content.text).toBe('212 lines');
  });

  it('counterpartName switches to the two-avatar handoff form with an arrow', () => {
    const layers = transcriptBlock(
      {
        ...base,
        speaker: 'Ada',
        counterpartName: 'Rex',
        text: 'Please review src/ carefully.',
        meta: 't+45s',
      },
      context(),
    );
    const ids = layers.map((layer) => layer.id);
    expect(ids).toContain('speaker-avatar-bg');
    expect(ids).toContain('counterpart-avatar-bg');
    expect(ids).toContain('handoff-arrow');
    expect(ids).toContain('message');
    const meta = layers.find((layer): layer is TextLayer => layer.id === 'meta');
    expect(meta?.content.text).toBe('t+45s');
  });

  it.each(['landscape', 'portrait'] as const)(
    'draws the handoff arrow between the two avatars in %s',
    (orientation) => {
      const { width: W, height: H } = VIEWPORT_PRESETS[orientation];
      const layers = transcriptBlock(
        { ...base, speaker: 'Ada', counterpartName: 'Rex', text: 'Over to you.' },
        createTemplateContext(DEFAULT_THEME, 0, 1, VIEWPORT_PRESETS[orientation]),
      );
      // A path's data is in viewport pixels, whatever its position says.
      const { d } = layers.find((l): l is PathLayer => l.id === 'handoff-arrow')!.content;
      const [x1, y1, x2, y2] = d.match(/[\d.]+/g)!.map(Number);
      expect([y1, y2]).toEqual([0.28 * H, 0.28 * H]);
      // Clear of the avatars, 9% wide at 26% and 74%, and centred between them.
      expect(x1).toBeGreaterThan(0.305 * W);
      expect(x2).toBeGreaterThan(x1!);
      expect(x1! + x2!).toBeCloseTo(W, 3);
    },
  );

  it('takes whole characters as initials', () => {
    const layers = transcriptBlock({ ...base, speaker: '🦊 émile', text: 'Hello.' }, context());
    const initials = layers.find((l): l is TextLayer => l.id === 'speaker-avatar-initials');
    expect(initials?.content.text).toBe('🦊É');
  });

  it('sizes the bubble taller for longer text', () => {
    const short = transcriptBlock({ ...base, speaker: 'A', text: 'ok' }, context());
    const long = transcriptBlock(
      { ...base, speaker: 'A', text: 'word '.repeat(120).trim() },
      context(),
    );
    const heightOf = (layers: ReturnType<typeof transcriptBlock>) =>
      parseFloat(String(layers.find((layer) => layer.id === 'bubble')?.position.height));
    expect(heightOf(long)).toBeGreaterThan(heightOf(short));
  });

  // The swatch generator's intl variant: CJK, Arabic and emoji paint wider
  // than the renderer's half-em wrap estimate and ran off the right edge.
  const INTL =
    '港の再設計は六月に一般公開され、週末の歩行者数は一か月で倍増した。 أعيد تصميم الواجهة البحرية وافتُتحت للجمهور في يونيو، وتضاعفت حركة المشاة في عطلة نهاية الأسبوع خلال شهر. Η ανάπλαση της προκυμαίας άνοιξε τον Ιούνιο. 🚢⛴️🌊';

  it('wraps wide-glyph text in a narrower box and sizes the bubble for its lines', () => {
    const { width: W, height: H } = VIEWPORT_PRESETS.landscape;
    const layers = transcriptBlock({ ...base, speaker: 'Ada', text: INTL }, context());
    const message = layers.find((layer): layer is TextLayer => layer.id === 'message')!;
    const bubble = layers.find((layer) => layer.id === 'bubble')!;
    const wrapWidth = (parseFloat(String(message.position.width)) / 100) * W;
    // Narrower than the 58% column, so the renderer breaks before the edge.
    expect(wrapWidth).toBeLessThan(W * 0.58);
    const { fontSize } = message.content.style;
    const lines = Math.min(
      message.content.style.maxLines ?? Infinity,
      estimateProseLineCount(INTL, fontSize, wrapWidth),
    );
    const messageBottom =
      (parseFloat(String(message.position.y)) / 100) * H + lines * fontSize * 1.35;
    const bubbleBottom =
      ((parseFloat(String(bubble.position.y)) + parseFloat(String(bubble.position.height))) / 100) *
      H;
    expect(bubbleBottom).toBeGreaterThan(messageBottom);
  });

  it('sets a short beat larger than a long one, keeping the speaker row in place', () => {
    const short = transcriptBlock({ ...base, speaker: 'A', text: 'Ship it.' }, context());
    const long = transcriptBlock(
      { ...base, speaker: 'A', text: 'word '.repeat(120).trim() },
      context(),
    );
    const message = (layers: ReturnType<typeof transcriptBlock>) =>
      layers.find((layer): layer is TextLayer => layer.id === 'message')!;
    const name = (layers: ReturnType<typeof transcriptBlock>) =>
      layers.find((layer) => layer.id === 'speaker-name')!;
    expect(message(short).content.style.fontSize).toBeGreaterThan(
      message(long).content.style.fontSize,
    );
    expect(name(short).position.y).toBe(name(long).position.y);
  });

  // A long beat clamped at seven lines whatever the room; the bubble holds
  // about twice that once the type steps down.
  it('shows a long message whole, stepping its type down inside the bubble', () => {
    const { width: W, height: H } = VIEWPORT_PRESETS.landscape;
    const text = Array.from(
      { length: 9 },
      () => 'The counts told a different story, and the bypass held steady at the evening peak.',
    ).join(' ');
    const layers = transcriptBlock({ ...base, speaker: 'Ada', text }, context());
    const message = layers.find((layer): layer is TextLayer => layer.id === 'message')!;
    const bubble = layers.find((layer) => layer.id === 'bubble')!;
    const { fontSize, maxLines } = message.content.style;
    const wrapWidth = (parseFloat(String(message.position.width)) / 100) * W;
    const lines = estimateProseLineCount(text, fontSize, wrapWidth);
    expect(lines).toBeGreaterThan(7);
    expect(maxLines).toBeGreaterThanOrEqual(lines);
    const messageBottom =
      (parseFloat(String(message.position.y)) / 100) * H + lines * fontSize * 1.35;
    const bubbleBottomPct =
      parseFloat(String(bubble.position.y)) + parseFloat(String(bubble.position.height));
    expect((bubbleBottomPct / 100) * H).toBeGreaterThan(messageBottom);
    expect(bubbleBottomPct).toBeLessThanOrEqual(90);
  });

  // A picture beside the beat maps its layers into a narrower column, where
  // the message rewraps to more lines than its full-frame bubble held: it was
  // clamped after two lines ("…and…").
  it('keeps the whole message in its bubble when a picture narrows the column', () => {
    const md = [
      '## Beat 3 {[transcript speaker="Ada Lovelace" meta=00:12]}',
      '',
      '![Harbor study at dusk](media/hero.svg)',
      '',
      'The waterfront redesign opened to the public in June, and weekend foot traffic doubled within a month.',
    ].join('\n');
    const block = markdownToDoc(parseMarkdown(md), { generateCoverBlock: false }).blocks[0]!;
    const { layers } = materializeBlockLayers(block, { persistentLayers: false });
    const message = layers.find((layer): layer is TextLayer => layer.id === 'message')!;
    const bubble = layers.find((layer) => layer.id === 'bubble')!;
    const { fontSize, maxLines } = message.content.style;
    const lines = estimateProseLineCount(
      message.content.text,
      fontSize,
      Number(message.position.width),
    );
    expect(lines).toBeGreaterThan(2);
    expect(maxLines).toBeGreaterThanOrEqual(lines);
    const messageBottom = Number(message.position.y) + lines * fontSize * 1.35;
    expect(Number(bubble.position.y) + Number(bubble.position.height)).toBeGreaterThan(
      messageBottom,
    );
  });
});
