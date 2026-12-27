import { BUILD_PARAM_KEYS, buildSpecParams } from '../schemas/Build.js';
/**
 * Doc → Markdown Conversion
 *
 * Converts a Doc with a heading-driven Block hierarchy back into a
 * MarkdownDocument. This is the reverse of markdownToDoc() and enables
 * round-tripping: edit a Doc's block tree, then serialize back to markdown.
 *
 * @example
 * ```ts
 * import { markdownToDoc, docToMarkdown } from '@bendyline/squisq/doc';
 * import { parseMarkdown, stringifyMarkdown } from '@bendyline/squisq/markdown';
 *
 * const md = '# Hello\n\nWorld\n';
 * const doc = markdownToDoc(parseMarkdown(md));
 * const roundTripped = stringifyMarkdown(docToMarkdown(doc));
 * ```
 */

import type { Doc, Block, PromotedBodyAnnotation } from '../schemas/Doc.js';
import type { MediaClip } from '../schemas/Media.js';
import { serializeMediaEdits } from '../mediaEdit/recipe.js';
import type {
  HeadingTemplateAnnotation,
  MarkdownDocument,
  MarkdownBlockNode,
  MarkdownHeading,
  MarkdownParagraph,
} from '../markdown/types.js';
import { coerceAnnotationValues } from '../markdown/annotationCoercion.js';
import { serializeAnnotation } from '../markdown/attrTokens.js';
import { parseHtmlToNodes } from '../markdown/htmlParse.js';
import { flattenBlocks } from './markdownToDoc.js';
import { resolveTemplateName } from './templates/templateNames.js';
import {
  FRONTMATTER_CUSTOM_TEMPLATES_KEY,
  readCustomTemplatesFromFrontmatter,
  writeCustomTemplatesToFrontmatter,
} from './customTemplatesFrontmatter.js';
import {
  FRONTMATTER_CUSTOM_THEMES_KEY,
  readCustomThemesFromFrontmatter,
  writeCustomThemesToFrontmatter,
} from './customThemesFrontmatter.js';

/** The `markdownToDoc` default, mirrored here so the round-trip agrees by default. */
const DEFAULT_TEMPLATE = 'sectionHeader';

export interface DocToMarkdownOptions {
  /**
   * The template `markdownToDoc` assigned to un-annotated headings when this
   * doc was parsed — i.e. the `MarkdownToDocOptions.defaultTemplate` used.
   * Defaults to `'sectionHeader'`, matching that option's own default.
   *
   * Blocks carrying exactly this template are treated as IMPLICIT: no
   * `{[…]}` annotation is emitted for them, because none was authored.
   * Passing a value that disagrees with how the doc was parsed makes the
   * round-trip inject annotations onto headings that never had any.
   */
  defaultTemplate?: string;
}

/**
 * Convert a Doc with heading-driven blocks back to a MarkdownDocument.
 *
 * Walks the block tree depth-first, emitting heading nodes and contents
 * in document order. Blocks without a `sourceHeading` (preamble blocks)
 * emit only their contents.
 *
 * A block's `template` / `templateOverrides` are RECONCILED with its
 * heading's `templateAnnotation`, so programmatic edits to either round-trip.
 * Annotations that already agree are reused verbatim (including legacy
 * template spellings), keeping untouched documents byte-identical.
 *
 * @param doc - A Doc whose blocks may have `sourceHeading`, `contents`, and `children`
 * @param options - Round-trip options; see {@link DocToMarkdownOptions.defaultTemplate}
 * @returns A MarkdownDocument that can be stringified back to markdown
 */
