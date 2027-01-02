/**
 * The typefaces paged documents are set in, and how wide their letters are.
 *
 * `serif` is Tinos, whose letters are as wide as those of Times New Roman;
 * `sans` and `mono` are the PDF's own Helvetica and Courier, as wide as Arial
 * and Courier New. A Word file names the Microsoft faces and the PDF draws
 * ours, and lines break in the same places.
 *
 * Widths are added letter by letter, without kerning or ligatures, because that
 * is how Word sets text unless a document asks for more.
 */

import fontkit from '@pdf-lib/fontkit';
import { StandardFontEmbedder, StandardFonts } from 'pdf-lib';
import type { MarkdownNode } from '@bendyline/squisq/markdown';
import {
  characterClusters,
  loadBundledUnicodeFonts,
  needsUnicodeFont,
  type PdfUnicodeFonts,
} from '../pdf/unicodeText.js';
import { isInvisibleOrSpace, isWinAnsiEncodable } from '../pdf/winAnsi.js';
import {
  collectInlineIconFamilies,
  fontAwesomeFaces,
  fontAwesomeFontData,
  type IconFamily,
} from '../shared/fontAwesome.js';

type FontBytes = Uint8Array | ArrayBuffer;

/** TrueType or OpenType data for a typeface; a style that is absent uses `regular`. */
export interface PaperFontFiles {
  regular: FontBytes;
  bold?: FontBytes;
  italic?: FontBytes;
  boldItalic?: FontBytes;
}

export interface PaperFace {
  /** Names the face within one document, e.g. `serif bold`. */
  readonly key: string;
  readonly bold: boolean;
  readonly italic: boolean;
  /** The file it is drawn from, or the PDF font every reader has. */
  readonly source: { bytes: Uint8Array } | { standard: StandardFonts };
  covers(codePoint: number): boolean;
  /** The width of a text at a size of 1. */
  measure(text: string): number;
}

/** The typeface a Word file names for each of ours. */
const WORD_NAMES: Readonly<Record<string, string>> = {
  serif: 'Times New Roman',
  sans: 'Arial',
  mono: 'Courier New',
};

/** Names of typefaces whose letters one of ours matches in width. */
const SAME_WIDTH: Readonly<Record<string, 'serif' | 'sans' | 'mono'>> = {
  'times new roman': 'serif',
  times: 'serif',
  tinos: 'serif',
  'liberation serif': 'serif',
  arial: 'sans',
  helvetica: 'sans',
  'liberation sans': 'sans',
  'courier new': 'mono',
  courier: 'mono',
  'liberation mono': 'mono',
};

export function wordFontName(font: string): string {
  return WORD_NAMES[font] ?? font;
}

/** `serif`, `sans` or `mono` for the typeface Word has for it, else the typeface. */
export function paperFontName(font: string): string {
  const known = Object.entries(WORD_NAMES).find(
    ([, name]) => name.toLowerCase() === font.toLowerCase(),
  );
  return known?.[0] ?? font;
}

const STYLES = [
  ['regular', false, false],
  ['bold', true, false],
  ['italic', false, true],
  ['boldItalic', true, true],
] as const;
type StyleName = (typeof STYLES)[number][0];

const STANDARD: Record<'sans' | 'mono', Record<StyleName, StandardFonts>> = {
  sans: {
    regular: StandardFonts.Helvetica,
    bold: StandardFonts.HelveticaBold,
    italic: StandardFonts.HelveticaOblique,
    boldItalic: StandardFonts.HelveticaBoldOblique,
  },
  mono: {
    regular: StandardFonts.Courier,
    bold: StandardFonts.CourierBold,
    italic: StandardFonts.CourierOblique,
    boldItalic: StandardFonts.CourierBoldOblique,
  },
};

/**
 * How wide every letter of Courier New is. Courier's are 0.6, a hair less, and
 * with that a line of code could hold one letter more than in Word: at 10 points
 * exactly 78 of them fill a Letter page between margins of an inch.
 */
const COURIER_NEW_WIDTH = 1229 / 2048;

function asBytes(data: FontBytes): Uint8Array {
  return data instanceof Uint8Array ? data : new Uint8Array(data);
}

