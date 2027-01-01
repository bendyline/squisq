/**
 * How a Word file's paragraphs look, sorted into as few styles as say it.
 *
 * Word lets every paragraph differ from its style, and people do that by hand.
 * So the look most paragraphs of a kind share becomes the style, and the ones
 * that differ get a style of their own beside it.
 */

import {
  BUILT_IN_PAPER_STYLES,
  resolvePaperStyles,
  type PaperStyle,
  type PaperStyleInput,
} from '@bendyline/squisq/doc';
import { paperFontName } from '../layout/faces.js';
import { findDescendants, getElementTextContent } from './dom.js';
import {
  paragraphTexts,
  plainName,
  wordChild,
  wordValue,
  type TemplateStyle,
  type TemplateStyles,
} from './paper/template.js';

/** More styles than this would only repeat the formatting by hand. */
const MOST_VARIANTS = 12;

type LookKey = keyof PaperStyle;

/** A paragraph's look, and what of it only follows from where it stands. */
export interface ParagraphLook {
  style: TemplateStyle | undefined;
  look: PaperStyle;
  /** The space that is really under it, whatever `loose` says of its look. */
  space: number;
  /** Settings that say nothing about the style, such as space that a table above asked for. */
  loose: ReadonlySet<LookKey>;
  /** Whether its words differ among themselves in size, typeface or colour. */
  isMixed: boolean;
}

interface Group {
  look: PaperStyle;
  weight: number;
}

const ALL_KEYS = Object.keys(resolvePaperStyles(null).get('body')) as LookKey[];

function isSame(a: PaperStyle, b: PaperStyle, loose: ReadonlySet<LookKey>): boolean {
  return ALL_KEYS.every((key) => {
    if (loose.has(key)) return true;
    // Without a number there is nothing for its form to change.
    if (key === 'numberText' && a.number === null && b.number === null) return true;
    const [one, two] = [a[key], b[key]];
    return typeof one === 'number' && typeof two === 'number'
      ? Math.abs(one - two) < 0.06
      : one === two;
  });
}

/** Word's own names for ordinary text. */
const ORDINARY = new Set(['normal', 'body-text', 'normal-web', 'first-paragraph', 'no-spacing']);

export class ImportLooks {
  /** The looks seen for each kind of paragraph, by kind. */
  private readonly seen = new Map<string, Group[]>();
  /** The same for ordinary paragraphs, by Word style. */
  private readonly byStyle = new Map<TemplateStyle | undefined, Group[]>();
  private readonly chosen = new Map<string, PaperStyle>();
  private readonly used = new Map<string, PaperStyle>();
  private readonly partial = new Map<string, PaperStyleInput>();
  private readonly names = new Map<TemplateStyle, string>();
  private variants = 0;
  /** Paragraphs whose look got lost. */
  lost = 0;

  constructor(readonly styles: TemplateStyles) {}

  /** What a paragraph looks like, with everything that is said about it. */
  of(paragraph: Element, loose: Iterable<LookKey> = []): ParagraphLook {
    const props = wordChild(paragraph, 'pPr');
    const style = this.styles.find(wordValue(wordChild(props, 'pStyle')));
    const numbering = wordChild(props, 'numPr');
    const list = wordValue(wordChild(numbering, 'numId'));
    const level =
      list && list !== '0'
        ? this.styles.ofLevel(list, Number(wordValue(wordChild(numbering, 'ilvl')) ?? 0))
        : {};
    const { shared, isMixed } = this.words(paragraph, props);
    const look = resolved({
      ...(style ? this.styles.look(style) : {}),
      ...level,
      ...shared,
      ...this.styles.beside(props, undefined),
      ...(list === '0' ? { number: null } : {}),
      // A break before one paragraph is no part of its style.
      ...(wordChild(props, 'pageBreakBefore') ? { pageBreakBefore: false } : {}),
    });
    const space = look.after;
    // What only follows from where it stands is as its style has it.
    const usual = style ? this.ofStyle(style) : look;
    for (const key of loose) Object.assign(look, { [key]: usual[key] });
    return { style, look, space, loose: new Set(loose), isMixed };
  }

