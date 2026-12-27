/**
 * timelineSource
 *
 * Line-level markdown rewrites for the timeline editor: set a block's
 * `duration` in its heading's `{[…]}` annotation, and patch a media
 * clip's timing on either a `{[audio …]}` / `{[video …]}` annotation or the
 * equivalent HTML element. Rewrites preserve unrelated source.
 */

import {
  matchTrailingPandocAttr,
  matchTrailingTemplateAnnotation,
  parseHtmlToNodes,
  parseMarkdown,
  parsePandocAttrTokens,
  serializePandocAttributes,
  tokenizeAttrTokens,
  splitKeyValueToken,
  quoteAttrValue,
  type MarkdownBlockNode,
} from '@bendyline/squisq/markdown';
import type {
  MediaEdits,
  VideoPipPosition,
  VideoPipShape,
  VideoPipSize,
  VideoPlacement,
} from '@bendyline/squisq/schemas';
import {
  MEDIA_EDIT_PARAMS,
  mediaEditHtmlAttribute,
  serializeMediaEdits,
} from '@bendyline/squisq/mediaEdit';
import { mediaElementSrc, standaloneMediaLink } from './embeddedMedia';
import { editSourceHeading, splitHeadingLine } from './headingTemplateLine';
import { setHeadingLineTransition, type TransitionFields } from './headingTransition';

/** Format a seconds value compactly: integers bare, else up to 2 decimals. */
export function formatSeconds(seconds: number): string {
  const clamped = Math.max(0, seconds);
  if (Number.isInteger(clamped)) return String(clamped);
  return String(Math.round(clamped * 100) / 100);
}

/**
 * Rewrite the text of 1-based `line`, leaving every other character — line
 * endings included — as it was. Null when there is no such line or `edit`
 * returns null.
 */
function editLine(
  source: string,
  line: number,
  edit: (text: string) => string | null,
): string | null {
  // Odd entries are the line terminators, so joining restores them verbatim.
  const parts = source.split(/(\r\n|\r|\n)/);
  const index = (line - 1) * 2;
  if (index < 0 || index >= parts.length) return null;
  const next = edit(parts[index]);
  if (next === null) return null;
  parts[index] = next;
  return parts.join('');
}

/**
 * Set (or with null, remove) one `key=value` among an annotation's tokens.
 * Every other token stays as written.
 */
function setParamToken(tokens: readonly string[], key: string, value: string | null): string[] {
  const hasKey = (token: string) => splitKeyValueToken(token)?.key === key;
  const at = tokens.findIndex(hasKey);
  const next = tokens.filter((token) => !hasKey(token));
  if (value !== null) {
    next.splice(at < 0 ? next.length : at, 0, `${key}=${quoteAttrValue(value)}`);
  }
  return next;
}

/**
 * Set/insert a `duration` on the heading at 1-based `line`, written in the
 * squisq-native squiggly form — `{[duration=<seconds>]}` on its own, or
 * folded into an existing `{[template …]}` annotation. Preserves any `{#id}`,
 * classes, and other Pandoc params, and migrates a legacy Pandoc
 * `{duration=…}` to the squiggly form (dropping the stale Pandoc key so the
 * two can't disagree). Returns the new full source, or null when no heading
 * starts on that line.
 */
export function setBlockDurationInSource(
  source: string,
  line: number,
  seconds: number | null,
): string | null {
  return setBlockTimeInSource(source, line, 'duration', seconds);
}

/** Set or clear a block's explicit start time on its source heading. */
export function setBlockStartTimeInSource(
  source: string,
  line: number,
  seconds: number | null,
): string | null {
  return setBlockTimeInSource(source, line, 'startTime', seconds);
}

function setBlockTimeInSource(
  source: string,
  line: number,
  key: 'duration' | 'startTime',
  seconds: number | null,
): string | null {
  const value = seconds == null ? null : formatSeconds(seconds);
  return editSourceHeading(source, line, (heading) => setHeadingLineParam(heading, key, value));
}

const EMPTY_HEADING_RE = /^ {0,3}#{1,6}[ \t]*$/;

/**
 * Set (or with null, remove) one block parameter in a heading line's `{[…]}`
 * tag, adding the tag when there is none. Null when `line` is not an ATX heading.
 */
