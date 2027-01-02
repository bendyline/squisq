/**
 * Markdown document validation.
 *
 * `validateMarkdownSource()` gives authors and agents fast, structural
 * feedback on a squisq markdown document — the same checks the renderer
 * applies, surfaced as diagnostics instead of degraded slides:
 *
 * - unknown template names (with a did-you-mean suggestion)
 * - unknown drawing shapes, and shape annotations used outside a `{[drawing]}`
 *   or `{[layout]}`; unknown layout layers and layout images without `src=`
 * - `{[…]}` text that was not recognized as an annotation (bad quoting,
 *   non-heading placement, unknown inline icon), and words in a tag that have
 *   no `=` and so do nothing
 * - malformed heading-attribute values (`x=abc`, bad `startTime`) and
 *   non-numeric drawing-shape geometry
 * - `connectsTo` / drawing `from`/`to` targets that don't resolve,
 *   duplicate block ids, unparseable data fences (reported by `markdownToDoc`)
 * - page setup and paper styles that could not be understood, references to a
 *   heading that isn't there, sources cited without a name, and colons left
 *   over from a directive
 * - image, video and audio references missing from the provided asset set
 *   (.dbk contents)
 *
 * The CLI exposes this as `squisq validate <input>`; agents can also call
 * it directly and iterate until the diagnostics list is empty.
 */

import type { Doc, Block, DocDiagnostic } from '../schemas/Doc.js';
import type { MediaClip } from '../schemas/Media.js';
import type {
  MarkdownDocument,
  MarkdownHeading,
  MarkdownNode,
  MarkdownText,
  HtmlNode,
} from '../markdown/types.js';
import { parseMarkdown } from '../markdown/parse.js';
import { getChildren, extractPlainText, findNodesByType } from '../markdown/utils.js';
import { coerceAnnotationValues, KNOWN_BLOCK_META_KEYS } from '../markdown/annotationCoercion.js';
import { markdownToDoc, flattenBlocks } from './markdownToDoc.js';
import { parseStandaloneAnnotation } from './standaloneAnnotation.js';
import { isDataFence, parseDataFence } from './structuredData.js';
import { deriveTemplateInputs } from './templateInputs.js';
import { resolveColumnRef } from './templates/chart/parse.js';
import { coerceTemplateParams, lintTemplateParams } from './templates/inputDescriptors.js';
import {
  templateRegistry,
  resolveTemplateName,
  isShapeName,
  normalizeShapeKind,
  SHAPE_NAMES,
} from './templates/index.js';
import {
  TABLE_FED_TEMPLATES,
  TEMPLATE_ALIASES,
  isFeatureBlockTemplate,
} from './templates/templateNames.js';
import { FEATURE_PRESENTATION_LAYOUT } from '../schemas/PresentationLayouts.js';
import { checkPaperDocument } from './paper/index.js';
import { nearestName } from './utils/nearest.js';
import { isAccessoryBlock } from './accessoryBlocks.js';
import { readStudyCards } from './flashcards/studyCards.js';
import { accessoryBlockTypeInfo, isAccessoryBlockType } from './accessoryBlockTypes.js';

// ============================================
// Options & result
// ============================================

export interface ValidateOptions {
  /**
   * Known asset paths for image, video and audio reference checks — typically the
   * file list of a .dbk container or the document's folder. Relative
   * references not present here produce a `missing-asset` warning.
   * When omitted, asset checks are skipped.
   */
  assets?: ReadonlySet<string> | ((path: string) => boolean);

  /**
   * Additional template names to accept beyond the built-in registry and
   * the document's own `customTemplates` (e.g. app-registered templates).
   */
  extraTemplates?: readonly string[];
}

export interface MarkdownValidationResult {
  /** All findings, in source order where line information exists. */
  diagnostics: DocDiagnostic[];
  errorCount: number;
  warningCount: number;
  infoCount: number;
  /** The converted Doc (conversion diagnostics are included above). */
  doc: Doc;
}