  /** What a style of the file looks like by itself. */
  ofStyle(style: TemplateStyle): PaperStyle {
    return resolved(this.styles.look(style));
  }

  /** The size, typeface, capitals and colour that all words of a paragraph share. */
  private words(
    paragraph: Element,
    props: Element | undefined,
  ): { shared: PaperStyleInput; isMixed: boolean } {
    const runs = new Set(
      paragraphTexts(paragraph)
        .filter((text) => text.textContent?.trim())
        .map((text) => text.parentNode as Element)
        .filter((run) => run.localName === 'r'),
    );
    // An empty paragraph is as tall as its mark.
    const all =
      runs.size > 0 ? [...runs].map((run) => wordChild(run, 'rPr')) : [wordChild(props, 'rPr')];
    const looks = all
      .map((run) => this.styles.beside(undefined, run))
      // Code among the words has a typeface of its own.
      .filter((look) => !/consolas|courier|mono/i.test(look.font ?? '') || runs.size < 2);
    const shared: PaperStyleInput = {};
    let isMixed = false;
    for (const key of ['font', 'size', 'caps', 'color'] as const) {
      const values = new Set(looks.map((look) => look[key]));
      if (values.size > 1) isMixed = true;
      else if (looks[0]?.[key] !== undefined) Object.assign(shared, { [key]: looks[0][key] });
    }
    return { shared, isMixed };
  }

  /** Count a paragraph's look towards that of its kind. */
  vote(kind: string, paragraph: Element, found: ParagraphLook): void {
    const own = found.style ? plainName(found.style.name) : '';
    const length = getElementTextContent(paragraph).trim().length;
    // Ordinary text is what Word calls so, unless there is hardly any.
    const weight = (length + 1) * (kind === 'body' && ORDINARY.has(own) ? 3 : 1);
    add(this.seen, kind, found, weight);
    if (kind === 'body') add(this.byStyle, found.style, found, weight);
  }

  /** The look of a kind: the one that most of its words have. */
  main(kind: string): PaperStyle | undefined {
    const known = this.chosen.get(kind);
    if (known) return known;
    const look = heaviest(this.seen.get(kind));
    if (look) {
      this.chosen.set(kind, look);
      this.used.set(kind, look);
    }
    return look;
  }

  /** Take over only how the letters of a kind look. */
  letters(kind: string): void {
    const look = heaviest(this.seen.get(kind));
    if (!look) return;
    const { font, size, bold, italic, underline, caps, color } = look;
    this.partial.set(kind, { font, size, bold, italic, underline, caps, color });
  }

  /** The name of a style that only says how lists count. */
  numberStyle({ number, numberText }: Pick<PaperStyle, 'number' | 'numberText'>): string {
    for (const [name, known] of this.partial) {
      if (name.startsWith('list-') && known.number === number && known.numberText === numberText) {
        return name;
      }
    }
    const stem = `list-${number}`;
    let name = stem;
    for (let at = 2; this.partial.has(name) || this.used.has(name); at++) name = `${stem}-${at}`;
    this.partial.set(name, { number, numberText });
    return name;
  }

  /** Say that text is set in a style, whose look a style of the file gives. */
  use(name: string, look: PaperStyle): void {
    if (!this.used.has(name)) this.used.set(name, look);
  }

  /** Whether a paragraph looks as its kind does; if not, that is counted as lost. */
  check(kind: string, found: ParagraphLook): void {
    const main = this.main(kind);
    if (found.isMixed || (main && !isSame(found.look, main, found.loose))) this.lost++;
  }

  /**
   * The name of the style for ordinary text among `kind`, or null when it
   * looks as that does anyway.
   */
  styleFor(kind: string, found: ParagraphLook): string | null {
    const main = this.main(kind)!;
    if (found.isMixed) this.lost++;
    const own = found.style ? plainName(found.style.name) : '';
    const isNamed = found.style !== undefined && !ORDINARY.has(own) && kind === 'body';
    if (!isNamed && isSame(found.look, main, found.loose)) return null;
    if (isNamed) {
      const name = this.nameOf(found.style!);
      const look = heaviest(this.byStyle.get(found.style)) ?? found.look;
      this.use(name, look);
      return isSame(found.look, look, found.loose) ? name : this.variant(name, look, found);
    }
    return this.variant(kind, main, found);
  }

