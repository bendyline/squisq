/**
 * Finding and removing the references a document's source makes to its stored
 * files, for the Attachments panel. One set of scanners serves both, so the
 * panel never calls a file unused that removing it would edit.
 */

import {
  parseMarkdown,
  splitFrontmatterBlock,
  splitKeyValueToken,
  tokenizeAttrTokens,
  walkMarkdownTree,
} from '@bendyline/squisq/markdown';
import {
  TABLE_FED_TEMPLATES,
  isMediaAnnotationName,
  resolveTemplateName,
} from '@bendyline/squisq/doc';
import { escapeLinkLabel } from './markdownDestination';
import { maskMarkdownFencedCode } from './markdownCodeFence';

interface SourceRange {
  start: number;
  end: number;
}

interface SourceEdit extends SourceRange {
  text: string;
}

/** A link or image in the source; `label` is what its brackets hold. */
interface InlineReference extends SourceRange {
  image: boolean;
  label: SourceRange;
  destination: string;
}

interface LinkDefinition extends SourceRange {
  destination: string;
}

interface HtmlAttribute extends SourceRange {
  name: string;
  value: string;
}

interface HtmlTag extends SourceRange {
  name: string;
  closing: boolean;
  attributes: HtmlAttribute[];
}

interface Annotation extends SourceRange {
  tokens: (SourceRange & { text: string })[];
}

const MEDIA_REFERENCE_PARAM_KEYS = new Set([
  'audio',
  'file',
  'href',
  'image',
  'imagesrc',
  'path',
  'poster',
  'src',
  'url',
  'video',
]);

/** Parameters that add a file to a block or clip rather than being its subject. */
const ACCESSORY_PARAM_KEYS = new Set(['audio', 'poster']);

const HTML_MEDIA_ATTRS = new Set(['src', 'href', 'poster']);

/** Elements that exist to show their `src`, with a closing tag of their own. */
const HTML_EMBED_ELEMENTS = new Set(['video', 'audio', 'iframe', 'object']);

/**
 * Collect media references from the document source. Used by the Attachments panel
 * to distinguish stored files that are actually referenced by the document
 * from files that only exist in the bin.
 */
export function collectMediaReferencesFromMarkdown(source: string): ReadonlySet<string> {
  const searchable = maskMarkdownFencedCode(source);
  const refs = new Set<string>();
  for (const { destination } of scanInlineReferences(searchable, scanDefinitions(searchable))) {
    if (destination) refs.add(destination);
  }
  for (const tag of scanHtmlTags(searchable)) {
    for (const { name, value } of tag.attributes) {
      if (HTML_MEDIA_ATTRS.has(name) && value) refs.add(value);
    }
  }
  for (const annotation of scanAnnotations(searchable)) {
    for (const token of annotation.tokens) {
      const file = mediaParamOf(token.text);
      if (file?.value) refs.add(file.value);
    }
  }
  return refs;
}

/**
 * Remove every reference to a media asset without reparsing and reserializing
 * the document, so unrelated author formatting stays: links, images, HTML
 * players and `{[…]}` annotations. Code samples are not references and stay as
 * they are, and what a removed link or tag held of another file is kept.
 */
export function removeMediaReferencesFromMarkdown(source: string, mediaPath: string): string {
  if (!mediaPath || !source) return source;
  const searchable = maskSamples(source);
  return applyEdits(source, [
    ...inlineReferenceEdits(searchable, mediaPath),
    ...htmlEdits(searchable, mediaPath),
    ...scanAnnotations(searchable).flatMap((annotation) =>
      annotationEdits(searchable, annotation, mediaPath),
    ),
  ]);
}

// ── Edits ────────────────────────────────────────────────────────────

const within = (inner: SourceRange, outer: SourceRange): boolean =>
  inner.start >= outer.start && inner.end <= outer.end;

const deletion = (start: number, end: number): SourceEdit => ({ start, end, text: '' });

/** The references inside the label of `refs[index]`; they follow it in order. */
function heldReferences(refs: readonly InlineReference[], index: number): InlineReference[] {
  const { label } = refs[index]!;
  const held: InlineReference[] = [];
  for (let i = index + 1; i < refs.length && refs[i]!.start < label.end; i++) {
    if (within(refs[i]!, label)) held.push(refs[i]!);
  }
  return held;
}