// ============================================
// Entry points
// ============================================

/**
 * Validate a squisq markdown source string. Parses, converts (collecting
 * the conversion's own diagnostics), and runs the structural checks above.
 */
export function validateMarkdownSource(
  source: string,
  options?: ValidateOptions,
): MarkdownValidationResult {
  return validateMarkdownDoc(parseMarkdown(source), options);
}

/**
 * Validate an already-parsed MarkdownDocument. See {@link validateMarkdownSource}.
 */
export function validateMarkdownDoc(
  markdownDoc: MarkdownDocument,
  options?: ValidateOptions,
): MarkdownValidationResult {
  const doc = markdownToDoc(markdownDoc);
  const diagnostics: DocDiagnostic[] = [...(doc.diagnostics ?? [])];
  const blocks = flattenBlocks(doc.blocks);

  const knownTemplates = collectKnownTemplates(doc, options);
  // Custom template names are skipped by the input linter — they carry
  // arbitrary author-defined inputs the built-in descriptors can't know about.
  const customNames = new Set<string>(doc.customTemplates?.map((t) => t.name) ?? []);

  // Parent-aware walk: a `{[shape]}` annotation is only meaningful on the
  // direct child of a `{[drawing]}` block, so the template check needs each
  // block's parent. Drawing connectors are validated against their siblings.
  const visit = (block: Block, parent: Block | undefined): void => {
    // An accessory block (and anything under its heading) is side information:
    // its tag is not a template and its body is never drawn.
    if (isAccessoryBlock(block)) return;
    checkTemplate(block, parent, knownTemplates, diagnostics);
    checkAttributeCoercion(block, parent, diagnostics);
    checkConflictingAnnotationKeys(block, diagnostics);
    checkTemplateInputs(block, parent, customNames, diagnostics);
    checkChartColumns(block, diagnostics);
    checkPossibleDataFences(block, diagnostics);
    checkRollUp(block, diagnostics);
    if (isDrawingBlock(block)) checkDrawingConnectors(block, diagnostics);
    for (const child of block.children ?? []) visit(child, block);
  };
  for (const block of doc.blocks) visit(block, undefined);

  checkUnrecognizedAnnotations(markdownDoc, blocks, diagnostics);
  checkIgnoredWords(markdownDoc, diagnostics);
  checkShadowedCustomTemplates(doc, diagnostics);
  checkStudyCards(doc, diagnostics);
  diagnostics.push(...checkPaperDocument(markdownDoc));

  if (options?.assets) {
    const hasAsset = normalizeAssetCheck(options.assets);
    checkAssets(markdownDoc, blocks, doc.documentMedia ?? [], hasAsset, diagnostics);
  }

  diagnostics.sort(
    (a, b) => (a.line ?? Number.MAX_SAFE_INTEGER) - (b.line ?? Number.MAX_SAFE_INTEGER),
  );

  return {
    diagnostics,
    errorCount: diagnostics.filter((d) => d.severity === 'error').length,
    warningCount: diagnostics.filter((d) => d.severity === 'warning').length,
    infoCount: diagnostics.filter((d) => d.severity === 'info').length,
    doc,
  };
}

// ============================================
// Template checks
// ============================================

/**
 * A custom template named like an accessory block type (`summary`) is never
 * used: the tag marks an accessory block instead, as built-in names win.
 */
function checkShadowedCustomTemplates(doc: Doc, diagnostics: DocDiagnostic[]): void {
  for (const template of doc.customTemplates ?? []) {
    if (!isAccessoryBlockType(template.name)) continue;
    diagnostics.push({
      severity: 'warning',
      code: 'custom-template-shadowed',
      message:
        `Custom template "${template.name}" is never used: {[${template.name}]} marks a ` +
        `${accessoryBlockTypeInfo(template.name).label.toLowerCase()}, kept with a section and ` +
        'never shown. Rename the template.',
    });
  }
}