export function setHeadingLineParam(
  line: string,
  key: string,
  value: string | null,
): string | null {
  if (EMPTY_HEADING_RE.test(line)) {
    return value === null ? line : `${line.trimEnd()} {[${key}=${quoteAttrValue(value)}]}`;
  }
  const parts = splitHeadingLine(line);
  if (!parts) return null;

  // A value in the Pandoc `{…}` block would win over the one in the `{[…]}`
  // tag, so it is always taken out.
  let pandoc = parts.pandoc.trim();
  const attrs = parts.pandocInner === null ? null : parsePandocAttrTokens(parts.pandocInner);
  const hadPandocValue = attrs?.params?.[key] !== undefined;
  if (attrs?.params && hadPandocValue) {
    delete attrs.params[key];
    const serialized = serializePandocAttributes(attrs);
    pandoc = serialized && serialized !== '{}' ? serialized : '';
  }

  const params = setParamToken(parts.params, key, value);
  if (value === null && !hadPandocValue && params.length === parts.params.length) return line;
  const tokens = parts.template ? [parts.template, ...params] : params;
  const tag = tokens.length > 0 ? `{[${tokens.join(' ')}]}` : '';

  // The two blocks can come in either order, and keep the one they have.
  const hadTag = parts.template !== '' || parts.params.length > 0;
  const tagFirst = hadTag && matchTrailingPandocAttr(line) !== null;
  const blocks = tagFirst ? [tag, pandoc] : [pandoc, tag];
  return `${parts.prefix}${[parts.text, ...blocks].filter(Boolean).join(' ')}`;
}

/** Rewrite a block transition on its source heading. */
export function setBlockTransitionInSource(
  source: string,
  line: number,
  transition: TransitionFields,
): string | null {
  return editSourceHeading(source, line, (heading) =>
    splitHeadingLine(heading) ? setHeadingLineTransition(heading, transition) : null,
  );
}

/** A patch to a media clip; numeric values are seconds, `null` removes the key. */
export interface MediaClipPatch {
  /** Point the clip at another file. */
  src?: string;
  startAt?: number | null;
  clipStart?: number | null;
  clipEnd?: number | null;
  spillover?: boolean | null;
  placement?: VideoPlacement | null;
  lockToBlock?: boolean | null;
  pipSize?: VideoPipSize | null;
  pipShape?: VideoPipShape | null;
  pipPosition?: VideoPipPosition | null;
  /**
   * The clip's complete edit recipe. Replaces every recipe parameter at once
   * (fields absent from the recipe are removed); `null` clears them all.
   * Unrelated parameters and attributes are untouched.
   */
  edits?: MediaEdits | null;
}