  private nameOf(style: TemplateStyle): string {
    let name = this.names.get(style);
    if (!name) {
      name = plainName(style.name).slice(0, 36);
      if (!/^[a-z]/.test(name)) name = `style-${this.names.size + 1}`;
      // `signature` is the same thing here; other names squisq has are its own.
      if (BUILT_IN_PAPER_STYLES.includes(name) && name !== 'signature') name += '-text';
      this.names.set(style, name);
    }
    return name;
  }

  private variant(base: string, main: PaperStyle, found: ParagraphLook): string | null {
    const look = { ...found.look };
    for (const key of found.loose) Object.assign(look, { [key]: main[key] });
    for (const [name, known] of this.used) {
      if (name.startsWith(`${base}-`) && isSame(found.look, known, found.loose)) return name;
    }
    if (this.variants >= MOST_VARIANTS) {
      this.lost++;
      return base === 'body' || base === 'box' ? null : base;
    }
    this.variants++;
    const stem = `${base}-${difference(look, main)}`;
    let name = stem;
    for (let at = 2; this.used.has(name); at++) name = `${stem}-${at}`;
    this.used.set(name, look);
    return name;
  }

  /** Every style the document is set in, by name. */
  settings(): Record<string, PaperStyleInput> {
    return Object.fromEntries([
      ...[...this.used].map(
        ([name, { line, ...look }]) => [name, { ...look, line: { points: line } }] as const,
      ),
      ...this.partial,
    ]);
  }
}

function add<Key>(
  seen: Map<Key, Group[]>,
  key: Key,
  { look, loose }: ParagraphLook,
  weight: number,
): void {
  const groups = seen.get(key) ?? [];
  seen.set(key, groups);
  const group = groups.find((each) => isSame(each.look, look, loose));
  if (group) group.weight += weight;
  // One that only fits where it stands decides nothing while there are others.
  else groups.push({ look, weight: loose.size > 0 ? weight / 1000 : weight });
}

function heaviest(groups: readonly Group[] | undefined): PaperStyle | undefined {
  return [...(groups ?? [])].sort((a, b) => b.weight - a.weight)[0]?.look;
}

/** One word for what sets a look apart. */
function difference(look: PaperStyle, main: PaperStyle): string {
  if (look.align !== main.align) return look.align;
  if (look.left > main.left + 1 || look.right > main.right + 1) return 'indented';
  if (look.firstLine !== main.firstLine) return look.firstLine === 0 ? 'flush' : 'indent';
  if (look.size !== main.size) return look.size < main.size ? 'small' : 'large';
  if (look.line !== main.line) return look.line < main.line ? 'close' : 'open';
  if (look.before !== main.before || look.after !== main.after) return 'spaced';
  if (look.keepWithNext && !main.keepWithNext) return 'kept';
  return 'other';
}

/** Settings worked out in full, in squisq's own words. */
function resolved(input: PaperStyleInput): PaperStyle {
  const own: PaperStyleInput = { ...input };
  if (own.font) own.font = paperFontName(own.font);
  const look = resolvePaperStyles(new Map([['import', own]])).get('import');
  // Black is what text is in anyway.
  return { ...look, color: look.color === '000000' ? null : look.color };
}

/** Whether a paragraph is only there to part two things, and takes next to no room. */
export function isSpacer(paragraph: Element): boolean {
  if (getElementTextContent(paragraph).trim() || findDescendants(paragraph, 'drawing').length > 0) {
    return false;
  }
  const mark = wordChild(wordChild(wordChild(paragraph, 'pPr'), 'rPr'), 'sz');
  const size = Number.parseFloat(wordValue(mark) ?? '');
  return size > 0 && size <= 4;
}