function collectKnownTemplates(doc: Doc, options?: ValidateOptions): Set<string> {
  return new Set<string>([
    ...Object.keys(templateRegistry),
    ...Object.keys(TEMPLATE_ALIASES),
    ...(doc.customTemplates?.map((t) => t.name) ?? []),
    ...(options?.extraTemplates ?? []),
  ]);
}

/** True when `block` is a `{[drawing]}` container (after alias resolution). */
function isDrawingBlock(block: Block): boolean {
  return resolveTemplateName(block.template ?? '') === 'drawing';
}

/** True when `block` is a `{[layout]}` container (after alias resolution). */
function isLayoutBlock(block: Block): boolean {
  return resolveTemplateName(block.template ?? '') === 'layout';
}

/** Layer annotations a `{[layout]}` child may carry besides shape kinds. */
const LAYOUT_IMAGE_LAYERS = new Set(['image', 'img']);

function checkTemplate(
  block: Block,
  parent: Block | undefined,
  known: Set<string>,
  diagnostics: DocDiagnostic[],
): void {
  const requested = annotationsOf(block).find(({ template }) => template)?.template;
  if (!requested) return;

  // Inside a drawing, the annotation names a shape primitive, not a template.
  if (parent && isDrawingBlock(parent)) {
    if (isShapeName(requested)) return;
    const suggestion = nearestName(requested, new Set(SHAPE_NAMES), {
      map: resolveTemplateName,
    });
    diagnostics.push({
      severity: 'warning',
      code: 'unknown-shape',
      message:
        `Unknown shape "${requested}" in drawing — the child will be skipped` +
        (suggestion ? `. Did you mean "${suggestion}"?` : ''),
      blockId: block.id,
      ...lineOf(block),
    });
    return;
  }

  // Inside a layout, the annotation names a layer: text, image, or a shape.
  // Mirrors `computeLayoutLayers`, which skips anything else.
  if (parent && isLayoutBlock(parent)) {
    if (LAYOUT_IMAGE_LAYERS.has(requested.toLowerCase())) {
      if (!block.templateOverrides?.src) {
        diagnostics.push({
          severity: 'warning',
          code: 'layout-image-missing-src',
          message: `Layout image "${block.id}" has no src= — the layer will be skipped`,
          blockId: block.id,
          ...lineOf(block),
        });
      }
      return;
    }
    if (normalizeShapeKind(block.template ?? requested) || normalizeShapeKind(requested)) return;
    const suggestion = nearestName(requested, new Set([...SHAPE_NAMES, 'image']), {
      map: resolveTemplateName,
    });
    diagnostics.push({
      severity: 'warning',
      code: 'unknown-layer',
      message:
        `"${requested}" is not a layout layer — the child will be skipped. ` +
        'Layers are text, image, or a drawing shape' +
        (suggestion ? `. Did you mean "${suggestion}"?` : ''),
      blockId: block.id,
      ...lineOf(block),
    });
    return;
  }

  // `callout` is a template and a shape: outside a drawing it is the template.
  if (known.has(requested) || known.has(resolveTemplateName(requested))) return;

  // A shape annotation outside a drawing has no parent to interpret it.
  if (isShapeName(requested)) {
    diagnostics.push({
      severity: 'warning',
      code: 'shape-outside-drawing',
      message: `Shape "${requested}" is only recognized on a child heading of a {[drawing]} or {[layout]} block`,
      blockId: block.id,
      ...lineOf(block),
    });
    return;
  }

  const suggestion = nearestName(requested, known, { map: resolveTemplateName });
  diagnostics.push({
    severity: 'warning',
    code: 'unknown-template',
    message:
      `Unknown template "${requested}" — the block will render as a plain fallback card` +
      (suggestion ? `. Did you mean "${suggestion}"?` : ''),
    blockId: block.id,
    ...lineOf(block),
  });
}

/**
 * Study cards are accessory blocks, which the block walk skips: what is wrong
 * with one comes from the card reader, as a warning (the document is fine; the
 * card is left out of the deck or cannot be checked).
 */
