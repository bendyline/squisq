import type { MarkdownBlockNode, MarkdownDocument } from '../../markdown/types.js';
import { columnsOf, isPaperContainer } from './directives.js';
import {
  NUMBERING_FRONTMATTER_KEY,
  headingNumberStyles,
  readPaperNumbering,
  type PaperNumbering,
} from './numbering.js';
import {
  PAGE_SETUP_FRONTMATTER_KEY,
  pageSetupSource,
  readPageSetupInput,
  resolvePageSetup,
  type PageSetup,
  type PageSetupInput,
} from './pageSetup.js';
import {
  PAPER_STYLES_FRONTMATTER_KEY,
  readPaperStyleInputs,
  resolvePaperStyles,
  type PaperStyleInput,
  type PaperStyleSheet,
} from './paperStyles.js';

/** A document's paper settings, worked out in full. */
export interface PaperSettings {
  setup: PageSetup;
  styles: PaperStyleSheet;
  numbering: PaperNumbering;
  /** What could not be understood, in words for the author. */
  problems: string[];
}

/**
 * Settings for what a document leaves open, such as a publisher's own or those
 * of a Word file. What the document says itself comes first.
 */
export interface PaperDefaults {
  page?: PageSetupInput;
  /** By the names `squisq-paper-styles` uses. */
  styles?: Readonly<Record<string, PaperStyleInput>>;
}

/** `over` on top of `under`, setting by setting. */
export function mergePaperDefaults(
  under: PaperDefaults | undefined,
  over: PaperDefaults | undefined,
): PaperDefaults {
  const styles: Record<string, PaperStyleInput> = { ...under?.styles };
  for (const [name, style] of Object.entries(over?.styles ?? {})) {
    styles[name] = { ...styles[name], ...style };
  }
  const page: PageSetupInput = { ...under?.page, ...over?.page };
  const margins = { ...under?.page?.margins, ...over?.page?.margins };
  const rules = { ...under?.page?.rules, ...over?.page?.rules };
  if (Object.keys(margins).length > 0) page.margins = margins;
  if (Object.keys(rules).length > 0) page.rules = rules;
  return { page, styles };
}

/**
 * Whether a document asks for exact pages: it has `squisq-page-setup`,
 * `squisq-paper-styles` or `squisq-numbering`. Every other document is exported
 * as it always was.
 */
export function hasPaperSettings(doc: Pick<MarkdownDocument, 'frontmatter'>): boolean {
  const frontmatter = doc.frontmatter;
  return Boolean(
    frontmatter &&
    (frontmatter[PAGE_SETUP_FRONTMATTER_KEY] !== undefined ||
      frontmatter[PAPER_STYLES_FRONTMATTER_KEY] !== undefined ||
      frontmatter[NUMBERING_FRONTMATTER_KEY] !== undefined),
  );
}

/** A document's paper settings, with `defaults` for what it leaves open. */
export function readPaperSettings(
  doc: Pick<MarkdownDocument, 'frontmatter'>,
  defaults?: PaperDefaults,
): PaperSettings {
  const problems: string[] = [];
  const own = readPaperStyleInputs(doc.frontmatter, problems);
  const numbering = readPaperNumbering(doc.frontmatter, problems);
  const scheme = mergePaperDefaults(defaults, { styles: headingNumberStyles(numbering.headings) });
  const { styles: inputs } = mergePaperDefaults(scheme, {
    styles: Object.fromEntries(own ?? []),
  });
  const styles = resolvePaperStyles(new Map(Object.entries(inputs!)), numbering.lists);
  const source = pageSetupSource(doc.frontmatter);
  if (!source && doc.frontmatter?.[PAGE_SETUP_FRONTMATTER_KEY] !== undefined) {
    problems.push(`${PAGE_SETUP_FRONTMATTER_KEY} was left out; it needs settings such as size.`);
  }
  const input = source ? readPageSetupInput(source, PAGE_SETUP_FRONTMATTER_KEY, problems) : {};
  const line = styles.get('body').line;
  const base = defaults?.page && resolvePageSetup(defaults.page, line);
  return { setup: resolvePageSetup(input, line, base), styles, numbering, problems };
}

/** A run of pages that share a setup. */
export interface PaperSection {
  setup: PageSetup;
  blocks: MarkdownBlockNode[];
}

/**
 * A document as its sections. What stands outside every `:::section` uses the
 * document's own setup, whose `start` and first page count once, where the
 * document begins.
 */
export function splitPaperSections(
  blocks: readonly MarkdownBlockNode[],
  settings: PaperSettings,
): PaperSection[] {
  const parts: Array<{ input: PageSetupInput; blocks: MarkdownBlockNode[] }> = [];
  let open: MarkdownBlockNode[] | null = null;
  for (const block of blocks) {
    if (isPaperContainer(block, 'section')) {
      const input = readPageSetupInput(block.attributes ?? {}, ':::section', settings.problems);
      parts.push({ input, blocks: block.children });
      open = null;
    } else if (open) open.push(block);
    else {
      open = [block];
      parts.push({ input: {}, blocks: open });
    }
  }
  // Only notes or link targets between two sections make no pages of their own.
  const printed = parts.filter((part) => part.blocks.some(printsSomething));
  if (printed.length === 0) printed.push({ input: {}, blocks: [] });
  const line = settings.styles.get('body').line;
  const later: PageSetup = { ...settings.setup, start: null };
  // What is special about a first page is so for the document's, or where a section says so.
  delete later.firstHeader;
  delete later.firstFooter;
  return printed.map(({ input, blocks: inside }, index) => ({
    setup: resolvePageSetup(input, line, index === 0 ? settings.setup : later),
    blocks: inside,
  }));
}

function printsSomething(block: MarkdownBlockNode): boolean {
  return block.type !== 'footnoteDefinition' && block.type !== 'definition';
}

/** Every block of a document in reading order, with sections and columns opened. */
export function flattenPaperBlocks(blocks: readonly MarkdownBlockNode[]): MarkdownBlockNode[] {
  return blocks.flatMap((block) => {
    if (isPaperContainer(block, 'section')) return flattenPaperBlocks(block.children);
    if (isPaperContainer(block, 'columns-box')) return flattenPaperBlocks(columnsOf(block).flat());
    return [block];
  });
}