export function docToMarkdown(doc: Doc, options: DocToMarkdownOptions = {}): MarkdownDocument {
  const defaultTemplate = resolveTemplateName(options.defaultTemplate ?? DEFAULT_TEMPLATE);
  const children: MarkdownBlockNode[] = [];

  // Media clips were LIFTED out of block contents at parse time
  // (`extractMediaFromContents`); re-insert their authoring annotations so
  // the round-trip doesn't silently drop narration/clip references.
  // Doc-anchored clips whose home block still exists ride back into that
  // block's body; homeless ones (programmatic clips, or a preamble block
  // that was dropped once emptied) emit at the document top — the
  // canonical authored position.
  const blockIds = new Set(flattenBlocks(doc.blocks).map((b) => b.id));
  const docMediaByBlock = new Map<string, MediaClip[]>();
  const homelessDocMedia: MediaClip[] = [];
  for (const clip of doc.documentMedia ?? []) {
    if (clip.origin && blockIds.has(clip.origin.blockId)) {
      const list = docMediaByBlock.get(clip.origin.blockId) ?? [];
      list.push(clip);
      docMediaByBlock.set(clip.origin.blockId, list);
    } else {
      homelessDocMedia.push(clip);
    }
  }
  for (const clip of homelessDocMedia) {
    children.push(synthesizeMediaParagraph(clip));
  }

  function emitBlock(block: Block): void {
    block = reconcileSettings(block);
    // A promoted body tag is round-tripped lazily: while the block is unedited
    // it stays in the BODY (heading emitted verbatim/unannotated); once edited,
    // it moves onto the heading via the normal `ensureAnnotation` path.
    const promoted = block.promotedBodyAnnotation;
    const promotedUnedited = promoted !== undefined && !isPromotedBodyEdited(block, promoted);

    if (block.sourceHeading) {
      if (promotedUnedited) {
        children.push(block.sourceHeading);
      } else {
        const heading = ensureAnnotation(block, block.sourceHeading, defaultTemplate);
        children.push(heading);
      }
    } else if (block.standaloneAnnotation) {
      // Heading-less standalone block: re-emit its `{[…]}` annotation as a
      // paragraph before its contents. The serializer's quoting is paired
      // with the tokenizer, and stringifyMarkdown un-escapes `{[…]}` spans,
      // so the annotation round-trips.
      children.push(synthesizeAnnotationParagraph(block));
    }

    const contents = [...(block.contents ?? [])];
    // Re-insert the unedited promoted body tag verbatim (it was stripped from
    // `contents` at parse time so it wouldn't render as literal text/an icon).
    // Before the clips: they were lifted out first, so the tag was the end of
    // the body without them.
    if (promotedUnedited) {
      reinsertPromotedBodyAnnotation(contents, promoted);
    }
    // Emit body content, with this block's media annotations re-inserted
    // at their original positions. `origin.index` refers to the ORIGINAL
    // contents array (which included every annotation), so ascending
    // insertion into the stripped contents reproduces the source order.
    const clips = [...(block.media ?? []), ...(docMediaByBlock.get(block.id) ?? [])];
    if (clips.length > 0) {
      const anchored = clips
        .filter((clip) => clip.origin)
        .sort((a, b) => a.origin!.index - b.origin!.index);
      for (const clip of anchored) {
        contents.splice(
          Math.min(clip.origin!.index, contents.length),
          0,
          synthesizeMediaParagraph(clip),
        );
      }
      // Origin-less block clips (programmatic) sit right under the heading.
      for (const clip of clips.filter((c) => !c.origin).reverse()) {
        contents.unshift(synthesizeMediaParagraph(clip));
      }
    }
    children.push(...contents);

    if (block.children) {
      for (const child of block.children) {
        emitBlock(child);
      }
    }
  }

  for (const block of doc.blocks) {
    emitBlock(block);
  }

  // Merge `Doc.customTemplates` into the outgoing frontmatter so the
  // markdown remains the source-of-truth: edits made via the editor's
  // TemplateDesigner round-trip through `docToMarkdown` →
  // `stringifyMarkdown` and are visible to anyone reading the file.
  let frontmatter = doc.frontmatter;
  const customPayload = keepUnreadDefinitions(
    frontmatter?.[FRONTMATTER_CUSTOM_TEMPLATES_KEY],
    writeCustomTemplatesToFrontmatter(doc.customTemplates),
    (payload) =>
      !!readCustomTemplatesFromFrontmatter({ [FRONTMATTER_CUSTOM_TEMPLATES_KEY]: payload }),
  );
  if (customPayload !== undefined) {
    frontmatter = { ...(frontmatter ?? {}), [FRONTMATTER_CUSTOM_TEMPLATES_KEY]: customPayload };
  } else if (frontmatter && FRONTMATTER_CUSTOM_TEMPLATES_KEY in frontmatter) {
    // The doc has no custom templates anymore — drop the stale
    // frontmatter key so the markdown reflects the current state.
    const { [FRONTMATTER_CUSTOM_TEMPLATES_KEY]: _drop, ...rest } = frontmatter;
    frontmatter = rest;
  }

  // Mirror the same round-trip for `Doc.customThemes` (the theme analog).
  const customThemesPayload = keepUnreadDefinitions(
    frontmatter?.[FRONTMATTER_CUSTOM_THEMES_KEY],
    writeCustomThemesToFrontmatter(doc.customThemes),
    (payload) => !!readCustomThemesFromFrontmatter({ [FRONTMATTER_CUSTOM_THEMES_KEY]: payload }),
  );
  if (customThemesPayload !== undefined) {
    frontmatter = { ...(frontmatter ?? {}), [FRONTMATTER_CUSTOM_THEMES_KEY]: customThemesPayload };
  } else if (frontmatter && FRONTMATTER_CUSTOM_THEMES_KEY in frontmatter) {
    const { [FRONTMATTER_CUSTOM_THEMES_KEY]: _dropTheme, ...rest } = frontmatter;
    frontmatter = rest;
  }

  return {
    type: 'document',
    children,
    ...(frontmatter && Object.keys(frontmatter).length > 0 ? { frontmatter } : {}),
  };
}

