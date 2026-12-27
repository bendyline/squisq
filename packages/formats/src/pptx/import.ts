/**
 * PPTX import — PresentationML (.pptx) → MarkdownDocument.
 *
 * Reuses the shared ooxml/ reader. Reads slide order from
 * `ppt/presentation.xml` (`<p:sldIdLst>`), resolves each slide part via
 * relationships, and converts each slide to: an H2 of its title (the title
 * placeholder, else the one text box set clearly larger than the rest, else
 * "Slide N"), the remaining text as paragraphs and lists — a paragraph is a
 * list item only when it has a bullet or number, or sits in a body
 * placeholder, which bullets by default — and any slide tables
 * (`<a:tbl>`) as markdown tables. Text lives in the DrawingML namespace
 * (`a:p` / `a:r` / `a:t`) inside PresentationML shapes (`p:sp`).
 *
 * Theme + layout inference (default ON): the deck's theme part is compiled
 * into a Squisq custom theme and carried in the returned document's
 * frontmatter (`squisq-custom-themes` + `squisq-theme`); slide layouts are
 * classified against the built-in template set, distinctive ones become
 * `squisq-custom-templates` definitions, and each slide's heading is
 * annotated (`{[templateName …]}`) per its layout's verdict. Pass
 * `inferTheme: false` / `inferLayouts: false` for legacy plain imports.
 * Inference never fails an import — extraction errors degrade to plain
 * output with a console warning.
 */

import type {
  HeadingTemplateAnnotation,
  MarkdownAlertKind,
  MarkdownBlockNode,
  MarkdownDocument,
  MarkdownImage,
  MarkdownInlineNode,
  MarkdownListItem,
  MarkdownTable,
  MarkdownTableCell,
  MarkdownTableRow,
} from '@bendyline/squisq/markdown';
import { MARKDOWN_ALERT_KINDS, stringifyMarkdown } from '@bendyline/squisq/markdown';
import type { CustomTemplateDefinition, Theme } from '@bendyline/squisq/schemas';
import {
  getPartBinary,
  getPartRelationships,
  getPartXml,
  openPackage,
  requireMainPartPath,
} from '../ooxml/reader.js';
import type { OoxmlOpenOptions } from '../ooxml/reader.js';
import type { OoxmlPackage } from '../ooxml/types.js';
import { NS_DRAWINGML, NS_PML, NS_R } from '../ooxml/namespaces.js';
import { attrNS, baseDirOf, resolveTarget } from '../ooxml/readUtils.js';
import type { ContentContainer } from '@bendyline/squisq/storage';
import { alertBlockquote } from '../shared/alerts.js';
import { buildContainer } from '../shared/container.js';
import { extToMime } from '../shared/images.js';
import type { ExtractedFileTheme } from '../infer/types.js';
import type { AnalyzedLayout, PptxLayoutInference } from './layouts.js';
import { SlideChromeCollector } from './headerFooterImport.js';
import { alertGroupName } from './styles.js';
import { HEADER_FOOTER_FRONTMATTER_KEYS } from '@bendyline/squisq/doc';

/** Conventional main part path; the root `officeDocument` rel wins when present. */
const PPTX_MAIN_PART = 'ppt/presentation.xml';

export interface PptxImportOptions extends OoxmlOpenOptions {
  /**
   * Whether to extract embedded slide images into the document as image nodes
   * (referencing `images/imageN.ext`). When false, pictures are ignored so the
   * markdown never carries dangling image references with no backing container.
   * `pptxToContainer` forces this on. Default: false.
   */
  extractImages?: boolean;
  /**
   * Infer a Squisq theme from the deck's theme part (colors + fonts) and
   * carry it in the returned document's frontmatter (`squisq-custom-themes`
   * + `squisq-theme`). Default: true — pass false for an import with no
   * theme frontmatter.
   */
  inferTheme?: boolean;
  /**
   * Derive custom layout templates from the deck's slide layouts/masters
   * (`squisq-custom-templates` frontmatter) and annotate slide headings
   * with matching built-in or generated templates. Default: true.
   */
  inferLayouts?: boolean;
}