function checkStudyCards(doc: Doc, diagnostics: DocDiagnostic[]): void {
  for (const issue of readStudyCards(doc).issues) {
    diagnostics.push({
      severity: 'warning',
      code: `study-${issue.code}`,
      message: issue.message,
      blockId: issue.accessoryBlockId,
      ...(issue.line !== undefined ? { line: issue.line } : {}),
    });
  }
}

/**
 * `slideLayout=feature` asks a Custom summary to draw the block on the slide
 * of the section before it. Only a block that draws a picture can be; any
 * other gets a slide of its own, as authored.
 */
function checkRollUp(block: Block, diagnostics: DocDiagnostic[]): void {
  if (block.slideLayout !== FEATURE_PRESENTATION_LAYOUT || isFeatureBlockTemplate(block.template))
    return;
  diagnostics.push({
    severity: 'warning',
    code: 'slide-layout-feature-unsupported',
    message:
      'slideLayout=feature draws a chart, data table, diagram, drawing, layout, map, tree or ' +
      `timeline on the slide before it. ${block.template ? `A "${block.template}" block` : 'This block'} ` +
      'cannot be drawn there, so it gets a slide of its own.',
    blockId: block.id,
    ...lineOf(block),
  });
}

/**
 * Lint a template block's `{[…]}` inputs against the built-in input
 * descriptors: unknown keys (with a did-you-mean), values outside a closed
 * enum / that fail coercion, and missing required inputs. All are warnings.
 *
 * Only built-in templates with descriptors are checked — shapes, drawing
 * children, custom templates, and not-yet-described built-ins are skipped
 * (`lintTemplateParams` returns `[]` for the latter). A `missing-input`
 * finding is suppressed when the value is actually satisfiable from the
 * block's own fields, structured data, or body derivation.
 */
function checkTemplateInputs(
  block: Block,
  parent: Block | undefined,
  customNames: ReadonlySet<string>,
  diagnostics: DocDiagnostic[],
): void {
  const annotation = annotationsOf(block).find(({ template }) => template);
  if (!annotation?.template) return;
  const requested = annotation.template;
  // Inside a drawing or layout, the annotation names a shape or layer, not a template.
  if (parent && (isDrawingBlock(parent) || isLayoutBlock(parent))) return;

  const canonical = resolveTemplateName(requested);
  if (customNames.has(requested) || customNames.has(canonical)) return;

  for (const finding of lintTemplateParams(canonical, annotation.params ?? {})) {
    if (finding.kind === 'missing-input' && isInputSatisfiable(canonical, block, finding.key)) {
      continue;
    }
    diagnostics.push({
      severity: 'warning',
      code: finding.kind,
      message: `Block "${block.id}": ${finding.message}`,
      blockId: block.id,
      ...lineOf(block),
    });
  }
}

/**
 * Whether a required template input is satisfiable even though it's absent
 * from the `{[…]}` params: present in a structured-data fence, carried as a
 * block-level field (e.g. `title` from the heading), or derivable from the
 * heading + body (`deriveTemplateInputs` in strict mode).
 */
function isInputSatisfiable(canonical: string, block: Block, key: string): boolean {
  if (block.templateData && key in block.templateData) return true;
  if ((block as unknown as Record<string, unknown>)[key] != null) return true;
  const derived = deriveTemplateInputs(canonical, block.title ?? '', block.contents);
  return derived != null && key in derived;
}