function setHtmlAttribute(openingTag: string, name: string, value: string | null): string {
  const attr = new RegExp(`\\s+${name}(?:\\s*=\\s*(?:"[^"]*"|'[^']*'|[^\\s>]+))?`, 'i');
  if (value === null) return openingTag.replace(attr, '');
  const escaped = value.replace(/&/g, '&amp;').replace(/"/g, '&quot;');
  if (attr.test(openingTag)) return openingTag.replace(attr, () => ` ${name}="${escaped}"`);
  return openingTag.replace(/\s*\/?>(?=$)/, (end) => ` ${name}="${escaped}"${end.trimStart()}`);
}

/** An HTML audio/video opening tag. A quoted attribute value may hold a `>`. */
const MEDIA_OPENING_TAG = `<(video|audio)\\b(?:"[^"]*"|'[^']*'|[^"'>])*>`;
const LEADING_MEDIA_TAG_RE = new RegExp(`^(\\s*)(${MEDIA_OPENING_TAG})`, 'i');

/** Patch timeline timing data on a standalone HTML audio/video element. */
function setHtmlMediaClipInLine(original: string, patch: MediaClipPatch): string | null {
  const match = LEADING_MEDIA_TAG_RE.exec(original);
  if (!match) return null;
  const [whole, indent, opening, tag] = match;
  const next = patchOpeningTag(opening, tag.toLowerCase() as 'video' | 'audio', patch);
  return `${indent}${next}${original.slice(whole.length)}`;
}

function patchOpeningTag(opening: string, tag: 'video' | 'audio', patch: MediaClipPatch): string {
  let next = opening;
  const timingPrefix = `data-squisq-${tag}`;
  if (patch.src !== undefined) next = setHtmlAttribute(next, 'src', patch.src);
  if (patch.startAt !== undefined) {
    next = setHtmlAttribute(
      next,
      `${timingPrefix}-start-at`,
      patch.startAt == null ? null : formatSeconds(patch.startAt),
    );
  }
  if (patch.clipStart !== undefined) {
    next = setHtmlAttribute(
      next,
      `${timingPrefix}-clip-start`,
      patch.clipStart == null ? null : formatSeconds(patch.clipStart),
    );
  }
  if (patch.clipEnd !== undefined) {
    next = setHtmlAttribute(
      next,
      `${timingPrefix}-clip-end`,
      patch.clipEnd == null ? null : formatSeconds(patch.clipEnd),
    );
  }
  if (tag === 'video' && patch.placement !== undefined) {
    next = setHtmlAttribute(
      next,
      'data-squisq-video-placement',
      patch.placement == null || patch.placement === 'content' ? null : patch.placement,
    );
  }
  if (tag === 'video' && patch.lockToBlock !== undefined) {
    next = setHtmlAttribute(
      next,
      'data-squisq-video-lock-to-block',
      patch.lockToBlock == null || patch.lockToBlock ? null : 'false',
    );
  }
  if (tag === 'video' && patch.pipSize !== undefined) {
    next = setHtmlAttribute(next, 'data-squisq-video-pip-size', patch.pipSize);
  }
  if (tag === 'video' && patch.pipShape !== undefined) {
    next = setHtmlAttribute(next, 'data-squisq-video-pip-shape', patch.pipShape);
  }
  if (tag === 'video' && patch.pipPosition !== undefined) {
    next = setHtmlAttribute(next, 'data-squisq-video-pip-position', patch.pipPosition);
  }
  if (patch.edits !== undefined) {
    const values = serializeMediaEdits(patch.edits ?? undefined);
    for (const { key } of MEDIA_EDIT_PARAMS) {
      next = setHtmlAttribute(next, mediaEditHtmlAttribute(tag, key), values[key]);
    }
  }
  return next;
}

/**
 * Apply one patch per line in a single rewrite — for edits that must land
 * together (a recipe propagated across a group of companion clips), so the
 * editor records them as one undo step. Returns null when any line is not a
 * recognized media line (nothing is written then).
 */
export function setMediaClipsInSource(
  source: string,
  patches: ReadonlyArray<{ line: number; patch: MediaClipPatch }>,
): string | null {
  let next = source;
  for (const { line, patch } of patches) {
    const result = setMediaClipInSource(next, line, patch);
    if (result == null) return null;
    next = result;
  }
  return next;
}

/**
 * Patch a `{[audio …]}` / `{[video …]}` annotation or standalone HTML media
 * element at 1-based `line`. Preserves unrelated parameters and attributes.
 * Returns the new full source, or null when the line is not recognized.
 */
export function setMediaClipInSource(
  source: string,
  line: number,
  patch: MediaClipPatch,
): string | null {
  return editLine(
    source,
    line,
    (text) => setHtmlMediaClipInLine(text, patch) ?? setAnnotationClipInLine(text, patch),
  );
}

/** Patch the settings of a `{[audio …]}` / `{[video …]}` annotation. */
function setAnnotationClipInLine(original: string, patch: MediaClipPatch): string | null {
  const m = matchTrailingTemplateAnnotation(original);
  if (!m) return null;

  const [template, ...params] = tokenizeAttrTokens(m.inner.trim());
  if (!template || !['audio', 'video', 'media'].includes(template)) return null;

  let tokens = params;
  const apply = (key: string, value: string | null) => {
    tokens = setParamToken(tokens, key, value);
  };
  if (patch.src !== undefined) apply('src', patch.src);
  if (patch.startAt !== undefined) {
    apply('startAt', patch.startAt == null ? null : formatSeconds(patch.startAt));
    // `startTime` is an alias of `startAt`, and would apply once that is gone.
    apply('startTime', null);
  }
  if (patch.clipStart !== undefined)
    apply('clipStart', patch.clipStart == null ? null : formatSeconds(patch.clipStart));
  if (patch.clipEnd !== undefined)
    apply('clipEnd', patch.clipEnd == null ? null : formatSeconds(patch.clipEnd));
  if (patch.spillover !== undefined) apply('spillover', patch.spillover ? 'true' : null);
  if (patch.placement !== undefined) {
    // Normalize all placement aliases onto the canonical key. Clearing must
    // also clear aliases or `pip=true` would silently keep winning on parse.
    apply('presentation', null);
    apply('pip', null);
    apply('overlay', null);
    apply('placement', patch.placement);
  }
  if (patch.lockToBlock !== undefined) {
    apply('lockToBlock', patch.lockToBlock == null ? null : patch.lockToBlock ? 'true' : 'false');
  }
  if (patch.pipSize !== undefined) apply('pipSize', patch.pipSize);
  if (patch.pipShape !== undefined) apply('pipShape', patch.pipShape);
  if (patch.pipPosition !== undefined) apply('pipPosition', patch.pipPosition);
  if (patch.edits !== undefined) {
    const values = serializeMediaEdits(patch.edits ?? undefined);
    for (const { key } of MEDIA_EDIT_PARAMS) apply(key, values[key]);
  }

  const annotation = `{[${[template, ...tokens].join(' ')}]}`;
  const prefix = original.slice(0, m.index).replace(/\s+$/, '');
  return prefix ? `${prefix} ${annotation}` : annotation;
}

/** A timed media clip's identity for (re)writing its annotation. */
export interface ClipSpec {
  kind: 'audio' | 'video';
  src: string;
  clipStart?: number;
  clipEnd?: number;
  spillover?: boolean;
  placement?: Exclude<VideoPlacement, 'content'>;
  lockToBlock?: boolean;
  pipSize?: VideoPipSize;
  pipShape?: VideoPipShape;
  pipPosition?: VideoPipPosition;
  /** Edit recipe, carried along when the clip is relocated. */
  edits?: MediaEdits;
}

/** Build a `{[audio|video src=… startAt=… clipEnd=…]}` annotation string. */
export function buildClipAnnotation(spec: ClipSpec, startAt: number): string {
  const parts: string[] = [spec.kind, `src=${quoteAttrValue(spec.src)}`];
  if (spec.placement) parts.push(`placement=${spec.placement}`);
  if (spec.lockToBlock != null) parts.push(`lockToBlock=${spec.lockToBlock}`);
  if (spec.pipSize) parts.push(`pipSize=${spec.pipSize}`);
  if (spec.pipShape) parts.push(`pipShape=${spec.pipShape}`);
  if (spec.pipPosition) parts.push(`pipPosition=${spec.pipPosition}`);
  if (startAt > 0) parts.push(`startAt=${formatSeconds(startAt)}`);
  if (spec.clipStart != null && spec.clipStart > 0) {
    parts.push(`clipStart=${formatSeconds(spec.clipStart)}`);
  }
  if (spec.clipEnd != null) parts.push(`clipEnd=${formatSeconds(spec.clipEnd)}`);
  if (spec.spillover) parts.push('spillover=true');
  const edits = serializeMediaEdits(spec.edits);
  for (const { key } of MEDIA_EDIT_PARAMS) {
    const value = edits[key];
    if (value != null) parts.push(`${key}=${quoteAttrValue(value)}`);
  }
  return `{[${parts.join(' ')}]}`;
}

/** Where a clip is written in the source, and what to write for it instead. */
interface LocatedClip {
  start: number;
  end: number;
  text: string;
}

/**
 * Find the clip on the line at offset `lineStart` of `source`. `node` is the
 * top-level node on that line, ending at `nodeEnd`; `sectionEnd` is where the
 * block's own body ends. Null when the clip is not there, or is a link among
 * other text: a link can only become a tag when it is all its paragraph holds.
 */
function locateClip(
  source: string,
  node: MarkdownBlockNode,
  { lineStart, nodeEnd, sectionEnd }: { lineStart: number; nodeEnd: number; sectionEnd: number },
  spec: ClipSpec,
  startAt: number,
): LocatedClip | null {
  const timing: MediaClipPatch = {
    startAt: startAt > 0 ? startAt : null,
    ...(spec.clipStart !== undefined ? { clipStart: spec.clipStart } : {}),
    ...(spec.clipEnd !== undefined ? { clipEnd: spec.clipEnd } : {}),
  };
  const written = source.slice(lineStart, nodeEnd);

  if (matchTrailingTemplateAnnotation(written)?.index === 0) {
    const text = setAnnotationClipInLine(written, timing);
    return text === null ? null : { start: lineStart, end: nodeEnd, text };
  }

  const link = standaloneMediaLink(node);
  if (link?.url === spec.src) {
    const annotation = buildClipAnnotation(spec, startAt);
    // The tag shows no text, so keep the author's beside it.
    const label = link.text && !spec.src.includes(link.text) ? link.text : null;
    const text = label ? `${annotation.slice(0, -2)} title=${quoteAttrValue(label)}]}` : annotation;
    return { start: lineStart, end: nodeEnd, text };
  }

  for (const match of written.matchAll(new RegExp(MEDIA_OPENING_TAG, 'gi'))) {
    const tag = match[1].toLowerCase() as 'video' | 'audio';
    if (tag !== spec.kind) continue;
    const start = lineStart + match.index;
    const bodyStart = start + match[0].length;
    const nextTag = /<\/?(?:video|audio)\b[^>]*>/i.exec(source.slice(bodyStart, sectionEnd));
    const end = nextTag?.[0].toLowerCase().startsWith(`</${tag}`)
      ? bodyStart + nextTag.index + nextTag[0].length
      : bodyStart;
    const [element] = parseHtmlToNodes(source.slice(start, end));
    if (element?.type !== 'htmlElement' || mediaElementSrc(element) !== spec.src) continue;
    return {
      start,
      end,
      text: patchOpeningTag(match[0], tag, timing) + source.slice(bodyStart, end),
    };
  }
  return null;
}

/**
 * Place a timed clip into the block whose heading is at 1-based
 * `targetHeadingLine`; null leaves it in the block it is in. An HTML
 * audio/video element keeps its representation and receives timing data
 * attributes, an annotation keeps its other settings, and a link that is all
 * its paragraph holds becomes a `{[audio …]}` or `{[video …]}` annotation. The
 * clip is moved between block bodies, or rewritten in place when the target is
 * its own block. Text around the clip stays where it is.
 *
 * This is what lets a clip be dragged from one block into another on the
 * timeline: its representation relocates to the target block's body.
 *
 * Returns null when no clip that can be timed is on that line.
 */
export function placeClipInBlock(
  source: string,
  fromLine: number,
  targetHeadingLine: number | null,
  spec: ClipSpec,
  startAt: number,
): string | null {
  // Offset of the start of each line.
  const lineStarts = [0];
  for (const match of source.matchAll(/\r\n|\r|\n/g)) {
    lineStarts.push(match.index + match[0].length);
  }
  const startOf = (line: number) => lineStarts[line - 1] ?? source.length;
  const nodes = parseMarkdown(source).children.flatMap((node) =>
    node.position
      ? [{ node, line: node.position.start.line, endLine: node.position.end.line }]
      : [],
  );
  const headings = nodes.filter(({ node }) => node.type === 'heading');
  const from = nodes.find(({ line, endLine }) => line <= fromLine && fromLine <= endLine);
  if (!from) return null;

  const lineStart = startOf(fromLine);
  const next = headings.find(({ line }) => line > fromLine);
  const clip = locateClip(
    source,
    from.node,
    {
      lineStart,
      nodeEnd:
        startOf(from.endLine) + /^[^\r\n]*/.exec(source.slice(startOf(from.endLine)))![0].length,
      sectionEnd: next ? startOf(next.line) : source.length,
    },
    spec,
    Math.max(0, startAt),
  );
  if (!clip) return null;

  const owner = [...headings].reverse().find(({ line }) => line <= fromLine);
  if (targetHeadingLine === null || owner?.line === targetHeadingLine) {
    return source.slice(0, clip.start) + clip.text + source.slice(clip.end);
  }
  const target = headings.find(({ line }) => line === targetHeadingLine);
  if (!target) return null;

  // Take the clip out, and its lines with it when nothing else is on them.
  const lineRest = /^([^\r\n]*)(?:\r\n|\r|\n|$)/.exec(source.slice(clip.end))!;
  const alone = (source.slice(lineStart, clip.start) + lineRest[1]).trim() === '';
  const cutStart = alone ? lineStart : clip.start;
  const cutEnd = alone ? clip.end + lineRest[0].length : clip.end;

  // Under the target heading it needs blank lines around it: glued to the text
  // there, a tag is read as text, and text after an element as raw HTML.
  const eol = /\r\n|\r|\n/.exec(source)?.[0] ?? '\n';
  const at = startOf(target.endLine + 1);
  const above = /[\r\n]$/.test(source.slice(0, at)) ? eol : eol + eol;
  const below = /^[^\r\n]*\S/.test(source.slice(at)) ? eol + eol : eol;
  const inserted = above + clip.text + below;
  return at <= cutStart
    ? source.slice(0, at) + inserted + source.slice(at, cutStart) + source.slice(cutEnd)
    : source.slice(0, cutStart) + source.slice(cutEnd, at) + inserted + source.slice(at);
}