/**
 * Per-import mutable state used to collect embedded images across slides.
 * Mirrors the docx import context's `extractedImages` / `imageCounter`.
 */
interface ImportContext {
  pkg: OoxmlPackage;
  extractImages: boolean;
  /** Collected image files: `images/imageN.ext` → { data, mimeType } */
  extractedImages: Map<string, { data: ArrayBuffer; mimeType: string }>;
  imageCounter: number;
  /** Layout analysis when `inferLayouts` is on. */
  inference?: PptxLayoutInference;
  /** Generated custom templates actually referenced by ≥1 slide annotation. */
  usedCustomTemplates: Map<string, CustomTemplateDefinition>;
  /** Header/footer shapes, kept out of the slides' body text. */
  chrome: SlideChromeCollector;
}

async function orderedSlidePaths(pkg: OoxmlPackage, mainPart: string): Promise<string[]> {
  const pres = await getPartXml(pkg, mainPart);
  if (!pres) {
    throw new Error(`Invalid PPTX package: presentation part "${mainPart}" could not be parsed.`);
  }
  const rels = await getPartRelationships(pkg, mainPart);
  const relById = new Map(rels.map((r) => [r.id, r.target]));
  const out: string[] = [];
  const ids = pres.getElementsByTagNameNS(NS_PML, 'sldId');
  for (let i = 0; i < ids.length; i++) {
    const rid = attrNS(ids[i]!, NS_R, 'id', 'r:id');
    const target = rid ? relById.get(rid) : undefined;
    if (target) out.push(resolveTarget(baseDirOf(mainPart), target));
  }
  return out;
}

/** A paragraph's text runs (`a:t`), with a newline for each line break (`a:br`) between them. */
function paragraphText(para: Element): string {
  const nodes = para.getElementsByTagNameNS(NS_DRAWINGML, '*');
  let s = '';
  for (let i = 0; i < nodes.length; i++) {
    const node = nodes[i]!;
    if (node.localName === 't') s += node.textContent ?? '';
    else if (node.localName === 'br') s += '\n';
  }
  return s.trim();
}

/** Text for a place that holds one line: a heading, a table cell, a template parameter. */
function onOneLine(text: string): string {
  return text.replace(/\s*\n\s*/g, ' ');
}

/** A paragraph's text as Markdown, its line breaks kept. */
function textWithBreaks(text: string): MarkdownInlineNode[] {
  return text
    .split(/\s*\n\s*/)
    .flatMap((line, index): MarkdownInlineNode[] => [
      ...(index > 0 ? [{ type: 'break' as const }] : []),
      { type: 'text', value: line },
    ]);
}

/** One paragraph of a slide's text, with its list formatting. */
interface SlideParagraph {
  text: string;
  /** `bullet`/`number` for a list item, null for a plain paragraph. */
  list: 'bullet' | 'number' | null;
  /** A ☐ / ☑ bullet: the deck's (or Squisq's) task-list marker. */
  checked?: boolean;
}

/** The first child element of `parent` named `local` in DrawingML. */
function drawingChild(parent: Element | undefined, local: string): Element | undefined {
  if (!parent) return undefined;
  for (let i = 0; i < parent.childNodes.length; i++) {
    const node = parent.childNodes[i] as Element;
    if (node.nodeType === 1 && node.localName === local && node.namespaceURI === NS_DRAWINGML) {
      return node;
    }
  }
  return undefined;
}

/** The kind of list each DrawingML bullet makes; `buNone` makes none. */
const BULLETS = new Map<string, SlideParagraph['list']>([
  ['buNone', null],
  ['buAutoNum', 'number'],
  ['buChar', 'bullet'],
  ['buBlip', 'bullet'],
]);

/** The bullet that a paragraph's or a list level's `properties` set, if they say. */
function bulletOf(properties: Element | undefined): Element | undefined {
  return [...BULLETS.keys()].map((name) => drawingChild(properties, name)).find(Boolean);
}

