/**
 * Sections, and what stands outside the text on their pages: headers,
 * footers, margin numbers and rules.
 *
 * Margin numbers are one frame in the header, a paragraph for each number, and
 * rules are lines anchored there. Word's own line numbers would count lines of
 * text; these number the page.
 */

import {
  HEADER_FOOTER_ALIGNS,
  formatHeaderFooterDate,
  splitHeaderFooterPlaceholders,
  type HeaderFooterContent,
  type HeaderFooterDateFormat,
  type HeaderFooterPlaceholder,
  type HeaderFooterRow,
  type PageSetup,
  type PaperStyleSheet,
} from '@bendyline/squisq/doc';
import { NS_DRAWINGML, NS_R, NS_WML, NS_WP_DRAWING } from '../../ooxml/namespaces.js';
import { escapeXml, xmlDeclaration } from '../../ooxml/xmlUtils.js';
import { lookOf } from '../../layout/inline.js';
import {
  lineNumberEdge,
  pageRules,
  type LaidOutPaper,
  type RunningLines,
} from '../../layout/layout.js';
import type { PaperLineMark } from '../../layout/types.js';
import type { WordBlocks } from './blocks.js';
import { changedSection, type StoryType } from './fillTemplate.js';
import { runningTabs, wordNumberFormat, wordStyle } from './styles.js';
import type { WordTemplate } from './template.js';
import {
  field,
  run,
  spacer,
  storyXml,
  twips,
  type WordBlock,
  type WordParagraph,
} from './wordml.js';

const NS_SHAPE = 'http://schemas.microsoft.com/office/word/2010/wordprocessingShape';
const EMU = 12700;
/** Wide enough for three digits in any size a margin takes. */
const NUMBER_WIDTH = 36;

/** Word's pattern for each form of `{[date]}`. */
const DATE_PATTERNS: Record<HeaderFooterDateFormat, string> = {
  long: 'MMMM d, yyyy',
  short: 'M/d/yyyy',
  iso: 'yyyy-MM-dd',
};

export interface StoryFile {
  kind: 'header' | 'footer';
  /** Within `word/`, e.g. `header2.xml`. */
  name: string;
  xml: string;
  /** In the document's relationships. */
  relId: string;
}

export interface StoryFiles {
  /** Starts a part, so that links written until the next one belong to it. */
  open(kind: 'header' | 'footer'): { name: string; relId: string };
  close(file: StoryFile): void;
}

export class WordSections {
  private nextDrawing = 100_000;

  constructor(
    private readonly blocks: WordBlocks,
    private readonly laidOut: LaidOutPaper,
    private readonly files: StoryFiles,
    private readonly now: Date,
    private readonly template: WordTemplate | null = null,
  ) {}

  private get styles(): PaperStyleSheet {
    return this.laidOut.context.styles;
  }

  /** The properties of one section, with its headers and footers written. */
  section(index: number): string {
    const { setup } = this.laidOut.layout.sections[index]!;
    const lines = this.laidOut.running[index]!;
    if (this.template) {
      const own = this.ownStories(index);
      const story = (kind: 'header' | 'footer') => (type: StoryType) =>
        this.story(setup, lines, type, kind);
      return changedSection(this.template, {
        setup,
        different: lines.different,
        isFirst: index === 0,
        story: {
          ...(own.header ? { header: story('header') } : {}),
          ...(own.footer ? { footer: story('footer') } : {}),
        },
      });
    }
    const references = [
      ...this.stories(setup, lines, 'default'),
      ...(lines.different ? this.stories(setup, lines, 'first') : []),
    ];
    const landscape = setup.width > setup.height ? ' w:orient="landscape"' : '';
    const { top, right, bottom, left } = setup.margins;
    const format = setup.pages === 'decimal' ? '' : ` w:fmt="${wordNumberFormat(setup.pages)}"`;
    const start = setup.start === null ? '' : ` w:start="${setup.start}"`;
    return (
      `<w:sectPr>${references.join('')}<w:type w:val="nextPage"/>` +
      `<w:pgSz w:w="${twips(setup.width)}" w:h="${twips(setup.height)}"${landscape}/>` +
      `<w:pgMar w:top="${twips(top)}" w:right="${twips(right)}" w:bottom="${twips(bottom)}"` +
      ` w:left="${twips(left)}" w:header="${twips(setup.headerDistance)}"` +
      ` w:footer="${twips(setup.footerDistance)}" w:gutter="0"/>` +
      (format || start ? `<w:pgNumType${format}${start}/>` : '') +
      `<w:cols w:space="720"/>${lines.different ? '<w:titlePg/>' : ''}</w:sectPr>`
    );
  }