/** Report chart columns that its table does not have: the chart leaves them out. */
function checkChartColumns(block: Block, diagnostics: DocDiagnostic[]): void {
  const template = resolveTemplateName(block.template ?? '');
  if (!TABLE_FED_TEMPLATES.has(template) || template === 'dataTable') return;
  const overrides = block.templateOverrides ?? {};
  // With `groupBy`, `valueColumns` names columns of the table before it is summarized.
  if (overrides.groupBy || !Array.isArray(block.templateData?.headers)) return;

  const headers = block.templateData.headers.map(String);
  const inputs = { ...block.templateData, ...coerceTemplateParams(template, overrides).input };
  for (const key of ['labelColumn', 'valueColumns']) {
    for (const ref of [inputs[key] ?? []].flat().map(String)) {
      if (!ref.trim() || resolveColumnRef(ref, headers) !== null) continue;
      const suggestion = nearestName(ref, headers);
      diagnostics.push({
        severity: 'warning',
        code: 'data-view-unknown-column',
        message:
          `Block "${block.id}": ${key} names "${ref}", which is not a column of its table` +
          (suggestion ? `. Did you mean "${suggestion}"?` : ''),
        blockId: block.id,
        ...lineOf(block),
      });
    }
  }
}

/** Numeric geometry keys carried in a shape's `{[…]}` params. */
const NUMERIC_SHAPE_KEYS = ['x', 'y', 'width', 'height', 'w', 'h', 'strokeWidth', 'borderRadius'];

/** Numeric keys a layout layer's `{[…]}` params may carry (geometry plus text metrics). */
const NUMERIC_LAYER_KEYS = [...NUMERIC_SHAPE_KEYS, 'fontSize', 'lineHeight', 'padding'];

/** Re-run heading-attribute coercion to surface its warnings with context. */
function checkAttributeCoercion(
  block: Block,
  parent: Block | undefined,
  diagnostics: DocDiagnostic[],
): void {
  const inDrawing = parent !== undefined && isDrawingBlock(parent) && isShapeName(block.template);
  const inLayout = parent !== undefined && isLayoutBlock(parent);
  // Pandoc `{#id key=value}` params (x/y/connectsTo/startTime/duration), and
  // the same settings in a `{[…]}` tag. A shape's or layer's tag is checked below.
  const tags = inDrawing || inLayout ? [] : annotationsOf(block);
  for (const { params } of [block.sourceHeading?.attributes ?? {}, ...tags]) {
    const { warnings } = coerceAnnotationValues(params ?? {});
    for (const warning of warnings) {
      diagnostics.push({
        severity: 'warning',
        code: 'invalid-attribute',
        message: `Block "${block.id}": ${warning}`,
        blockId: block.id,
        ...lineOf(block),
      });
    }
  }

  // A drawing shape's or layout layer's geometry lives in its `{[… ]}` params
  // (templateOverrides), not the Pandoc block — validate those numerics too.
  if (inDrawing || inLayout) {
    const overrides = block.templateOverrides ?? {};
    const label = inLayout ? 'Layout layer' : 'Drawing shape';
    for (const key of inLayout ? NUMERIC_LAYER_KEYS : NUMERIC_SHAPE_KEYS) {
      const raw = overrides[key];
      if (raw == null) continue;
      const value = raw.replace(/,\s*$/, '').trim();
      if (value !== '' && !Number.isFinite(Number(value))) {
        diagnostics.push({
          severity: 'warning',
          code: 'invalid-attribute',
          message: `${label} "${block.id}": "${key}" is not a number (${JSON.stringify(raw)})`,
          blockId: block.id,
          ...lineOf(block),
        });
      }
    }
  }
}

/**
 * A heading can carry the same block-meta key in both the Pandoc `{k=v}`
 * block and the squiggly `{[tpl k=v]}` annotation. The Pandoc value wins
 * (same precedence as `makeBlock` in markdownToDoc), which is easy to miss
 * when the two disagree — surface an info diagnostic so the author knows
 * which value is in effect.
 */
function checkConflictingAnnotationKeys(block: Block, diagnostics: DocDiagnostic[]): void {
  const annotationParams = block.sourceHeading?.templateAnnotation?.params;
  const pandocParams = block.sourceHeading?.attributes?.params;
  if (!annotationParams || !pandocParams) return;

  for (const key of Object.keys(KNOWN_BLOCK_META_KEYS)) {
    const fromAnnotation = annotationParams[key];
    const fromPandoc = pandocParams[key];
    if (fromAnnotation == null || fromPandoc == null || fromAnnotation === fromPandoc) continue;
    diagnostics.push({
      severity: 'info',
      code: 'conflicting-annotation-key',
      message:
        `"${key}" is set in both {[…]} (${fromAnnotation}) and {…} (${fromPandoc}) — ` +
        `the {…} value wins.`,
      blockId: block.id,
      ...lineOf(block),
    });
  }
}