/**
 * A paragraph and whether it is a list item: an explicit bullet character or
 * auto-number makes it one, `buNone` makes it plain. Where the paragraph does
 * not say, the list style of its shape does, and otherwise the kind of shape
 * (a body placeholder bullets by default; a text box does not).
 */
function slideParagraph(
  para: Element,
  listStyle: Element | undefined,
  bulletByDefault: boolean,
): SlideParagraph {
  const own = drawingChild(para, 'pPr');
  const level = Number(own?.getAttribute('lvl') ?? 0) + 1;
  const bullet = bulletOf(own) ?? bulletOf(drawingChild(listStyle, `lvl${level}pPr`));
  const marker = bullet?.getAttribute('char') ?? '';
  const list = bullet ? (BULLETS.get(bullet.localName) ?? null) : bulletByDefault ? 'bullet' : null;
  return {
    text: paragraphText(para),
    list,
    ...(list && (marker === '☐' || marker === '☑') ? { checked: marker === '☑' } : {}),
  };
}

/** The largest run size in a shape (hundredths of a point), 0 when none is set. */
function shapeTextSize(sp: Element): number {
  let size = 0;
  for (const tag of ['rPr', 'endParaRPr']) {
    const props = sp.getElementsByTagNameNS(NS_DRAWINGML, tag);
    for (let i = 0; i < props.length; i++) {
      size = Math.max(size, Number(props[i]!.getAttribute('sz')) || 0);
    }
  }
  return size;
}

/**
 * Whether a shape's paragraphs are list items unless they say otherwise. In
 * PowerPoint only a body placeholder bullets by default; a text box or any
 * other described shape does not. A shape with no description at all
 * (`p:nvSpPr` missing) cannot be told apart, and keeps the bullets every
 * shape got before.
 */
function bulletsByDefault(sp: Element): boolean {
  const ph = sp.getElementsByTagNameNS(NS_PML, 'ph')[0];
  if (ph) {
    const type = ph.getAttribute('type') ?? '';
    return type === '' || type === 'body' || type === 'obj';
  }
  return sp.getElementsByTagNameNS(NS_PML, 'nvSpPr').length === 0;
}

function isTitleShape(sp: Element): boolean {
  const ph = sp.getElementsByTagNameNS(NS_PML, 'ph');
  if (!ph.length) return false;
  const type = ph[0]!.getAttribute('type');
  return type === 'title' || type === 'ctrTitle';
}

function tableToMarkdown(tbl: Element): MarkdownTable {
  const rows: MarkdownTableRow[] = [];
  const trs = tbl.getElementsByTagNameNS(NS_DRAWINGML, 'tr');
  for (let r = 0; r < trs.length; r++) {
    const tcs = trs[r]!.getElementsByTagNameNS(NS_DRAWINGML, 'tc');
    const cells: MarkdownTableCell[] = [];
    for (let c = 0; c < tcs.length; c++) {
      const paras = tcs[c]!.getElementsByTagNameNS(NS_DRAWINGML, 'p');
      const text = Array.from({ length: paras.length }, (_, i) =>
        onOneLine(paragraphText(paras[i]!)),
      )
        .filter(Boolean)
        .join(' ');
      cells.push({
        type: 'tableCell',
        ...(r === 0 ? { isHeader: true } : {}),
        children: text ? [{ type: 'text', value: text }] : [],
      });
    }
    rows.push({ type: 'tableRow', children: cells });
  }
  return { type: 'table', children: rows };
}

/**
 * Extract every `<p:pic>` picture in a slide as an image node, reading the
 * `<a:blip r:embed>` relationship, resolving it to the media part, and copying
 * the bytes into `ctx.extractedImages` under `images/imageN.ext`.
 */
