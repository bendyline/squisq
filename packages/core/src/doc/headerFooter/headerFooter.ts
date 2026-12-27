/**
 * Document header and footer: the `squisq-header` / `squisq-footer`
 * frontmatter contract shared by every rendition.
 *
 * A value is Squisq-flavored inline Markdown, one ROW per non-blank line. A
 * row splits into up to three ZONES at an unescaped `|` with whitespace (or
 * the line's edge) on both sides, outside code spans: no separator is a
 * centered row, one is left + right, two is left + center + right. `\|` is a
 * literal pipe. Inside a zone, `{[page]}`, `{[pages]}` and `{[date]}` (with
 * `:short` / `:iso` / `:long` variants) are placeholders each rendition fills
 * in — natively (Word and PowerPoint fields) where it can, as text otherwise.
 *
 * Zones are parsed with `parseMarkdown` only, never `markdownToDoc`: a zone
 * that is nothing but `{[date]}` would otherwise read as a standalone
 * template tag, and `- {[page]} -` as a list. Framework-free and pure.
 */

import { parseMarkdown } from '../../markdown/parse.js';
import type {
  MarkdownBlockNode,
  MarkdownContainerDirective,
  MarkdownDocument,
  MarkdownInlineNode,
  MarkdownParagraph,
} from '../../markdown/types.js';

/** The frontmatter keys that hold a document's header and footer. */
export const HEADER_FOOTER_FRONTMATTER_KEYS = Object.freeze({
  header: 'squisq-header',
  footer: 'squisq-footer',
} as const);

export type HeaderFooterKind = keyof typeof HEADER_FOOTER_FRONTMATTER_KEYS;

export type HeaderFooterAlign = 'left' | 'center' | 'right';

export const HEADER_FOOTER_ALIGNS: readonly HeaderFooterAlign[] = Object.freeze([
  'left',
  'center',
  'right',
]);

/** One line of a header or footer: inline content per zone (empty zones absent). */
export interface HeaderFooterRow {
  left?: MarkdownInlineNode[];
  center?: MarkdownInlineNode[];
  right?: MarkdownInlineNode[];
}

/** A parsed header or footer. */
export interface HeaderFooterContent {
  rows: HeaderFooterRow[];
}

/** The authored header/footer source text, trimmed; absent when unset or blank. */
export interface HeaderFooterSource {
  header?: string;
  footer?: string;
}

function sourceText(value: unknown): string | undefined {
  // `squisq-footer: 2026` reads back as a number; it is still footer text.
  const text =
    typeof value === 'string'
      ? value
      : typeof value === 'number' || typeof value === 'boolean'
        ? String(value)
        : undefined;
  const trimmed = text?.trim();
  return trimmed ? trimmed : undefined;
}

/** Read the authored header/footer source from a document's frontmatter. */
export function readHeaderFooterSource(
  frontmatter: Record<string, unknown> | undefined,
): HeaderFooterSource {
  if (!frontmatter) return {};
  const header = sourceText(frontmatter[HEADER_FOOTER_FRONTMATTER_KEYS.header]);
  const footer = sourceText(frontmatter[HEADER_FOOTER_FRONTMATTER_KEYS.footer]);
  return { ...(header ? { header } : {}), ...(footer ? { footer } : {}) };
}

// ── Zones ────────────────────────────────────────────────────────────────

/**
 * Split one row's source into zone sources at its separators. Escapes and
 * code spans are skipped over and kept verbatim, so the zone's own parse
 * still sees `\|` (a literal pipe) and the code span.
 */