/**
 * A drawing's `line`/`arrow` connectors reference sibling shapes by id via
 * `from`/`to`; flag any that don't resolve (mirrors the `connectsTo`
 * unresolved-connection check, but for the `{[…]}` param form).
 */
function checkDrawingConnectors(block: Block, diagnostics: DocDiagnostic[]): void {
  const children = block.children ?? [];
  const ids = new Set(children.map((c) => c.id));
  for (const child of children) {
    const kind = normalizeShapeKind(child.sourceHeading?.templateAnnotation?.template);
    if (kind !== 'line' && kind !== 'arrow') continue;
    const overrides = child.templateOverrides ?? {};
    for (const key of ['from', 'to'] as const) {
      const raw = overrides[key];
      if (raw == null) continue;
      const ref = raw.replace(/,\s*$/, '').trim();
      if (ref && !ids.has(ref)) {
        diagnostics.push({
          severity: 'warning',
          code: 'unresolved-connection',
          message: `Drawing connector "${child.id}" references unknown ${key} "${ref}"`,
          blockId: child.id,
          ...lineOf(child),
        });
      }
    }
  }
}

/**
 * A plain ```json / ```yaml fence (no `data` marker) inside a template-
 * annotated block, whose content parses as a top-level object, is almost
 * certainly meant as template input — surface an info nudge to add the
 * `data` marker. Deliberately scoped to *annotated* blocks so ordinary code
 * samples in prose sections never trigger it.
 */
function checkPossibleDataFences(block: Block, diagnostics: DocDiagnostic[]): void {
  if (!annotationsOf(block).some(({ template }) => template)) return;

  for (const node of block.contents ?? []) {
    if (node.type !== 'code') continue;
    const lang = node.lang?.toLowerCase();
    if (lang !== 'json' && lang !== 'yaml' && lang !== 'yml') continue;
    if (isDataFence(node)) continue; // already a data fence — nothing to nudge

    const result = parseDataFence(node);
    if (!result.data || Object.keys(result.data).length === 0) continue;

    diagnostics.push({
      severity: 'info',
      code: 'possible-data-fence',
      message:
        `This ${lang} block renders as code — add "data" to the fence ` +
        `(\`\`\`${lang} data) if it's meant as template input.`,
      blockId: block.id,
      ...(node.position ? { line: node.position.start.line } : lineOf(block)),
    });
  }
}

// ============================================
// Unrecognized `{[…]}` text
// ============================================