  private stories(setup: PageSetup, lines: RunningLines, type: StoryType): string[] {
    return (['header', 'footer'] as const).map(
      (kind) =>
        `<w:${kind}Reference w:type="${type}" r:id="${this.story(setup, lines, type, kind)}"/>`,
    );
  }

  /** What the document says itself, in place of what a supplied file has there. */
  private ownStories(index: number): { header: boolean; footer: boolean } {
    const { setup } = this.laidOut.layout.sections[index]!;
    const lines = this.laidOut.running[index]!;
    const { rules } = setup;
    // Margin numbers and rules are kept in the header.
    const marks =
      setup.lineNumbers !== null || Object.values(rules).some((rule) => rule !== 'none');
    const says = (...values: unknown[]): boolean => values.some((value) => value !== undefined);
    return {
      header: marks || lines.header !== null || says(setup.header, setup.firstHeader),
      footer: lines.footer !== null || says(setup.footer, setup.firstFooter),
    };
  }

  /** Write one header or footer. Returns the id the section finds it by. */
  private story(
    setup: PageSetup,
    lines: RunningLines,
    type: StoryType,
    kind: 'header' | 'footer',
  ): string {
    const isFirst = type === 'first';
    const shown = {
      header: isFirst ? lines.firstHeader : lines.header,
      footer: isFirst ? lines.firstFooter : lines.footer,
    };
    const file = this.files.open(kind);
    const blocks: WordBlock[] = this.rows(shown[kind], kind, setup);
    if (kind === 'header') {
      const ink = this.laidOut.context.spans.ink;
      const rules = pageRules(setup, shown, this.styles, ink).map((rule) => this.line(rule));
      if (blocks.length === 0) blocks.push(spacer(1));
      const first = blocks[0] as WordParagraph;
      first.runs = rules.join('') + first.runs;
      blocks.unshift(...this.numbers(setup));
    }
    if (blocks.length === 0) blocks.push(spacer(1));
    const element = kind === 'header' ? 'hdr' : 'ftr';
    const xml =
      `${xmlDeclaration()}<w:${element} xmlns:w="${NS_WML}" xmlns:r="${NS_R}"` +
      ` xmlns:wp="${NS_WP_DRAWING}" xmlns:a="${NS_DRAWINGML}" xmlns:wps="${NS_SHAPE}">` +
      `${storyXml(blocks, true)}</w:${element}>`;
    this.files.close({ kind, name: file.name, relId: file.relId, xml });
    return file.relId;
  }

  /** A header's or footer's rows, their parts set apart by tabs. */
  private rows(
    content: HeaderFooterContent | null,
    kind: 'header' | 'footer',
    setup: PageSetup,
  ): WordParagraph[] {
    const width = setup.width - setup.margins.left - setup.margins.right;
    const usual = this.laidOut.context.width;
    const tabs = this.template?.has(kind)
      ? { tabs: runningTabs(width) }
      : Math.abs(width - usual) < 0.05
        ? {}
        : {
            tabs:
              `<w:tab w:val="clear" w:pos="${Math.round(usual * 10)}"/>` +
              `<w:tab w:val="clear" w:pos="${Math.round(usual * 20)}"/>${runningTabs(width)}`,
          };
    return (content?.rows ?? []).map((row) => {
      const parts = HEADER_FOOTER_ALIGNS.filter((align) => row[align]);
      const only = parts.length === 1 ? parts[0]! : null;
      const runs = only
        ? this.part(row, only, kind)
        : this.part(row, 'left', kind) +
          run('\t') +
          this.part(row, 'center', kind) +
          (row.right ? run('\t') + this.part(row, 'right', kind) : '');
      return {
        kind: 'paragraph',
        props: {
          style: wordStyle(kind).id,
          ...(only && only !== 'left' ? { align: only } : {}),
          ...(only ? {} : tabs),
        },
        runs,
      };
    });
  }