export function splitHeaderFooterZones(line: string): string[] {
  const parts: string[] = [];
  let start = 0;
  let i = 0;
  while (i < line.length) {
    const ch = line[i];
    if (ch === '\\') {
      i += 2;
      continue;
    }
    if (ch === '`') {
      let run = 1;
      while (line[i + run] === '`') run++;
      const fence = '`'.repeat(run);
      let close = line.indexOf(fence, i + run);
      // A closing run must be exactly as long as the opening one.
      while (close !== -1 && line[close + run] === '`') {
        let longer = close;
        while (line[longer] === '`') longer++;
        close = line.indexOf(fence, longer);
      }
      i = close === -1 ? i + run : close + run;
      continue;
    }
    if (ch === '|') {
      const before = i === 0 || /\s/.test(line[i - 1]);
      const after = i === line.length - 1 || /\s/.test(line[i + 1]);
      if (before && after) {
        parts.push(line.slice(start, i));
        start = i + 1;
      }
    }
    i++;
  }
  parts.push(line.slice(start));
  return parts.map((part) => part.trim());
}

/** Zone sources → aligned slots: one is centered, two left/right, three left/center/right. */
function assignZones(parts: string[]): Partial<Record<HeaderFooterAlign, string>> {
  if (parts.length === 1) return { center: parts[0] };
  if (parts.length === 2) return { left: parts[0], right: parts[1] };
  // More than three: the extra separators stay literal pipes in the center.
  return {
    left: parts[0],
    center: parts.slice(1, -1).join(' \\| '),
    right: parts[parts.length - 1],
  };
}

const ORDERED_MARKER_RE = /^(\d{1,9})([.)])(\s|$)/;

function stripPositions<T>(value: T): T {
  if (Array.isArray(value)) return value.map(stripPositions) as T;
  if (!value || typeof value !== 'object') return value;
  const out: Record<string, unknown> = {};
  for (const [key, child] of Object.entries(value)) {
    if (key === 'position') continue;
    out[key] = stripPositions(child);
  }
  return out as T;
}

/** Adjacent text nodes merged, so a placeholder is never split across two. */
function mergeText(nodes: MarkdownInlineNode[]): MarkdownInlineNode[] {
  const out: MarkdownInlineNode[] = [];
  for (const node of nodes) {
    const previous = out[out.length - 1];
    if (node.type === 'text' && previous?.type === 'text') {
      out[out.length - 1] = { type: 'text', value: previous.value + node.value };
    } else if ('children' in node && Array.isArray(node.children)) {
      out.push({
        ...node,
        children: mergeText(node.children as MarkdownInlineNode[]),
      } as typeof node);
    } else {
      out.push(node);
    }
  }
  return out;
}

function singleParagraph(source: string): MarkdownInlineNode[] | null {
  // Default options keep the cached processor; one line can never be frontmatter.
  const doc = parseMarkdown(source);
  if (doc.children.length !== 1 || doc.children[0].type !== 'paragraph') return null;
  return mergeText(stripPositions(doc.children[0].children));
}

/**
 * Parse one zone's source as inline Markdown. A zone that would open a
 * block (`- x -`, `# x`, `1. x`, `> x`, `---`, `<div>`) is read as the text
 * it is: the leading marker is escaped and the zone parsed again.
 */