const ANNOTATION_LIKE_RE = /\{\[/;

/**
 * Flag literal `{[` text that survived parsing. On a heading this usually
 * means broken quoting; in body content it usually means the author
 * expected annotations inside a list or a sentence, which only headings and
 * standalone paragraphs support (or referenced an unknown inline icon).
 */
function checkUnrecognizedAnnotations(
  markdownDoc: MarkdownDocument,
  blocks: Block[],
  diagnostics: DocDiagnostic[],
): void {
  // A tag at the end of a body is read as its section's: check that body
  // without it. Conversion copies the paragraph but keeps its position object.
  const withoutTag = new Map(
    blocks
      .flatMap((block) => (block.promotedBodyAnnotation && block.contents) || [])
      .map((node) => [node.position, node]),
  );
  const walk = (node: MarkdownNode, headingLine: number | undefined, topLevel: boolean): void => {
    if (node.type === 'heading') {
      const heading = node as MarkdownHeading;
      // Text nodes only: inline code legitimately contains {[
      const texts = findNodesByType<MarkdownText>(heading, 'text');
      if (texts.some(({ value }) => ANNOTATION_LIKE_RE.test(value))) {
        diagnostics.push({
          severity: 'warning',
          code: 'unparsed-annotation',
          message:
            `Heading "${truncate(extractPlainText(heading))}" contains "{[…]}" text that was not recognized — ` +
            `check the quoting, or whether the token is a known inline icon`,
          ...(heading.position ? { line: heading.position.start.line } : {}),
        });
      }
      return;
    }
    // A *top-level* paragraph that is exactly a `{[templateName …]}` /
    // `{[audio …]}` annotation is recognized (it becomes a standalone template
    // block or a media clip) — don't flag it, and don't descend into its text.
    // Nested paragraphs (inside a list / blockquote) are NOT extracted, so
    // they still warn.
    if (node.type === 'paragraph' && topLevel) {
      const parsed = parseStandaloneAnnotation(node);
      if (parsed && parsed.template != null) return;
    }
    if (node.type === 'text' && ANNOTATION_LIKE_RE.test(node.value)) {
      diagnostics.push({
        severity: 'warning',
        code: 'unparsed-annotation',
        message:
          `Body text contains "{[…]}" — template annotations are recognized on headings ` +
          `and as standalone paragraphs (or the token is not a known inline icon)`,
        ...(node.position
          ? { line: node.position.start.line }
          : headingLine != null
            ? { line: headingLine }
            : {}),
      });
      return;
    }
    if (node.type === 'code') return; // code blocks legitimately contain {[
    for (const child of getChildren(node)) {
      walk(child, headingLine, false);
    }
  };

  for (const child of markdownDoc.children) {
    const body = child.position && withoutTag.get(child.position);
    walk(body ?? child, child.position?.start.line, true);
  }
}

/**
 * A word in a tag that has no `=` does nothing: `{[imageWithCaption isTitle]}`
 * leaves the option off. Report each one, or the author never learns why.
 */
function checkIgnoredWords(markdownDoc: MarkdownDocument, diagnostics: DocDiagnostic[]): void {
  for (const node of markdownDoc.children) {
    const tag = node.type === 'heading' ? node.templateAnnotation : parseStandaloneAnnotation(node);
    for (const word of tag?.ignoredWords ?? []) {
      const setting = /^[A-Za-z][\w-]*$/.test(word);
      diagnostics.push({
        severity: 'warning',
        code: 'ignored-word',
        message:
          `"${word}" in the {[${tag?.template ?? '…'}]} tag has no "=" and is ignored` +
          (setting ? `. To turn a setting on, write ${word}=true` : ''),
        ...(node.position ? { line: node.position.start.line } : {}),
      });
    }
  }
}

// ============================================
// Asset checks
// ============================================

function normalizeAssetCheck(
  assets: ReadonlySet<string> | ((path: string) => boolean),
): (path: string) => boolean {
  const has = typeof assets === 'function' ? assets : (path: string) => assets.has(path);
  return (url: string) => {
    // As written, then without a `?query` or `#fragment`, then percent-decoded.
    const path = url.split(/[?#]/, 1)[0]!;
    const spellings = [url, path];
    try {
      spellings.push(decodeURIComponent(path));
    } catch {
      // A bare `%` is part of the name.
    }
    return spellings.some((name) => has(name) || has(name.replace(/^\.\//, '')));
  };
}

const URL_SCHEME_RE = /^[a-z][a-z0-9+.-]*:/i;

/** A reference that should resolve inside the bundle: relative, no scheme. */
function isBundleRelative(url: string): boolean {
  // Browsers read `\` as `/`, so `/\host` is another site just like `//host`.
  return (
    url.length > 0 && !URL_SCHEME_RE.test(url) && !/^[\\/]{2}/.test(url) && !url.startsWith('#')
  );
}

/** Template param keys whose values reference media assets. */
const ASSET_PARAM_KEYS = ['src', 'imageSrc', 'videoSrc', 'posterSrc', 'poster', 'backgroundImage'];

function checkAssets(
  markdownDoc: MarkdownDocument,
  blocks: Block[],
  documentMedia: readonly MediaClip[],
  hasAsset: (path: string) => boolean,
  diagnostics: DocDiagnostic[],
): void {
  const report = (url: string, line?: number, blockId?: string) => {
    if (!isBundleRelative(url) || hasAsset(url)) return;
    diagnostics.push({
      severity: 'warning',
      code: 'missing-asset',
      message: `Referenced asset "${url}" was not found in the bundle`,
      ...(blockId ? { blockId } : {}),
      ...(line != null ? { line } : {}),
    });
  };

  // Markdown references own their source locations. `templateData` often
  // derives the same URL from the body and must not report it again at the
  // heading line.
  const markdownUrls = new Set<string>();

  // Markdown image nodes + raw-HTML pictures, clips and recordings.
  const walk = (node: MarkdownNode): void => {
    if (node.type === 'image') {
      markdownUrls.add(node.url);
      report(node.url, node.position?.start.line);
    }
    if (node.type === 'htmlBlock' || node.type === 'htmlInline') {
      walkHtmlMedia(node.htmlChildren, (src) => {
        markdownUrls.add(src);
        report(src, node.position?.start.line);
      });
    }
    for (const child of getChildren(node)) walk(child);
  };
  for (const child of markdownDoc.children) walk(child);

  // Clips of `{[audio src=…]}` and `{[video src=…]}` tags.
  for (const clip of [...blocks.flatMap((block) => block.media ?? []), ...documentMedia]) {
    if (!markdownUrls.has(clip.src)) report(clip.src, clip.sourceLine, clip.origin?.blockId);
  }

  // Media references in template params / structured data.
  for (const block of blocks) {
    const authoredUrls = new Set<string>();
    const sources: Array<{
      value: Record<string, unknown> | undefined;
      derived: boolean;
    }> = [
      { value: block.templateOverrides, derived: false },
      { value: block.templateData, derived: true },
    ];
    for (const { value: source, derived } of sources) {
      if (!source) continue;
      for (const key of ASSET_PARAM_KEYS) {
        const value = source[key];
        if (typeof value === 'string') {
          if (!derived) authoredUrls.add(value);
          if (!derived || (!markdownUrls.has(value) && !authoredUrls.has(value))) {
            report(value, block.sourceHeading?.position?.start.line, block.id);
          }
        }
      }
      const images = source['images'];
      const list =
        typeof images === 'string'
          ? images.split(',').map((s) => s.trim())
          : Array.isArray(images)
            ? images.filter((i): i is string => typeof i === 'string')
            : [];
      for (const img of list) {
        if (!derived) authoredUrls.add(img);
        if (!derived || (!markdownUrls.has(img) && !authoredUrls.has(img))) {
          report(img, block.sourceHeading?.position?.start.line, block.id);
        }
      }
    }
  }
}

const HTML_MEDIA_TAGS = new Set(['img', 'video', 'audio', 'source']);

function walkHtmlMedia(nodes: HtmlNode[], report: (src: string) => void): void {
  for (const node of nodes) {
    if (node.type !== 'htmlElement') continue;
    if (HTML_MEDIA_TAGS.has(node.tagName)) {
      const { src, poster } = node.attributes;
      if (src) report(src);
      if (poster) report(poster);
    }
    walkHtmlMedia(node.children, report);
  }
}

// ============================================
// Helpers
// ============================================

/**
 * The `{[…]}` tags behind a block: on its heading, on a line of its own, or
 * read from the end of its body.
 */
function annotationsOf(block: Block): { template?: string; params?: Record<string, string> }[] {
  return [
    block.sourceHeading?.templateAnnotation,
    block.sourceAnnotation,
    block.promotedBodyAnnotation,
  ].flatMap((annotation) => annotation ?? []);
}

function lineOf(block: Block): { line: number } | Record<string, never> {
  const line = block.sourceHeading?.position?.start.line;
  return line != null ? { line } : {};
}

function truncate(text: string, max = 40): string {
  return text.length <= max ? text : `${text.slice(0, max)}…`;
}