/**
 * The custom templates or themes payload to write: the doc's current
 * definitions (`written`) and every one in the authored payload (`raw`) that
 * the reader refused. The reader skips a definition with a mistake in it so the
 * rest of the document loads; it was never in the doc, so its absence there
 * does not mean the author removed it.
 */
function keepUnreadDefinitions(
  raw: unknown,
  written: string | undefined,
  isReadable: (payload: unknown) => boolean,
): unknown {
  if (raw === undefined || raw === null || raw === '') return written;
  let authored: unknown = raw;
  if (typeof raw === 'string') {
    try {
      authored = JSON.parse(raw);
    } catch {
      authored = undefined;
    }
  }
  const current = (written ? JSON.parse(written) : {}) as Record<string, unknown>;
  if (!authored || typeof authored !== 'object') {
    if (isReadable(raw)) return written;
    // Text that is not JSON has no names: beside current definitions it is an
    // entry the reader skips.
    return written ? JSON.stringify({ ...current, unreadable: raw }) : raw;
  }

  const kept: Record<string, unknown> = {};
  let unread = 0;
  for (const [key, entry] of Object.entries(authored)) {
    if (key in current) {
      kept[key] = current[key];
    } else if (!isReadable(Array.isArray(authored) ? [entry] : { [key]: entry })) {
      kept[key] = entry;
      unread++;
    }
  }
  if (unread === 0) return written;
  if (!written && unread === Object.keys(authored).length) return raw;
  return JSON.stringify({ ...kept, ...current });
}

/**
 * Build the synthesized annotation paragraph for a heading-less standalone
 * block: `{[templateName key=value …]}` from its `sourceAnnotation.template`
 * and current `templateOverrides` (edits round-trip through the latter).
 */
function synthesizeAnnotationParagraph(block: Block): MarkdownParagraph {
  const text = serializeAnnotation(block.sourceAnnotation?.template, block.templateOverrides);
  return { type: 'paragraph', children: [{ type: 'text', value: text }] };
}

/**
 * True when a promoted block's live template/params have diverged from the tag
 * that was promoted — i.e. the user edited the block. An unedited block keeps
 * its tag in the body; an edited one relocates it onto the heading. Empty params
 * and `undefined` are treated as equal (a bare `{[list]}` sets no overrides).
 */
function isPromotedBodyEdited(block: Block, p: PromotedBodyAnnotation): boolean {
  const templateSame =
    resolveTemplateName(block.template ?? '') === resolveTemplateName(p.template);
  const paramsSame = paramsEqual(block.templateOverrides ?? {}, p.params ?? {});
  return !(templateSame && paramsSame);
}

/**
 * Re-insert an unedited promoted body tag into the emitted `contents`, mirroring
 * the original placement so the round-trip is byte-faithful: a whole-paragraph
 * tag is appended as its own paragraph; a trailing token is re-appended to the
 * last paragraph's last text child (cloned — never mutate the source Doc).
 */