function parseZone(source: string): MarkdownInlineNode[] {
  if (!source) return [];
  const direct = singleParagraph(source);
  if (direct) return direct;
  const escaped = ORDERED_MARKER_RE.test(source)
    ? source.replace(ORDERED_MARKER_RE, '$1\\$2$3')
    : /^[!-/:-@[-`{-~]/.test(source)
      ? `\\${source}`
      : source;
  return singleParagraph(escaped) ?? [{ type: 'text', value: source }];
}

/** Parse authored header/footer source into rows of aligned zones. */
export function parseHeaderFooter(source: string): HeaderFooterContent {
  const rows: HeaderFooterRow[] = [];
  for (const line of source.replace(/\r\n?/g, '\n').split('\n')) {
    if (!line.trim()) continue;
    const zones = assignZones(splitHeaderFooterZones(line));
    const row: HeaderFooterRow = {};
    for (const align of HEADER_FOOTER_ALIGNS) {
      const nodes = parseZone(zones[align] ?? '');
      if (nodes.length > 0) row[align] = nodes;
    }
    if (row.left || row.center || row.right) rows.push(row);
  }
  return { rows };
}

/** Whether a parsed header/footer has anything to draw. */
export function hasHeaderFooterContent(content: HeaderFooterContent | null | undefined): boolean {
  return !!content && content.rows.length > 0;
}

// ── Placeholders ─────────────────────────────────────────────────────────

export type HeaderFooterPlaceholderKind = 'page' | 'pages' | 'date';
export type HeaderFooterDateFormat = 'long' | 'short' | 'iso';

export interface HeaderFooterPlaceholder {
  kind: HeaderFooterPlaceholderKind;
  /** For `date` only; `long` when the token names none. */
  format?: HeaderFooterDateFormat;
  /** The token as written, e.g. `{[date:short]}`. */
  token: string;
}

const PLACEHOLDER_RE = /\{\[(page|pages|date)(?::(long|short|iso))?\]\}/gi;

/** The token that names a placeholder, e.g. `{ kind: 'pages' }` → `{[pages]}`. */
export function headerFooterPlaceholderToken(placeholder: {
  kind: HeaderFooterPlaceholderKind;
  format?: HeaderFooterDateFormat;
}): string {
  const suffix =
    placeholder.kind === 'date' && placeholder.format && placeholder.format !== 'long'
      ? `:${placeholder.format}`
      : '';
  return `{[${placeholder.kind}${suffix}]}`;
}

/** Split text into literal runs and placeholders, in order. */
export function splitHeaderFooterPlaceholders(
  text: string,
): Array<string | HeaderFooterPlaceholder> {
  const parts: Array<string | HeaderFooterPlaceholder> = [];
  let last = 0;
  for (const match of text.matchAll(PLACEHOLDER_RE)) {
    const index = match.index ?? 0;
    if (index > last) parts.push(text.slice(last, index));
    const kind = match[1].toLowerCase() as HeaderFooterPlaceholderKind;
    const format = match[2]?.toLowerCase() as HeaderFooterDateFormat | undefined;
    parts.push({
      kind,
      ...(kind === 'date' ? { format: format ?? 'long' } : {}),
      token: match[0],
    });
    last = index + match[0].length;
  }
  if (last < text.length) parts.push(text.slice(last));
  return parts;
}

/** Whether a header/footer uses a placeholder of this kind anywhere. */
export function headerFooterUsesPlaceholder(
  content: HeaderFooterContent | null | undefined,
  kind: HeaderFooterPlaceholderKind,
): boolean {
  if (!content) return false;
  const visit = (nodes: MarkdownInlineNode[]): boolean =>
    nodes.some((node) => {
      if (node.type === 'text') {
        return splitHeaderFooterPlaceholders(node.value).some(
          (part) => typeof part !== 'string' && part.kind === kind,
        );
      }
      return 'children' in node && Array.isArray(node.children)
        ? visit(node.children as MarkdownInlineNode[])
        : false;
    });
  return content.rows.some((row) =>
    HEADER_FOOTER_ALIGNS.some((align) => (row[align] ? visit(row[align]!) : false)),
  );
}

export interface HeaderFooterValues {
  /** The current page or slide, 1-based. */
  page: number;
  /** The total number of pages or slides. */
  pages: number;
  /** "Today", for `{[date]}`. Callers inject it; renderers never read the clock. */
  now: Date;
  /** BCP 47 locale for the date; `en-US` when omitted. */
  locale?: string;
}

const DEFAULT_LOCALE = 'en-US';

function pad2(n: number): string {
  return String(n).padStart(2, '0');
}

/** Format "today" as a `{[date]}` placeholder shows it. */
export function formatHeaderFooterDate(
  now: Date,
  format: HeaderFooterDateFormat = 'long',
  locale: string = DEFAULT_LOCALE,
): string {
  if (format === 'iso') {
    // Local calendar date, not UTC: a footer dated after 5pm in Seattle
    // must not read tomorrow.
    return `${now.getFullYear()}-${pad2(now.getMonth() + 1)}-${pad2(now.getDate())}`;
  }
  const options: Intl.DateTimeFormatOptions =
    format === 'short'
      ? { year: 'numeric', month: 'numeric', day: 'numeric' }
      : { year: 'numeric', month: 'long', day: 'numeric' };
  try {
    return new Intl.DateTimeFormat(locale, options).format(now);
  } catch {
    return new Intl.DateTimeFormat(DEFAULT_LOCALE, options).format(now);
  }
}

/** The text one placeholder stands for. */
export function headerFooterPlaceholderText(
  placeholder: Pick<HeaderFooterPlaceholder, 'kind' | 'format'>,
  values: HeaderFooterValues,
): string {
  if (placeholder.kind === 'page') return String(values.page);
  if (placeholder.kind === 'pages') return String(values.pages);
  return formatHeaderFooterDate(values.now, placeholder.format, values.locale);
}

/** Replace every placeholder in a text with its value. */
export function fillHeaderFooterText(text: string, values: HeaderFooterValues): string {
  return splitHeaderFooterPlaceholders(text)
    .map((part) => (typeof part === 'string' ? part : headerFooterPlaceholderText(part, values)))
    .join('');
}

/** Inline nodes with every placeholder replaced by its value (for surfaces with no native field). */
export function fillHeaderFooterPlaceholders(
  nodes: MarkdownInlineNode[],
  values: HeaderFooterValues,
): MarkdownInlineNode[] {
  return nodes.map((node) => {
    if (node.type === 'text') return { ...node, value: fillHeaderFooterText(node.value, values) };
    if ('children' in node && Array.isArray(node.children)) {
      return {
        ...node,
        children: fillHeaderFooterPlaceholders(node.children as MarkdownInlineNode[], values),
      } as typeof node;
    }
    return node;
  });
}

/** A whole header/footer with its placeholders filled. */
export function fillHeaderFooterContent(
  content: HeaderFooterContent,
  values: HeaderFooterValues,
): HeaderFooterContent {
  return {
    rows: content.rows.map((row) => {
      const filled: HeaderFooterRow = {};
      for (const align of HEADER_FOOTER_ALIGNS) {
        if (row[align]) filled[align] = fillHeaderFooterPlaceholders(row[align]!, values);
      }
      return filled;
    }),
  };
}

// ── Writing source (importers) ───────────────────────────────────────────

/**
 * A bare web address, or (captured) a character to escape: `&` and `:` only
 * where they begin an entity (`&copy;`) or a directive (`:Draft`). Markdown
 * links an address whole and reads a backslash in it as part of it.
 */
const URL_OR_SIGNIFICANT_RE =
  /(?<![\p{L}\p{N}])(?:https?:\/\/|www\.)[\w\-.~:/?#@!$&'()*+,;=%]+|([\\`*_[\]<>|~$]|&(?=#?\w+;)|:(?=[\p{L}_]))/giu;

/**
 * Escape plain text for a zone: Markdown-significant characters and a pipe
 * that would otherwise split the row. Placeholder tokens and web addresses are
 * left as written.
 */
export function escapeHeaderFooterText(text: string): string {
  return splitHeaderFooterPlaceholders(text)
    .map((part) =>
      typeof part === 'string'
        ? part.replace(URL_OR_SIGNIFICANT_RE, (match, significant?: string) =>
            significant ? `\\${match}` : match,
          )
        : headerFooterPlaceholderToken(part),
    )
    .join('');
}

/**
 * Write zone sources (already Markdown) as one row. The inverse of
 * {@link parseHeaderFooter}'s zone assignment.
 */
export function formatHeaderFooterRow(row: Partial<Record<HeaderFooterAlign, string>>): string {
  const left = row.left?.trim() ?? '';
  const center = row.center?.trim() ?? '';
  const right = row.right?.trim() ?? '';
  if (!left && !right) return center;
  if (!center) return right ? `${left} | ${right}`.trim() : `${left} |`;
  return `${left} | ${center} | ${right}`.trim();
}

/** Write rows of zone sources as a header/footer value (one line per row). */
export function formatHeaderFooterSource(
  rows: Array<Partial<Record<HeaderFooterAlign, string>>>,
): string {
  return rows
    .map(formatHeaderFooterRow)
    .filter((line) => line.length > 0)
    .join('\n');
}

// ── Documents ────────────────────────────────────────────────────────────

/** A document's parsed header and footer; absent when unset. */
export interface DocHeaderFooter {
  header?: HeaderFooterContent;
  footer?: HeaderFooterContent;
}

/** Container directive names an earlier DOCX import wrote header/footer stories as. */
const LEGACY_DIRECTIVE_NAMES: Record<HeaderFooterKind, string> = {
  header: 'docx-header',
  footer: 'docx-footer',
};

function isLegacyDirective(
  node: MarkdownBlockNode,
  kind?: HeaderFooterKind,
): node is MarkdownContainerDirective {
  if (node.type !== 'containerDirective') return false;
  return kind
    ? node.name === LEGACY_DIRECTIVE_NAMES[kind]
    : node.name === LEGACY_DIRECTIVE_NAMES.header || node.name === LEGACY_DIRECTIVE_NAMES.footer;
}

/** The `:::docx-header` / `:::docx-footer` directives an earlier DOCX import wrote. */
export function legacyHeaderFooterDirectives(
  children: MarkdownBlockNode[],
  kind: HeaderFooterKind,
): MarkdownContainerDirective[] {
  return children.filter((node): node is MarkdownContainerDirective =>
    isLegacyDirective(node, kind),
  );
}

/** Top-level children without the legacy header/footer directives. */
export function withoutHeaderFooterDirectives(children: MarkdownBlockNode[]): MarkdownBlockNode[] {
  return children.some((node) => isLegacyDirective(node))
    ? children.filter((node) => !isLegacyDirective(node))
    : children;
}

function legacyContent(children: MarkdownBlockNode[], kind: HeaderFooterKind) {
  const directives = legacyHeaderFooterDirectives(children, kind);
  // Word's default story; first-page and even-page variants are not carried.
  const chosen =
    directives.find((d) => (d.attributes?.type ?? 'default') === 'default') ?? directives[0];
  if (!chosen) return undefined;
  const rows: HeaderFooterRow[] = chosen.children
    .filter((node): node is MarkdownParagraph => node.type === 'paragraph')
    .filter((paragraph) => paragraph.children.length > 0)
    .map((paragraph) => ({ center: paragraph.children }));
  return rows.length > 0 ? { rows } : undefined;
}

/**
 * A document's header and footer: the frontmatter keys, else (per kind) the
 * legacy `:::docx-*` directives an earlier DOCX import put in the body.
 */
export function resolveDocHeaderFooter(
  doc: Pick<MarkdownDocument, 'children' | 'frontmatter'>,
): DocHeaderFooter {
  const source = readHeaderFooterSource(doc.frontmatter);
  const resolved: DocHeaderFooter = {};
  for (const kind of ['header', 'footer'] as const) {
    const parsed = source[kind] ? parseHeaderFooter(source[kind]!) : undefined;
    const content = hasHeaderFooterContent(parsed) ? parsed : legacyContent(doc.children, kind);
    if (content) resolved[kind] = content;
  }
  return resolved;
}

/** Parse a header/footer straight from frontmatter (no legacy fallback). */
export function readDocHeaderFooter(
  frontmatter: Record<string, unknown> | undefined,
): DocHeaderFooter {
  const source = readHeaderFooterSource(frontmatter);
  const resolved: DocHeaderFooter = {};
  for (const kind of ['header', 'footer'] as const) {
    const parsed = source[kind] ? parseHeaderFooter(source[kind]!) : undefined;
    if (parsed && hasHeaderFooterContent(parsed)) resolved[kind] = parsed;
  }
  return resolved;
}