function fileFace(key: string, bytes: Uint8Array, bold = false, italic = false): PaperFace {
  const font = fontkit.create(bytes);
  const widths = new Map<number, number>();
  const advance = (codePoint: number): number => {
    let width = widths.get(codePoint);
    if (width === undefined) {
      width = font.glyphForCodePoint(codePoint).advanceWidth / font.unitsPerEm;
      widths.set(codePoint, width);
    }
    return width;
  };
  return {
    key,
    bold,
    italic,
    source: { bytes },
    covers: (codePoint) => font.hasGlyphForCodePoint(codePoint),
    measure: (text) => {
      let width = 0;
      for (const character of text) width += advance(character.codePointAt(0)!);
      return width;
    },
  };
}

function standardFace(key: string, name: StandardFonts, bold: boolean, italic: boolean): PaperFace {
  const font = StandardFontEmbedder.for(
    name as unknown as Parameters<typeof StandardFontEmbedder.for>[0],
  );
  const widths = new Map<string, number>();
  const isMono = Object.values(STANDARD.mono).includes(name);
  return {
    key,
    bold,
    italic,
    source: { standard: name },
    covers: isWinAnsiEncodable,
    measure: (text) => {
      if (isMono) return [...text].length * COURIER_NEW_WIDTH;
      let width = 0;
      for (const character of text) {
        let advance = widths.get(character);
        if (advance === undefined) {
          advance = font.widthOfTextAtSize(character, 1);
          widths.set(character, advance);
        }
        width += advance;
      }
      return width;
    },
  };
}

export interface PaperFacesOptions {
  /** Typefaces by the name `squisq-paper-styles` uses for them. */
  fonts?: Readonly<Record<string, PaperFontFiles>>;
  unicodeFonts?: PdfUnicodeFonts | false;
}

/** The faces of one document. */
export class PaperFaces {
  private readonly families = new Map<string, Record<StyleName, PaperFace>>();
  private fallbacks: { text: PaperFace[]; bold: PaperFace[]; emoji?: PaperFace } = {
    text: [],
    bold: [],
  };
  private readonly icons = new Map<IconFamily, PaperFace>();
  private readonly missing = new Set<string>();
  /** Typefaces the document names that no file was given for. */
  readonly substituted = new Map<string, string>();

  /** Load what `root` needs: the named typefaces, and faces for scripts they lack. */
  static async load(
    names: Iterable<string>,
    root: MarkdownNode | readonly MarkdownNode[],
    options: PaperFacesOptions = {},
  ): Promise<PaperFaces> {
    const faces = new PaperFaces();
    await Promise.all(
      [...new Set([...names, 'mono'])].map((name) => faces.addFamily(name, options)),
    );
    await Promise.all(
      fontAwesomeFaces(collectInlineIconFamilies(root)).map(async (icons) => {
        const bytes = await fontAwesomeFontData(icons);
        faces.icons.set(icons.family, fileFace(`icon ${icons.family}`, bytes));
      }),
    );
    if (options.unicodeFonts !== false && needsUnicodeFont(root)) {
      const files = options.unicodeFonts ?? (await loadBundledUnicodeFonts(root));
      const face = (key: string, data: FontBytes) => fileFace(key, asBytes(data));
      const others = (files.fallbacks ?? []).map((data, index) => face(`other ${index}`, data));
      faces.fallbacks = {
        text: [face('unicode', files.regular), ...others],
        bold: [face('unicode bold', files.bold ?? files.regular), ...others],
        ...(files.emoji ? { emoji: face('emoji', files.emoji) } : {}),
      };
    }
    return faces;
  }