async function extractSlideImages(
  doc: Document,
  slidePath: string,
  ctx: ImportContext,
): Promise<MarkdownImage[]> {
  const rels = await getPartRelationships(ctx.pkg, slidePath);
  const relById = new Map(rels.map((r) => [r.id, r.target]));
  const baseDir = baseDirOf(slidePath);

  const images: MarkdownImage[] = [];
  const pics = doc.getElementsByTagNameNS(NS_PML, 'pic');
  for (let i = 0; i < pics.length; i++) {
    const pic = pics[i]!;
    const blips = pic.getElementsByTagNameNS(NS_DRAWINGML, 'blip');
    if (!blips.length) continue;
    const embed = attrNS(blips[0]!, NS_R, 'embed', 'r:embed');
    if (!embed) continue;
    const target = relById.get(embed);
    if (!target) continue;

    const mediaPath = resolveTarget(baseDir, target);
    const data = await getPartBinary(ctx.pkg, mediaPath);
    if (!data) continue;

    const dot = mediaPath.lastIndexOf('.');
    const ext = dot !== -1 ? mediaPath.slice(dot).toLowerCase() : '.png';
    const mimeType = extToMime(ext);

    ctx.imageCounter++;
    const imagePath = `images/image${ctx.imageCounter}${ext}`;
    ctx.extractedImages.set(imagePath, { data, mimeType });

    // Alt text from the picture's non-visual properties (descr, then name).
    const cNvPrs = pic.getElementsByTagNameNS(NS_PML, 'cNvPr');
    const alt =
      (cNvPrs.length ? cNvPrs[0]!.getAttribute('descr') || cNvPrs[0]!.getAttribute('name') : '') ||
      'Image';

    images.push({ type: 'image', url: imagePath, alt });
  }
  return images;
}

// ── Layout-verdict annotation building ───────────────────────────────

/** One non-title text shape on a slide, with its placeholder identity. */
interface SlideTextEntry {
  rawType: string;
  idx: number;
  texts: string[];
  paragraphs: SlideParagraph[];
  /** Largest run size, hundredths of a point (0 when inherited). */
  size: number;
  /** The alert whose group holds this shape; its shapes share one object. */
  alert?: SlideAlert;
}

interface SlideAlert {
  group: Element;
  kind: MarkdownAlertKind;
}

/** The alert `sp` is part of, when it stands in a group export named for one. */
function alertHolding(sp: Element, previous: SlideAlert | undefined): SlideAlert | undefined {
  const group = sp.parentElement;
  if (group?.localName !== 'grpSp') return undefined;
  if (previous?.group === group) return previous;
  const name = group.getElementsByTagNameNS(NS_PML, 'cNvPr')[0]?.getAttribute('name');
  const kind = MARKDOWN_ALERT_KINDS.find((candidate) => alertGroupName(candidate) === name);
  return kind ? { group, kind } : undefined;
}

/** Annotation params live on a single heading line — flatten whitespace. */
function cleanParamText(text: string): string {
  return text.replace(/\s+/g, ' ').trim();
}

/**
 * Turn a slide's layout verdict into a heading annotation, downgrading to
 * plain when the slide lacks the content the template needs (a bare
 * annotation without its essential params renders an empty card in the
 * player path, which never derives inputs for annotated blocks).
 */