function reinsertPromotedBodyAnnotation(
  contents: MarkdownBlockNode[],
  p: PromotedBodyAnnotation,
): void {
  if (p.origin.kind === 'paragraph') {
    contents.push({ type: 'paragraph', children: [{ type: 'text', value: p.origin.raw }] });
    return;
  }
  const last = contents[contents.length - 1];
  if (last && last.type === 'paragraph') {
    const children = last.children ?? [];
    const lastChild = children[children.length - 1];
    if (lastChild && lastChild.type === 'text') {
      const cloned = [...children];
      cloned[cloned.length - 1] = { ...lastChild, value: lastChild.value + p.origin.suffix };
      contents[contents.length - 1] = { ...last, children: cloned };
      return;
    }
  }
  // The tail is no longer a plain-text paragraph — keep the tag as its own
  // paragraph rather than lose it (byte-identity yields to not dropping data).
  contents.push({
    type: 'paragraph',
    children: [{ type: 'text', value: p.origin.suffix.replace(/^\s+/, '') }],
  });
}

/**
 * Re-synthesize the authoring paragraph for a media clip. The extraction
 * kept the exact source text (`origin.raw`) — emit it verbatim so quoting,
 * param order, and `mm:ss` time forms stay byte-stable. Programmatic clips
 * (no raw) serialize canonically: src, anchor, then timing params.
 */
function synthesizeMediaParagraph(clip: MediaClip): MarkdownBlockNode {
  if (clip.origin?.format === 'html' && clip.origin.raw) {
    return {
      type: 'htmlBlock',
      rawHtml: clip.origin.raw,
      htmlChildren: parseHtmlToNodes(clip.origin.raw),
    };
  }
  if (clip.origin?.raw) {
    return { type: 'paragraph', children: [{ type: 'text', value: clip.origin.raw }] };
  }
  const params: Record<string, string> = { src: clip.src };
  if (clip.placement) params.placement = clip.placement;
  if (clip.pipSize) params.pipSize = clip.pipSize;
  if (clip.pipShape) params.pipShape = clip.pipShape;
  if (clip.pipPosition) params.pipPosition = clip.pipPosition;
  if (clip.lockToBlock != null) params.lockToBlock = String(clip.lockToBlock);
  if (clip.anchor === 'document') params.anchor = 'document';
  if (clip.startAt) params.startAt = String(clip.startAt);
  if (clip.clipStart != null) params.clipStart = String(clip.clipStart);
  if (clip.clipEnd != null) params.clipEnd = String(clip.clipEnd);
  if (clip.spillover) params.spillover = 'true';
  for (const [key, value] of Object.entries(serializeMediaEdits(clip.edits))) {
    if (value != null) params[key] = value;
  }
  return {
    type: 'paragraph',
    children: [{ type: 'text', value: serializeAnnotation(clip.kind, params) }],
  };
}

/**
 * Ensure the heading's `templateAnnotation` reflects the block's CURRENT
 * template and templateOverrides. Returns a (possibly cloned) heading.
 *
 * The block — not the parsed heading — is the source of truth, so a
 * programmatic `block.template = 'statHighlight'` re-serializes as
 * `{[statHighlight]}` rather than silently re-emitting the parsed
 * annotation. The reconciled annotation is compared against the existing
 * one and the ORIGINAL object is reused when they agree, so a doc nobody
 * touched still stringifies byte-for-byte identically.
 */
function ensureAnnotation(
  block: Block,
  heading: MarkdownHeading,
  defaultTemplate: string,
): MarkdownHeading {
  const existing = heading.templateAnnotation;

  const template = resolveAnnotationTemplate(block, existing, defaultTemplate);
  const overrides =
    block.templateOverrides && Object.keys(block.templateOverrides).length > 0
      ? block.templateOverrides
      : undefined;

  let templateAnnotation: HeadingTemplateAnnotation | undefined;
  if (template !== undefined || overrides !== undefined) {
    templateAnnotation = {
      ...(template !== undefined ? { template } : {}),
      ...(overrides ? { params: overrides } : {}),
    };
  }

  // Reuse the parsed heading when the reconciled annotation says the same thing.
  if (annotationsEqual(existing, templateAnnotation)) return heading;

  return { ...heading, children: [...heading.children], templateAnnotation };
}