  private async addFamily(name: string, options: PaperFacesOptions): Promise<void> {
    const files = options.fonts?.[name];
    if (files) {
      this.families.set(
        name,
        familyOf((style, bold, italic) =>
          fileFace(`${name} ${style}`, asBytes(files[style] ?? files.regular), bold, italic),
        ),
      );
      return;
    }
    const own = (['serif', 'sans', 'mono'] as const).find((known) => known === name);
    const like = own ?? SAME_WIDTH[name.toLowerCase()] ?? 'serif';
    if (!own && !SAME_WIDTH[name.toLowerCase()]) this.substituted.set(name, like);
    if (like === 'serif') {
      const { loadBundledFont } = await import('../assets/fontFiles.js');
      const [regular, bold, italic, boldItalic] = await Promise.all([
        loadBundledFont('tinos'),
        loadBundledFont('tinos-bold'),
        loadBundledFont('tinos-italic'),
        loadBundledFont('tinos-bold-italic'),
      ]);
      const bundled = { regular, bold, italic, boldItalic };
      this.families.set(
        name,
        familyOf((style, isBold, isItalic) =>
          fileFace(`serif ${style}`, bundled[style], isBold, isItalic),
        ),
      );
    } else {
      this.families.set(
        name,
        familyOf((style, bold, italic) =>
          standardFace(`${like} ${style}`, STANDARD[like][style], bold, italic),
        ),
      );
    }
  }

  face(family: string, bold: boolean, italic: boolean): PaperFace {
    const styles = this.families.get(family) ?? this.families.get('mono')!;
    return styles[bold ? (italic ? 'boldItalic' : 'bold') : italic ? 'italic' : 'regular'];
  }

  icon(family: IconFamily): PaperFace | undefined {
    return this.icons.get(family);
  }

  /**
   * A text as runs, each with a face that has its letters. What no face can
   * draw becomes a question mark and is counted for {@link warning}.
   */
  runs(source: string, face: PaperFace): Array<{ text: string; face: PaperFace }> {
    const text = source.replace(/\u00ad/g, '').normalize('NFC');
    const runs: Array<{ text: string; face: PaperFace }> = [];
    const push = (value: string, by: PaperFace): void => {
      const last = runs[runs.length - 1];
      if (last?.face === by) last.text += value;
      else runs.push({ text: value, face: by });
    };
    for (const cluster of characterClusters(text)) {
      const codePoints = Array.from(cluster, (character) => character.codePointAt(0)!);
      if (codePoints.every((codePoint) => face.covers(codePoint))) {
        push(cluster, face);
        continue;
      }
      const visible = codePoints.filter((codePoint) => !isInvisibleOrSpace(codePoint));
      if (visible.length === 0) {
        // A space of some special width: the face's own space stands in for it.
        if (/\s/u.test(cluster)) push(' ', face);
        continue;
      }
      const { text: alphabets, bold, emoji } = this.fallbacks;
      const others = face.bold ? bold : alphabets;
      const candidates = emoji ? [...others.slice(0, 1), emoji, ...others.slice(1)] : others;
      const found = [face, ...candidates].find((candidate) =>
        visible.every((codePoint) => candidate.covers(codePoint)),
      );
      if (found) {
        const drawn = Array.from(cluster).filter((character) =>
          found.covers(character.codePointAt(0)!),
        );
        push(drawn.join(''), found);
      } else {
        this.missing.add(cluster);
        push('?', face);
      }
    }
    return runs;
  }

  /** What an author should know about the faces, in plain words. */
  warnings(): string[] {
    const warnings = [...this.substituted].map(
      ([name, like]) =>
        `No font file was given for "${name}", so pages were laid out and drawn with ` +
        `${like === 'serif' ? 'a Times-like' : like === 'sans' ? 'an Arial-like' : 'a Courier-like'} face. ` +
        `Where Word has "${name}", its lines and pages will break elsewhere.`,
    );
    if (this.missing.size > 0) {
      const shown = [...this.missing].slice(0, 5).join(' ');
      warnings.push(
        `${this.missing.size} character${this.missing.size === 1 ? '' : 's'} no font could draw ` +
          `became "?": ${shown}${this.missing.size > 5 ? ' …' : ''}`,
      );
    }
    return warnings;
  }
}

function familyOf(
  make: (style: StyleName, bold: boolean, italic: boolean) => PaperFace,
): Record<StyleName, PaperFace> {
  return Object.fromEntries(
    STYLES.map(([style, bold, italic]) => [style, make(style, bold, italic)]),
  ) as Record<StyleName, PaperFace>;
}