function buildSlideAnnotation(
  analyzed: AnalyzedLayout | undefined,
  entries: SlideTextEntry[],
  images: MarkdownImage[],
  ctx: ImportContext,
): { annotation?: HeadingTemplateAnnotation; omitted: Set<SlideTextEntry> } {
  const omitted = new Set<SlideTextEntry>();
  if (!analyzed) return { omitted };
  const verdict = analyzed.verdict;

  if (verdict.kind === 'custom') {
    ctx.usedCustomTemplates.set(verdict.def.name, verdict.def);
    return { annotation: { template: verdict.def.name }, omitted };
  }
  if (verdict.kind !== 'builtin') return { omitted };

  switch (verdict.paramSpec) {
    case 'titleSubtitle': {
      const sub = entries.find((e) => e.rawType === 'subTitle');
      const subtitle = sub ? cleanParamText(sub.texts.join(' ')) : '';
      // The subtitle moves into the card; keep it out of the bullets.
      if (sub && subtitle) omitted.add(sub);
      return {
        annotation: {
          template: verdict.template,
          ...(subtitle ? { params: { subtitle } } : {}),
        },
        omitted,
      };
    }
    case 'comparisonPairs': {
      if (!verdict.columns) return { omitted };
      const textAt = (idx: number | undefined): string[] =>
        idx === undefined ? [] : (entries.find((e) => e.idx === idx)?.texts ?? []);
      const side = (idxs: number[]): string => {
        const header = cleanParamText(textAt(idxs[0])[0] ?? '');
        const body = cleanParamText(textAt(idxs[1])[0] ?? '');
        return header ? (body ? `${header}|${body}` : header) : '';
      };
      const left = side(verdict.columns.left);
      const right = side(verdict.columns.right);
      // twoColumn requires both labels — a bare annotation renders nothing.
      if (!left || !right) return { omitted };
      return { annotation: { template: 'twoColumn', params: { left, right } }, omitted };
    }
    case 'featureImage': {
      const image = images[0];
      if (!image) return { omitted };
      const params: Record<string, string> = { imageSrc: image.url };
      if (image.alt && image.alt !== 'Image') params.imageAlt = cleanParamText(image.alt);
      return { annotation: { template: verdict.template, params }, omitted };
    }
    case 'photoGridGate': {
      if (images.length < 2) return { omitted };
      return {
        annotation: {
          template: 'photoGrid',
          params: { images: images.map((i) => i.url).join(',') },
        },
        omitted,
      };
    }
    default:
      return { annotation: { template: verdict.template }, omitted };
  }
}

/** Plain paragraphs stay paragraphs; each run of list items is one list (numbered when its first item is). */
function paragraphBlocks(paragraphs: readonly SlideParagraph[]): MarkdownBlockNode[] {
  const out: MarkdownBlockNode[] = [];
  let list: { ordered: boolean; items: MarkdownListItem[] } | null = null;
  const flush = () => {
    if (list) out.push({ type: 'list', ordered: list.ordered, children: list.items });
    list = null;
  };
  for (const paragraph of paragraphs) {
    const content: MarkdownBlockNode = {
      type: 'paragraph',
      children: textWithBreaks(paragraph.text),
    };
    if (!paragraph.list) {
      flush();
      out.push(content);
      continue;
    }
    list ??= { ordered: paragraph.list === 'number', items: [] };
    list.items.push({
      type: 'listItem',
      ...(paragraph.checked !== undefined ? { checked: paragraph.checked } : {}),
      children: [content],
    });
  }
  flush();
  return out;
}