/**
 * The template name to serialize into `{[…]}`, or undefined for none.
 *
 * A template is only ANNOTATED when the author actually asked for it:
 *
 * - `autoTemplate` blocks carry an ephemeral, content-derived template that
 *   was never written down — emitting it would bake a guess into the source.
 * - A template equal to the `defaultTemplate` the doc was parsed with is what
 *   an un-annotated heading gets for free; annotating it would add `{[…]}` to
 *   every plain heading in the file.
 * - Otherwise the block's template wins — that is the programmatic edit.
 */
function resolveAnnotationTemplate(
  block: Block,
  existing: HeadingTemplateAnnotation | undefined,
  defaultTemplate: string,
): string | undefined {
  if (!block.template || block.autoTemplate === true) return existing?.template;

  const template = resolveTemplateName(block.template);
  // The annotation already says what the block says: keep the author's
  // spelling verbatim — including legacy aliases like `titleBlock`, and
  // including a default written out explicitly — so a round-trip never
  // rewrites bytes just to canonicalize or tidy a name.
  if (existing?.template && resolveTemplateName(existing.template) === template) {
    return existing.template;
  }
  // Reached only when the block's template DISAGREES with the annotation (or
  // there is none). Landing on the default means no annotation is needed.
  if (template === defaultTemplate) return undefined;
  return block.template;
}

function annotationsEqual(
  a: HeadingTemplateAnnotation | undefined,
  b: HeadingTemplateAnnotation | undefined,
): boolean {
  if (a === b) return true;
  if (!a || !b) return false;
  return a.template === b.template && paramsEqual(a.params, b.params);
}

function paramsEqual(
  a: Record<string, string> | undefined,
  b: Record<string, string> | undefined,
): boolean {
  if (a === b) return true;
  if (!a || !b) return false;
  const keys = Object.keys(a);
  if (keys.length !== Object.keys(b).length) return false;
  return keys.every((key) => Object.prototype.hasOwnProperty.call(b, key) && a[key] === b[key]);
}

type BlockSetting = 'build' | 'transition';

const SETTING_PARAM_KEYS: Record<BlockSetting, readonly string[]> = {
  build: BUILD_PARAM_KEYS,
  transition: ['transition', 'transitionDuration', 'transitionDirection'],
};

/** A block's build and transition as `{[…]}` parameters. */
function settingParams({
  build,
  transition,
}: Pick<Block, BlockSetting>): Record<BlockSetting, Record<string, string>> {
  return {
    build: build ? buildSpecParams(build) : {},
    transition: transition
      ? {
          transition: transition.type,
          ...(transition.duration !== undefined
            ? { transitionDuration: String(transition.duration) }
            : {}),
          ...(transition.direction ? { transitionDirection: transition.direction } : {}),
        }
      : {},
  };
}

/**
 * Write a block's typed `build` and `transition` into its parameters when they
 * say something else, and leave the author's spelling alone when they agree.
 * A wrong value the parser refused is one nobody changed, so it stays.
 */
function reconcileSettings(block: Block): Block {
  const attributes = block.sourceHeading?.attributes;
  const written = settingParams({
    ...coerceAnnotationValues(block.templateOverrides ?? {}).blockMeta,
    ...attributes?.blockMeta,
  });
  const current = settingParams(block);
  const changed = (['build', 'transition'] as const).filter(
    (setting) => !paramsEqual(written[setting], current[setting]),
  );
  if (changed.length === 0) return block;

  const params = { ...block.templateOverrides };
  const attrParams = { ...attributes?.params };
  const blockMeta = { ...attributes?.blockMeta };
  for (const setting of changed) {
    for (const key of SETTING_PARAM_KEYS[setting]) {
      delete params[key];
      delete attrParams[key];
    }
    Object.assign(params, current[setting]);
    // The in-memory Doc → MarkdownDocument → Doc path reads `blockMeta` and
    // does not parse the attribute strings again.
    delete blockMeta[setting];
    if (block[setting]) Object.assign(blockMeta, { [setting]: block[setting] });
  }
  return {
    ...block,
    templateOverrides: Object.keys(params).length > 0 ? params : undefined,
    ...(block.sourceHeading
      ? {
          sourceHeading: {
            ...block.sourceHeading,
            attributes: {
              ...attributes,
              params: Object.keys(attrParams).length > 0 ? attrParams : undefined,
              blockMeta,
            },
          },
        }
      : {}),
  };
}