/** Apply the edits; a line that held nothing else goes with its line break. */
function applyEdits(source: string, edits: SourceEdit[]): string {
  const applied: SourceEdit[] = [];
  for (const edit of [...edits].sort((a, b) => a.start - b.start || b.end - a.end)) {
    const previous = applied[applied.length - 1];
    if (!previous || edit.start >= previous.end) applied.push(edit);
  }

  let result = '';
  let cursor = 0;
  let index = 0;
  while (index < applied.length) {
    const lineStart = source.lastIndexOf('\n', applied[index]!.start - 1) + 1;
    let line = '';
    let position = lineStart;
    let lineEnd = lineStart;
    do {
      const edit = applied[index]!;
      line += source.slice(position, edit.start) + edit.text;
      position = edit.end;
      const newline = source.indexOf('\n', edit.end);
      lineEnd = newline === -1 ? source.length : newline + 1;
      index += 1;
    } while (index < applied.length && applied[index]!.start < lineEnd);
    line += source.slice(position, lineEnd);
    result += source.slice(cursor, lineStart) + (line.trim() === '' ? '' : line);
    cursor = lineEnd;
  }
  return result + source.slice(cursor);
}

function inlineReferenceEdits(source: string, mediaPath: string): SourceEdit[] {
  const definitions = scanDefinitions(source);
  const refs = scanInlineReferences(source, definitions);
  const edits = [...definitions.values()]
    .filter((definition) => definition.destination === mediaPath)
    .map(({ start, end }) => deletion(start, end));

  for (const [index, ref] of refs.entries()) {
    const pictures = heldReferences(refs, index).filter((inner) => inner.image);
    if (ref.destination === mediaPath) {
      if (!ref.image && pictures.some((inner) => inner.destination !== mediaPath)) {
        edits.push(deletion(ref.start, ref.label.start), deletion(ref.label.end, ref.end));
      } else {
        edits.push(deletion(ref.start, ref.end));
      }
      continue;
    }
    // A link that showed only this picture keeps the picture's text instead.
    const [picture] = pictures;
    if (ref.image || picture?.destination !== mediaPath) continue;
    const label = source.slice(ref.label.start, ref.label.end).trim();
    if (label !== source.slice(picture.start, picture.end)) continue;
    const alt = source.slice(picture.label.start, picture.label.end);
    edits.unshift({
      start: picture.start,
      end: picture.end,
      text: alt.trim() ? alt : escapeLinkLabel(ref.destination),
    });
  }
  return edits;
}