async function convertSlide(
  path: string,
  index: number,
  ctx: ImportContext,
): Promise<MarkdownBlockNode[]> {
  const pkg = ctx.pkg;
  const doc = await getPartXml(pkg, path);
  if (!doc) return [];
  const out: MarkdownBlockNode[] = [];

  let title = '';
  const entries: SlideTextEntry[] = [];
  const shapes = doc.getElementsByTagNameNS(NS_PML, 'sp');
  for (let s = 0; s < shapes.length; s++) {
    const sp = shapes[s]!;
    if (ctx.chrome.take(sp, index)) continue;
    const txBody = sp.getElementsByTagNameNS(NS_PML, 'txBody');
    if (!txBody.length) continue;
    const paras = txBody[0]!.getElementsByTagNameNS(NS_DRAWINGML, 'p');
    const listStyle = drawingChild(txBody[0], 'lstStyle');
    const bulletByDefault = bulletsByDefault(sp);
    const paragraphs: SlideParagraph[] = [];
    for (let p = 0; p < paras.length; p++) {
      const paragraph = slideParagraph(paras[p]!, listStyle, bulletByDefault);
      if (paragraph.text) paragraphs.push(paragraph);
    }
    const texts = paragraphs.map((paragraph) => onOneLine(paragraph.text));
    if (texts.length === 0) continue;
    if (isTitleShape(sp) && !title) {
      title = texts.join(' ');
      continue;
    }
    const phs = sp.getElementsByTagNameNS(NS_PML, 'ph');
    const rawType = phs.length ? (phs[0]!.getAttribute('type') ?? '') : '';
    const idxRaw = phs.length ? phs[0]!.getAttribute('idx') : null;
    const idx = idxRaw ? parseInt(idxRaw, 10) || 0 : 0;
    const alert = alertHolding(sp, entries[entries.length - 1]?.alert);
    entries.push({
      rawType,
      idx,
      texts,
      paragraphs,
      size: shapeTextSize(sp),
      ...(alert ? { alert } : {}),
    });
  }

  // No title placeholder (a deck built from text boxes, as Squisq's own
  // exports are): the one short, non-list text box set clearly larger than
  // every other is the title, rather than "Slide N" over the whole slide.
  if (!title && entries.length > 1) {
    const largest = entries.reduce((a, b) => (b.size > a.size ? b : a));
    const clearlyLargest = entries.every((entry) => entry === largest || entry.size < largest.size);
    const titleText = largest.texts.join(' ');
    if (
      largest.size > 0 &&
      clearlyLargest &&
      titleText.length <= 150 &&
      largest.paragraphs.every((paragraph) => !paragraph.list)
    ) {
      title = titleText;
      entries.splice(entries.indexOf(largest), 1);
    }
  }

  // Images are extracted before annotation building so feature/photoGrid
  // params can reference their container paths; they still land after the
  // bullet list in the output, unchanged.
  const images = ctx.extractImages ? await extractSlideImages(doc, path, ctx) : [];

  const layoutPath = ctx.inference?.layoutPathBySlide.get(path);
  const analyzed = layoutPath ? ctx.inference?.byLayoutPath.get(layoutPath) : undefined;
  const { annotation, omitted } = buildSlideAnnotation(analyzed, entries, images, ctx);

  out.push({
    type: 'heading',
    depth: 2,
    children: [{ type: 'text', value: title || `Slide ${index + 1}` }],
    ...(annotation ? { templateAnnotation: annotation } : {}),
  });

  // The body as written, an alert's shapes apart. A list runs on across
  // shapes: a two-column layout's columns are one list whose items its
  // template deals into the columns.
  const body = entries.filter((entry) => !omitted.has(entry));
  for (let start = 0; start < body.length;) {
    const { alert } = body[start]!;
    let end = start + 1;
    while (end < body.length && body[end]!.alert === alert) end++;
    const paragraphs = body.slice(start, end).flatMap((entry) => entry.paragraphs);
    out.push(
      ...(alert
        ? [
            alertBlockquote(
              alert.kind,
              onOneLine(paragraphs[0]!.text),
              paragraphBlocks(paragraphs.slice(1)),
            ),
          ]
        : paragraphBlocks(paragraphs)),
    );
    start = end;
  }

  // Embedded pictures land after the bullet list and before any tables.
  for (const image of images) {
    out.push({ type: 'paragraph', children: [image] });
  }

  const tbls = doc.getElementsByTagNameNS(NS_DRAWINGML, 'tbl');
  for (let t = 0; t < tbls.length; t++) out.push(tableToMarkdown(tbls[t]!));

  return out;
}

function warnInferenceFailure(step: string, err: unknown): void {
  const message = err instanceof Error ? err.message : String(err);
  console.warn(`pptx import: ${step} failed; importing without it — ${message}`);
}