  private part(
    row: HeaderFooterRow,
    align: (typeof HEADER_FOOTER_ALIGNS)[number],
    kind: 'header' | 'footer',
  ): string {
    const nodes = row[align];
    if (!nodes) return '';
    const look = lookOf(this.styles.get(kind), this.laidOut.context.spans.ink);
    return this.blocks.runs(nodes, look, this.blocks.base(kind), (text, props) =>
      splitHeaderFooterPlaceholders(text)
        .map((part) => (typeof part === 'string' ? run(part, props) : this.filled(part, props)))
        .join(''),
    );
  }

  private filled(placeholder: HeaderFooterPlaceholder, props: string): string {
    const { pages } = this.laidOut.layout;
    switch (placeholder.kind) {
      case 'page':
        return field(' PAGE ', run(pages[0]!.label, props), props);
      case 'pages':
        return field(' NUMPAGES \\* Arabic ', run(String(pages.length), props), props);
      default: {
        const date = formatHeaderFooterDate(this.now, placeholder.format);
        const pattern = DATE_PATTERNS[placeholder.format ?? 'long'];
        return field(` DATE \\@ "${pattern}" `, run(date, props), props);
      }
    }
  }

  // ── Margin numbers and rules ────────────────────────────────────────────

  private numbers(setup: PageSetup): WordParagraph[] {
    if (!setup.lineNumbers) return [];
    const { count, pitch } = setup.lineNumbers;
    const left = lineNumberEdge(setup) - NUMBER_WIDTH;
    const frame =
      `<w:framePr w:w="${twips(NUMBER_WIDTH)}" w:h="${twips(count * pitch)}" w:hRule="exact"` +
      ` w:wrap="around" w:vAnchor="page" w:hAnchor="page" w:x="${twips(left)}"` +
      ` w:y="${twips(setup.margins.top)}"/>`;
    const own = this.styles.get('line-number').line;
    return Array.from({ length: count }, (_, index) => ({
      kind: 'paragraph',
      props: {
        style: wordStyle('line-number').id,
        frame,
        widowControl: false,
        ...(own === pitch ? {} : { spacing: { line: pitch } }),
      },
      runs: run(String(index + 1)),
    }));
  }

  /** A straight line at a place on the page, behind the text. */
  private line(rule: PaperLineMark): string {
    const id = this.nextDrawing++;
    const width = Math.round((rule.x2 - rule.x1) * EMU);
    const height = Math.round((rule.y2 - rule.y1) * EMU);
    const at = (axis: 'H' | 'V', offset: number): string =>
      `<wp:position${axis} relativeFrom="page"><wp:posOffset>${Math.round(offset * EMU)}</wp:posOffset></wp:position${axis}>`;
    return (
      `<w:r><w:drawing><wp:anchor distT="0" distB="0" distL="0" distR="0" simplePos="0"` +
      ` relativeHeight="${id}" behindDoc="1" locked="0" layoutInCell="1" allowOverlap="1">` +
      `<wp:simplePos x="0" y="0"/>${at('H', rule.x1)}${at('V', rule.y1)}` +
      `<wp:extent cx="${width}" cy="${height}"/><wp:effectExtent l="0" t="0" r="0" b="0"/>` +
      `<wp:wrapNone/><wp:docPr id="${id}" name="Rule ${id}"/><wp:cNvGraphicFramePr/>` +
      `<a:graphic><a:graphicData uri="${NS_SHAPE}"><wps:wsp><wps:cNvCnPr/><wps:spPr>` +
      `<a:xfrm><a:off x="0" y="0"/><a:ext cx="${width}" cy="${height}"/></a:xfrm>` +
      `<a:prstGeom prst="line"><a:avLst/></a:prstGeom>` +
      `<a:ln w="${Math.round(rule.thickness * EMU)}"><a:solidFill>` +
      `<a:srgbClr val="${escapeXml(rule.color)}"/></a:solidFill></a:ln></wps:spPr><wps:bodyPr/>` +
      `</wps:wsp></a:graphicData></a:graphic></wp:anchor></w:drawing></w:r>`
    );
  }
}