function htmlEdits(source: string, mediaPath: string): SourceEdit[] {
  const tags = scanHtmlTags(source);
  const attributeOf = (tag: HtmlTag, name: string) =>
    tag.attributes.find((attribute) => attribute.name === name);
  const points = (tag: HtmlTag, name: string) => attributeOf(tag, name)?.value === mediaPath;
  const edits: SourceEdit[] = [];

  for (const [index, tag] of tags.entries()) {
    if (tag.closing) continue;
    const close = closingTagOf(tags, index);
    const inside = close ? tags.slice(index + 1, tags.indexOf(close)) : [];

    if (tag.name === 'a') {
      if (points(tag, 'href')) {
        const held = source.slice(tag.end, close?.start ?? tag.end);
        const holdsOtherMedia =
          /!\[/.test(held) ||
          inside.some((inner) => attributeOf(inner, 'src') && !points(inner, 'src'));
        if (close && !holdsOtherMedia) edits.push(deletion(tag.start, close.end));
        else {
          edits.push(deletion(tag.start, tag.end));
          if (close) edits.push(deletion(close.start, close.end));
        }
        continue;
      }
      const picture = inside.find((inner) => inner.name === 'img' && points(inner, 'src'));
      if (
        close &&
        picture &&
        source.slice(tag.end, close.start).trim() === source.slice(picture.start, picture.end)
      ) {
        const text = attributeOf(picture, 'alt') ?? attributeOf(tag, 'href');
        if (text?.value.trim()) {
          edits.unshift({
            start: picture.start,
            end: picture.end,
            text: text.value.replace(/&/g, '&amp;').replace(/</g, '&lt;'),
          });
        }
      }
      continue;
    }

    if (HTML_EMBED_ELEMENTS.has(tag.name)) {
      const sources = inside.filter((inner) => inner.name === 'source' && !inner.closing);
      const lostSources = sources.filter((inner) => points(inner, 'src'));
      const isShown =
        points(tag, 'src') ||
        (!attributeOf(tag, 'src') &&
          lostSources.length > 0 &&
          lostSources.length === sources.length);
      if (isShown) {
        edits.push(deletion(tag.start, (close ?? tag).end));
        continue;
      }
    } else if (points(tag, 'src')) {
      edits.push(deletion(tag.start, tag.end));
      continue;
    }
    const poster = attributeOf(tag, 'poster');
    if (poster?.value === mediaPath) {
      const gap = /\s*$/.exec(source.slice(tag.start, poster.start))?.[0].length ?? 0;
      edits.push(deletion(poster.start - gap, poster.end));
    }
  }
  return edits;
}

function closingTagOf(tags: readonly HtmlTag[], openIndex: number): HtmlTag | undefined {
  const { name } = tags[openIndex]!;
  let depth = 0;
  for (const tag of tags.slice(openIndex)) {
    if (tag.name !== name) continue;
    depth += tag.closing ? -1 : 1;
    if (depth === 0) return tag;
  }
  return undefined;
}

function annotationEdits(source: string, annotation: Annotation, mediaPath: string): SourceEdit[] {
  const { tokens } = annotation;
  const lost = tokens.filter((token) => mediaParamOf(token.text)?.value === mediaPath);
  if (lost.length === 0) return [];

  const first = tokens[0]!.text;
  const template = splitKeyValueToken(first) || /^[#.]/.test(first) ? null : first;
  const losesSubject = lost.some(
    (token) => !ACCESSORY_PARAM_KEYS.has(mediaParamOf(token.text)!.key),
  );
  const left = tokens.length - lost.length;
  const isEmptied =
    template === null
      ? left === 0
      : losesSubject &&
        (left === 1 ||
          isMediaAnnotationName(template) ||
          TABLE_FED_TEMPLATES.has(resolveTemplateName(template)));
  if (isEmptied) {
    const gap = /[ \t]*$/.exec(source.slice(0, annotation.start))?.[0].length ?? 0;
    return [deletion(annotation.start - gap, annotation.end)];
  }
  return lost.map((token) => {
    const index = tokens.indexOf(token);
    return index > 0
      ? deletion(tokens[index - 1]!.end, token.end)
      : deletion(token.start, tokens[1]!.start);
  });
}

function mediaParamOf(token: string): { key: string; value: string } | null {
  const pair = splitKeyValueToken(token);
  const key = pair?.key.toLowerCase() ?? '';
  return pair && MEDIA_REFERENCE_PARAM_KEYS.has(key) ? { key, value: pair.value } : null;
}

// ── Scanners ─────────────────────────────────────────────────────────

/** The source with code of every kind and HTML comments blanked, offsets kept. */
function maskSamples(source: string): string {
  const { body } = splitFrontmatterBlock(source);
  const bodyStart = source.length - body.length;
  const samples: SourceRange[] = [];
  walkMarkdownTree(parseMarkdown(body, { frontmatter: false }), (node) => {
    if (node.type !== 'code' && node.type !== 'inlineCode') return;
    const start = node.position?.start.offset;
    const end = node.position?.end.offset;
    if (start !== undefined && end !== undefined) {
      samples.push({ start: start + bodyStart, end: end + bodyStart });
    }
  });
  let masked = '';
  let cursor = 0;
  for (const { start, end } of samples.sort((a, b) => a.start - b.start)) {
    if (start < cursor) continue;
    masked += source.slice(cursor, start) + blank(source.slice(start, end));
    cursor = end;
  }
  masked += source.slice(cursor);
  return masked.replace(/<!--[\s\S]*?-->/g, blank);
}

const blank = (text: string): string => text.replace(/[^\r\n]/g, ' ');

/** Offset of the first blank line at or after `from`, which ends any paragraph. */
function paragraphEnd(source: string, from: number): number {
  const pattern = /\n[ \t\r]*\n/g;
  pattern.lastIndex = from;
  return pattern.exec(source)?.index ?? source.length;
}

/** Offset of the first unescaped `needle` in `[from, limit)`, or -1. */
function findUnescaped(source: string, needle: string, from: number, limit: number): number {
  for (let i = from; i < limit; i++) {
    if (source[i] === '\\') i += 1;
    else if (source[i] === needle) return i;
  }
  return -1;
}

const DEFINITION_RE =
  /^ {0,3}\[(?!\^)((?:\\.|[^[\]\\\n])+)\]:[ \t]*(?:\r?\n[ \t]*)?(<[^<>\n]*>|[^\s<]\S*)(?:(?:[ \t]+|[ \t]*\r?\n[ \t]*)(?:"[^"\n]*"|'[^'\n]*'|\([^()\n]*\)))?[ \t\r]*$/gm;

const labelKey = (label: string): string => label.trim().replace(/\s+/g, ' ').toLowerCase();

/** Link reference definitions (`[id]: path "title"`) by label. */
function scanDefinitions(source: string): Map<string, LinkDefinition> {
  const definitions = new Map<string, LinkDefinition>();
  for (const match of source.matchAll(DEFINITION_RE)) {
    const key = labelKey(match[1]!);
    if (definitions.has(key)) continue;
    definitions.set(key, {
      start: match.index,
      end: match.index + match[0].length,
      destination: unescapeDestination(match[2]!.replace(/^<|>$/g, '')),
    });
  }
  return definitions;
}

/** Links and images in source order, a link before the pictures it holds. */
function scanInlineReferences(
  source: string,
  definitions: ReadonlyMap<string, LinkDefinition>,
): InlineReference[] {
  const refs: InlineReference[] = [];
  // Where scanning goes on after a label or a definition it has reached.
  const jumps = new Map([...definitions.values()].map(({ start, end }) => [start, end]));
  let escapedAt = -1;
  let limit = -1;
  for (let i = 0; i < source.length; i++) {
    const jump = jumps.get(i);
    if (jump !== undefined && jump > i) {
      i = jump - 1;
      continue;
    }
    if (source[i] === '\\') {
      i += 1;
      escapedAt = i;
      continue;
    }
    if (source[i] !== '[' || (source[i - 1] === '@' && escapedAt !== i - 1)) continue;
    if (i >= limit) limit = paragraphEnd(source, i);
    const close = findClosingBracket(source, i, limit);
    if (close === -1) continue;
    const label = { start: i + 1, end: close };
    const target =
      source[close + 1] === '('
        ? readInlineTarget(source, close + 1, limit)
        : readReferenceTarget(source, label, limit, definitions);
    if (!target) continue;
    const image = source[i - 1] === '!' && escapedAt !== i - 1;
    refs.push({
      image,
      start: image ? i - 1 : i,
      end: target.end,
      label,
      destination: target.destination,
    });
    jumps.set(close, target.end);
  }
  // A link cannot hold a link: the inner one wins and the outer is text.
  return refs.filter(
    (ref, index) => ref.image || heldReferences(refs, index).every((inner) => inner.image),
  );
}

function findClosingBracket(source: string, openIndex: number, limit: number): number {
  let depth = 0;
  for (let i = openIndex; i < limit; i++) {
    if (source[i] === '\\') i += 1;
    else if (source[i] === '[') depth += 1;
    else if (source[i] === ']' && --depth === 0) return i;
  }
  return -1;
}

/** `(destination "title")` at `open`, or null when it is not a link's end. */
function readInlineTarget(
  source: string,
  open: number,
  limit: number,
): { destination: string; end: number } | null {
  const skipSpace = (from: number): number => {
    let i = from;
    while (i < limit && /\s/.test(source[i]!)) i += 1;
    return i;
  };
  let i = skipSpace(open + 1);
  let destination: string;
  if (source[i] === '<') {
    const close = findUnescaped(source, '>', i + 1, limit);
    destination = source.slice(i + 1, close);
    if (close === -1 || destination.includes('\n')) return null;
    i = close + 1;
  } else {
    const start = i;
    let depth = 0;
    for (; i < limit && !/\s/.test(source[i]!); i++) {
      if (source[i] === '\\') i += 1;
      else if (source[i] === '(') depth += 1;
      else if (source[i] === ')' && --depth < 0) break;
    }
    destination = source.slice(start, i);
  }
  const afterDestination = i;
  i = skipSpace(i);
  if (i > afterDestination && /["'(]/.test(source[i] ?? '')) {
    const close = findUnescaped(source, source[i] === '(' ? ')' : source[i]!, i + 1, limit);
    if (close === -1) return null;
    i = skipSpace(close + 1);
  }
  return i < limit && source[i] === ')'
    ? { destination: unescapeDestination(destination), end: i + 1 }
    : null;
}

/** `[text][id]`, `[id][]` or `[id]`, when the document defines `id`. */
function readReferenceTarget(
  source: string,
  label: SourceRange,
  limit: number,
  definitions: ReadonlyMap<string, LinkDefinition>,
): { destination: string; end: number } | null {
  if (definitions.size === 0) return null;
  let id = source.slice(label.start, label.end);
  let end = label.end + 1;
  if (source[end] === '[') {
    const close = findUnescaped(source, ']', end + 1, limit);
    if (close === -1) return null;
    id = source.slice(end + 1, close).trim() || id;
    end = close + 1;
  }
  const definition = definitions.get(labelKey(id));
  return definition ? { destination: definition.destination, end } : null;
}

const HTML_TAG_RE = /<(\/?)([a-z][\w:-]*)((?:"[^"]*"|'[^']*'|[^'"<>])*)>/gi;
const HTML_ATTRIBUTE_RE = /([^\s"'<>/=]+)(?:\s*=\s*(?:"([^"]*)"|'([^']*)'|([^\s"'=<>`]+)))?/g;

function scanHtmlTags(source: string): HtmlTag[] {
  return Array.from(source.matchAll(HTML_TAG_RE), (match) => {
    const [text, slash = '', name = '', rest = ''] = match;
    const restStart = match.index + 1 + slash.length + name.length;
    return {
      name: name.toLowerCase(),
      closing: slash !== '',
      start: match.index,
      end: match.index + text.length,
      attributes: Array.from(rest.matchAll(HTML_ATTRIBUTE_RE), (attribute) => ({
        name: attribute[1]!.toLowerCase(),
        value: unescapeHtml(attribute[2] ?? attribute[3] ?? attribute[4] ?? ''),
        start: restStart + attribute.index,
        end: restStart + attribute.index + attribute[0].length,
      })),
    };
  });
}

/** Every `{[…]}` with its tokens; a quoted value may hold a `]`. */
function scanAnnotations(source: string): Annotation[] {
  const annotations: Annotation[] = [];
  for (let open = source.indexOf('{['); open !== -1; open = source.indexOf('{[', open + 2)) {
    const limit = paragraphEnd(source, open);
    const close = findAnnotationEnd(source, open + 2, limit);
    if (close === -1) continue;
    let cursor = open + 2;
    const tokens = tokenizeAttrTokens(source.slice(cursor, close)).map((text) => {
      const start = source.indexOf(text, cursor);
      cursor = start + text.length;
      return { text, start, end: cursor };
    });
    annotations.push({ start: open, end: close + 2, tokens });
  }
  return annotations;
}

/** Offset of the `]}` that ends an annotation's interior, or -1. */
function findAnnotationEnd(source: string, from: number, limit: number): number {
  for (let i = from; i < limit; i++) {
    const char = source[i]!;
    if (char === ']') return source[i + 1] === '}' ? i : -1;
    // A quote opens a run only where a value starts, as in the tokenizer.
    if ((char === '"' || char === "'") && /[\s=[]/.test(source[i - 1]!)) {
      const close = findUnescaped(source, char, i + 1, limit);
      if (close !== -1) i = close;
    }
  }
  return -1;
}

function unescapeDestination(value: string): string {
  return unescapeHtml(value.replace(/\\([!-/:-@[-`{-~])/g, '$1'));
}

function unescapeHtml(value: string): string {
  return value
    .replace(/&lt;/g, '<')
    .replace(/&gt;/g, '>')
    .replace(/&quot;/g, '"')
    .replace(/&#39;|&apos;/g, "'")
    .replace(/&amp;/g, '&');
}