async function importDocument(
  pkg: OoxmlPackage,
  options: PptxImportOptions,
): Promise<{ doc: MarkdownDocument; ctx: ImportContext }> {
  const ctx: ImportContext = {
    pkg,
    extractImages: options.extractImages ?? false,
    extractedImages: new Map(),
    imageCounter: 0,
    usedCustomTemplates: new Map(),
    chrome: new SlideChromeCollector(),
  };

  const inferTheme = options.inferTheme !== false;
  const inferLayouts = options.inferLayouts !== false;

  // All inference modules load lazily so a plain import stays light, and
  // every inference step degrades to a warning rather than failing the import.
  let extraction: ExtractedFileTheme | null = null;
  if (inferTheme || inferLayouts) {
    try {
      const { extractPptxTheme } = await import('../infer/extract.js');
      extraction = await extractPptxTheme(pkg);
    } catch (err: unknown) {
      warnInferenceFailure('theme extraction', err);
    }
  }

  let theme: Theme | undefined;
  if (inferTheme && extraction) {
    try {
      const { compileExtractedTheme } = await import('../infer/mapTheme.js');
      theme = compileExtractedTheme(extraction).theme;
    } catch (err: unknown) {
      warnInferenceFailure('theme compilation', err);
    }
  }

  if (inferLayouts) {
    try {
      const { analyzePptxLayouts } = await import('./layouts.js');
      const { colorHintsFromExtraction } = await import('../infer/mapTheme.js');
      ctx.inference = await analyzePptxLayouts(pkg, {
        colors: extraction ? colorHintsFromExtraction(extraction) : {},
      });
    } catch (err: unknown) {
      warnInferenceFailure('layout inference', err);
    }
  }

  const mainPart = requireMainPartPath(pkg, PPTX_MAIN_PART, 'PPTX');
  const paths = await orderedSlidePaths(pkg, mainPart);
  const children: MarkdownBlockNode[] = [];
  for (let i = 0; i < paths.length; i++) {
    children.push(...(await convertSlide(paths[i]!, i, ctx)));
  }
  const doc: MarkdownDocument = { type: 'document', children };

  const frontmatter: Record<string, unknown> = {};
  if (theme || ctx.usedCustomTemplates.size > 0) {
    const {
      writeCustomThemesToFrontmatter,
      writeCustomTemplatesToFrontmatter,
      FRONTMATTER_CUSTOM_THEMES_KEY,
      FRONTMATTER_CUSTOM_TEMPLATES_KEY,
    } = await import('@bendyline/squisq/doc');
    if (theme) {
      const payload = writeCustomThemesToFrontmatter([theme]);
      if (payload) {
        frontmatter[FRONTMATTER_CUSTOM_THEMES_KEY] = payload;
        // The doc-level selector `resolveThemeForDoc` reads — activates the
        // inferred theme without any global registration.
        frontmatter['squisq-theme'] = theme.id;
      }
    }
    if (ctx.usedCustomTemplates.size > 0) {
      const payload = writeCustomTemplatesToFrontmatter([...ctx.usedCustomTemplates.values()]);
      if (payload) frontmatter[FRONTMATTER_CUSTOM_TEMPLATES_KEY] = payload;
    }
  }
  // A deck numbered from 0 has an unnumbered cover first.
  const firstSlideNum = (await getPartXml(pkg, mainPart))?.documentElement?.getAttribute(
    'firstSlideNum',
  );
  const numbered = paths.length - (firstSlideNum === '0' ? 1 : 0);
  const { header, footer } = ctx.chrome.result(paths.length, numbered);
  if (header) frontmatter[HEADER_FOOTER_FRONTMATTER_KEYS.header] = header;
  if (footer) frontmatter[HEADER_FOOTER_FRONTMATTER_KEYS.footer] = footer;
  if (Object.keys(frontmatter).length > 0) doc.frontmatter = frontmatter;

  return { doc, ctx };
}

export async function pptxToMarkdownDoc(
  data: ArrayBuffer | Blob,
  options: PptxImportOptions = {},
): Promise<MarkdownDocument> {
  const pkg = await openPackage(data, options);
  const { doc } = await importDocument(pkg, options);
  return doc;
}

/**
 * Convert a .pptx file to a ContentContainer with markdown + extracted images.
 *
 * The container holds the primary markdown document plus every embedded slide
 * image under `images/` (e.g. `images/image1.png`). Image extraction is always
 * forced on here so the markdown's image references resolve inside the
 * container. Mirrors `docxToContainer`.
 */
export async function pptxToContainer(
  data: ArrayBuffer | Blob,
  options: PptxImportOptions = {},
): Promise<ContentContainer> {
  const pkg = await openPackage(data, options);
  const { doc, ctx } = await importDocument(pkg, { ...options, extractImages: true });

  return buildContainer(stringifyMarkdown(doc), ctx.extractedImages);
}
