/**
 * JSON → Markdown Serializer
 *
 * Converts a MarkdownDocument JSON structure back to a markdown string
 * using the unified/remark ecosystem with GFM, math, and directive extensions.
 */

import { unified, type Processor } from 'unified';
import { remarkTextDirectiveRules } from './textDirectives.js';
import { remarkWikiLinks } from './remarkWikiLinks.js';
import remarkStringify from 'remark-stringify';
import remarkGfm from 'remark-gfm';
import { remarkMath } from './remarkMath.js';
import remarkDirective from 'remark-directive';
import type { MarkdownDocument, StringifyOptions } from './types.js';
import { matchTrailingPandocAttr } from './attrTokens.js';
import { toMdast } from './convert.js';
import { formatFrontmatterYaml, protectOpeningRule } from './utils.js';
import { assertMarkdownDocumentWithinLimits } from './limits.js';

// Cache the default processor (all extensions, default formatting) to avoid rebuilding on every call.
let defaultProcessor: any;

// ============================================
// Long text, in pieces
// ============================================

/**
 * mdast-util-to-markdown's `safe()` checks each character it escapes against
 * every one before it (`positions.includes`), so a text node of n
 * markdown-significant characters costs O(n²): 100,000 `[` took 1.4 s, and a
 * document at the 16 MiB source limit would take hours. Text from mail and web
 * pages is untrusted, so long text is handed to the writer in pieces.
 *
 * The writer escapes adjacent text nodes with one character of context on each
 * side, the same context it uses inside one node. A piece cut between two
 * ASCII letters outside a `:word`, which no escape rule matches or looks back
 * past, therefore writes byte-identical Markdown. A run with no such boundary
 * is cut at the hard limit, where at worst a character gets an escape it did
 * not need.
 */
const TEXT_PIECE_MIN_CHARS = 512;
const TEXT_PIECE_MAX_CHARS = 1024;

interface MdastLike {
  type: string;
  value?: unknown;
  url?: unknown;
  children?: MdastLike[];
}

const isAsciiLetter = (code: number): boolean =>
  (code >= 65 && code <= 90) || (code >= 97 && code <= 122);

function textPieces(value: string): string[] {
  const pieces: string[] = [];
  let start = 0;
  while (value.length - start > TEXT_PIECE_MAX_CHARS) {
    const limit = start + TEXT_PIECE_MAX_CHARS;
    let cut = limit;
    let inColonWord = false;
    for (let i = start + 1; i < limit; i++) {
      const previous = value.charAt(i - 1);
      if (!/[\w-]/.test(previous)) inColonWord = previous === ':';
      if (
        i - start >= TEXT_PIECE_MIN_CHARS &&
        !inColonWord &&
        isAsciiLetter(value.charCodeAt(i - 1)) &&
        isAsciiLetter(value.charCodeAt(i))
      ) {
        cut = i;
        break;
      }
    }
    pieces.push(value.slice(start, cut));
    start = cut;
  }
  pieces.push(value.slice(start));
  return pieces;
}

// ============================================
// Bounded escape context
// ============================================

/** mdast phrasing node types, as mdast-util-phrasing lists them (`html` is not one). */
const PHRASING_TYPES = new Set([
  'break',
  'delete',
  'emphasis',
  'footnote',
  'footnoteReference',
  'image',
  'imageReference',
  'inlineCode',
  'inlineMath',
  'link',
  'linkReference',
  'mdxJsxTextElement',
  'mdxTextExpression',
  'strong',
  'text',
  'textDirective',
]);

/** Text before a fragment that an escape rule can need: a line start, its indent, a list number. */
const ESCAPE_CONTEXT_CHARS = 64;

interface SafeConfig {
  before?: string;
  [key: string]: unknown;
}

interface WriterState {
  safe: (this: WriterState, value: string | null | undefined, config: SafeConfig) => string;
  containerFlow: (parent: unknown, info: unknown) => string;
  containerPhrasing: (parent: unknown, info: unknown) => string;
}

/**
 * The link writer escapes a URL with the whole label written so far as its
 * left context (`before`), and every escape rule in scope scans that context
 * again; GFM's footnote rule matches each `[` in it, checked against every
 * other, so a 200,000-character label took 3 s. Only the last few characters
 * of the context can decide an escape, so the writer gets the last 64. The
 * root handler is the upstream one (a phrasing root is written as phrasing),
 * with `safe` bounded for the length of the write.
 */
function remarkBoundedEscapeContext(this: Processor): undefined {
  const data = this.data() as { toMarkdownExtensions?: unknown[] };
  (data.toMarkdownExtensions ??= []).push({
    handlers: {
      root(
        node: { children: Array<{ type: string }> },
        _parent: unknown,
        state: WriterState,
        info: unknown,
      ): string {
        const safe = state.safe;
        state.safe = function boundedSafe(value, config) {
          const before = config?.before;
          return safe.call(
            this,
            value,
            before && before.length > ESCAPE_CONTEXT_CHARS
              ? { ...config, before: before.slice(-ESCAPE_CONTEXT_CHARS) }
              : config,
          );
        };
        try {
          const container = node.children.some((child) => PHRASING_TYPES.has(child.type))
            ? state.containerPhrasing
            : state.containerFlow;
          return container.call(state, node, info);
        } finally {
          state.safe = safe;
        }
      },
    },
  });
  return undefined;
}

/**
 * Cut every long text node into pieces, in place. A link whose only text is
 * its URL is left whole, because the writer recognizes it as `<url>` only so.
 */
function splitLongTextNodes(node: MdastLike): void {
  if (!node.children) return;
  const only = node.children.length === 1 ? node.children[0] : undefined;
  if (node.type === 'link' && only?.type === 'text' && only.value === node.url) return;
  const children: MdastLike[] = [];
  for (const child of node.children) {
    if (
      child.type === 'text' &&
      typeof child.value === 'string' &&
      child.value.length > TEXT_PIECE_MAX_CHARS
    ) {
      for (const value of textPieces(child.value)) children.push({ type: 'text', value });
    } else {
      splitLongTextNodes(child);
      children.push(child);
    }
  }
  node.children = children;
}

// ============================================
// Annotation-span unescaping
// ============================================

// Keep quoted runs disjoint from the unquoted alternative. Otherwise an
// unfinished OCR/template span can exponentially partition subsequent quotes.
// Quoted runs as they appear in remark-stringify output. Backslashes inside
// the span are doubled by remark (a literal `\` before punctuation becomes
// `\\`), so `\\.` covers both authored escapes and remark's own.
const DQ_RUN = `"(?:[^"\\\\]|\\\\.)*"`;
const SQ_RUN = `'(?:[^'\\\\]|\\\\.)*'`;

/**
 * A `{[…]}` template-annotation (or inline-icon) span as it appears in
 * remark output: `{\[inner]}`, where `inner` may contain backslash escapes
 * and quoted runs (which may themselves contain `]`).
 */
const ESCAPED_TEMPLATE_SPAN_RE = new RegExp(
  `\\{\\\\\\[((?:${DQ_RUN}|${SQ_RUN}|\\\\.|[^\\]\\\\"'])*)\\]\\}`,
  'g',
);

/**
 * A heading line (annotations are only emitted trailing on headings), at the
 * top level or inside blockquotes and list items.
 */
const HEADING_LINE_RE = /^(?:[ \t>]|[-*+] |\d+[.)] )*#{1,6} .*$/gm;

/**
 * The trailing Pandoc `{…}` span on a heading line, possibly followed by an
 * already-unescaped `{[…]}` template span (canonical emit order).
 */
const TRAILING_ESCAPED_PANDOC_SPAN_RE = new RegExp(
  `\\{(?!\\\\?\\[)((?:${DQ_RUN}|${SQ_RUN}|\\\\.|[^}\\\\"'])*)\\}(?=\\s*(?:\\{\\[.*)?$)`,
);

/**
 * Backslash+punctuation pairs that are safe to unescape inside an
 * annotation span: the bare character re-parses as literal text in
 * trailing-heading position, so removing the backslash is purely
 * cosmetic and round-trips.
 *
 * Deliberately EXCLUDED (left escaped in the emitted markdown): emphasis
 * and other inline-construct openers (`*`, `_`, `` ` ``, `~`, `<`, `>`,
 * `&`, `!`, `|`, `^`). Unescaping those could make remark-parse split the
 * heading's text run into inline nodes on reparse, which would hide the
 * annotation from the extractor. remark-parse resolves the surviving
 * `\X` escapes back to bare characters, so values still round-trip —
 * the escapes are a cosmetic cost only.
 *
 * Also left escaped is a bracket that would complete something else in the
 * bare text: the `(` of a link, a `[[wiki link]]`, and a `:name` directive's
 * label or attributes. These alternatives come first and capture nothing.
 *
 * Pairs are consumed left to right, so an authored `\"` that remark
 * doubled to `\\"` correctly comes back as `\"`.
 */
const UNESCAPE_PUNCT_RE =
  /\\?\]\\\(|\\\[\\\[(?=[^[\]\n]*(?:\\?\]){2})|:[A-Za-z][\w-]*\\\[|\\:(?=[A-Za-z][\w-]*\{)|\\([\\[\]:#.,+=/?;@%$(){}'"-])/g;

function unescapeMarkdownPunct(text: string): string {
  return text.replace(UNESCAPE_PUNCT_RE, (pair, bare: string | undefined) => bare ?? pair);
}

/**
 * A web address in an attribute block. GFM reads one as a link up to the next
 * space and takes a backslash in it literally, so it can hold no escapes.
 */
const BARE_URL_RE = /(?:https?:\/\/|www\.)[^\s<]*/gi;

function unescapeAll(text: string): string {
  return text.replace(/\\([!-/:-@[-`{-~])/g, '$1');
}

/**
 * remark-stringify backslash-escapes markdown-significant characters in text
 * nodes (`[` to prevent link syntax, `*`/`_` for emphasis, a literal `\`
 * before punctuation, …). Our annotations are injected as plain text, so their
 * interiors come back escaped. Undo that where the bare character reads back
 * as the same text.
 */
function unescapeAnnotations(text: string): string {
  const out = text.replace(
    ESCAPED_TEMPLATE_SPAN_RE,
    (_m, inner: string) => `{[${unescapeMarkdownPunct(inner)}]}`,
  );

  // Same treatment for the trailing Pandoc `{…}` attribute block on heading
  // lines (canonical emit order is Pandoc block then template annotation,
  // so the span sits at end-of-line or just before a `{[…]}` span). Braces
  // that are not an attribute block are heading text and keep their escapes.
  return out.replace(HEADING_LINE_RE, (line) =>
    line.replace(TRAILING_ESCAPED_PANDOC_SPAN_RE, (span, inner: string) => {
      const block = `{${unescapeMarkdownPunct(inner).replace(BARE_URL_RE, unescapeAll)}}`;
      return matchTrailingPandocAttr(block) ? block : span;
    }),
  );
}

// Upstream unsafe rules can treat a neighboring escaped character as enough
// protection for a dollar. Math still recognizes dollars beside an escaped
// underscore.
// Also protect backslashes before spaces that attention handling may encode.
function literalTextUnsafe(options?: StringifyOptions) {
  return [
    // GFM's writer only guards lowercase protocol endings, while its parser
    // recognizes uppercase ones. Escape the colon before the domain dot can
    // become a literal backslash inside an automatically recognized URL.
    ...(options?.gfm === false
      ? []
      : [
          {
            character: ':',
            before: '[PS]',
            after: '\\/',
            inConstruct: 'phrasing' as const,
            notInConstruct: [
              'autolink' as const,
              'link' as const,
              'image' as const,
              'label' as const,
            ],
          },
        ]),
    { character: '\\', after: '[ \t]', inConstruct: 'phrasing' as const },
    ...(options?.math === false ? [] : [{ character: '$', inConstruct: 'phrasing' as const }]),
  ];
}

// ============================================
// Verbatim text
// ============================================

/**
 * Nodes the writer copies out as they are: a backslash in one is the author's
 * own text, not an escape the writer added. The unescape passes work on the
 * finished Markdown, where a formula, a `<style>` block or a code block that
 * opens a list item no longer looks different from prose, so the characters
 * those passes read are swapped for stand-ins before writing and put back
 * afterwards.
 */
const VERBATIM_TYPES = new Set(['code', 'html', 'inlineCode', 'inlineMath', 'math', 'wikiLink']);

/** `[` is left out: the writer itself checks for one at a line start. */
const PASS_CHARS = ['\\', '{', '}', ']', '"', "'"];
const PASS_CHARS_RE = /[\\{}\]"']/g;
const PRIVATE_USE_RE = /[\ue000-\uf8ff]/g;

function verbatimNodes(node: MdastLike, found: MdastLike[] = []): MdastLike[] {
  if (VERBATIM_TYPES.has(node.type)) {
    if (typeof node.value === 'string' && node.value.search(PASS_CHARS_RE) >= 0) found.push(node);
  }
  for (const child of node.children ?? []) verbatimNodes(child, found);
  return found;
}

/** Add every private-use character in any text of the tree to `found`. */
function collectPrivateUse(value: unknown, found: Set<string>): void {
  if (typeof value === 'string') {
    for (const ch of value.match(PRIVATE_USE_RE) ?? []) found.add(ch);
  } else if (typeof value === 'object' && value !== null) {
    for (const [key, inner] of Object.entries(value)) {
      if (key !== 'position') collectPrivateUse(inner, found);
    }
  }
}

/**
 * Swap {@link PASS_CHARS} in verbatim nodes for private-use characters the
 * document does not contain, in place. Returns the function that puts them
 * back, or null when the document leaves too few characters to choose from.
 */
function maskVerbatimText(root: MdastLike): ((text: string) => string) | null {
  const nodes = verbatimNodes(root);
  if (nodes.length === 0) return (text) => text;

  const used = new Set<string>();
  collectPrivateUse(root, used);
  const standIns: string[] = [];
  for (let code = 0xe000; code <= 0xf8ff && standIns.length < PASS_CHARS.length; code++) {
    const ch = String.fromCharCode(code);
    if (!used.has(ch)) standIns.push(ch);
  }
  if (standIns.length < PASS_CHARS.length) return null;

  for (const node of nodes) {
    node.value = String(node.value).replace(
      PASS_CHARS_RE,
      (ch) => standIns[PASS_CHARS.indexOf(ch)] ?? ch,
    );
  }
  return (text) =>
    text.replace(PRIVATE_USE_RE, (ch) => {
      const index = standIns.indexOf(ch);
      return index < 0 ? ch : PASS_CHARS[index];
    });
}

/**
 * Serialize a MarkdownDocument back to a markdown string.
 *
 * All extensions (GFM, math, directives) are enabled by default.
 * Use the `options` parameter to control formatting and disable extensions.
 *
 * @example
 * ```ts
 * const doc: MarkdownDocument = {
 *   type: 'document',
 *   children: [
 *     { type: 'heading', depth: 1, children: [{ type: 'text', value: 'Hello' }] },
 *     { type: 'paragraph', children: [{ type: 'text', value: 'World' }] },
 *   ],
 * };
 * const md = stringifyMarkdown(doc);
 * // '# Hello\n\nWorld\n'
 * ```
 */
export function stringifyMarkdown(doc: MarkdownDocument, options?: StringifyOptions): string {
  options?.signal?.throwIfAborted();
  assertMarkdownDocumentWithinLimits(doc, options?.limits, options?.signal);
  const mdastTree = toMdast(doc);
  splitLongTextNodes(mdastTree as MdastLike);

  // Use cached default processor when all extensions and default formatting are used.
  const useDefaults =
    !options ||
    (options.gfm !== false &&
      options.math !== false &&
      options.directive !== false &&
      !options.bullet &&
      !options.bulletOrdered &&
      !options.emphasis &&
      !options.strong &&
      !options.rule &&
      !options.fence &&
      options.setext == null);

  let processor: any;

  if (useDefaults) {
    if (!defaultProcessor) {
      defaultProcessor = unified()
        .use(remarkWikiLinks)
        .use(remarkGfm)
        .use(remarkMath)
        .use(remarkDirective)
        .use(remarkTextDirectiveRules)
        .use(remarkBoundedEscapeContext)
        .use(remarkStringify, {
          bullet: '-',
          bulletOrdered: '.',
          emphasis: '*',
          strong: '*',
          rule: '-',
          fence: '`',
          setext: false,
          unsafe: literalTextUnsafe(),
        });
    }
    processor = defaultProcessor;
  } else {
    // Build a custom processor with requested options.
    // unified's .use() chaining changes the generic signature each time,
    // making strict typing impractical — use a widened Processor type.
    processor = unified().use(remarkWikiLinks);

    if (options?.gfm !== false) {
      processor = processor.use(remarkGfm);
    }
    if (options?.math !== false) {
      processor = processor.use(remarkMath);
    }
    if (options?.directive !== false) {
      processor = processor.use(remarkDirective).use(remarkTextDirectiveRules);
    }

    processor = processor.use(remarkBoundedEscapeContext).use(remarkStringify, {
      bullet: options?.bullet ?? '-',
      bulletOrdered: options?.bulletOrdered ?? '.',
      emphasis: options?.emphasis ?? '*',
      strong: options?.strong ?? '*',
      rule: options?.rule ?? '-',
      fence: options?.fence ?? '`',
      setext: options?.setext ?? false,
      unsafe: literalTextUnsafe(options),
    });
  }

  // With no stand-ins to spare, the passes cannot tell code from prose, and the
  // writer's own escapes stay: they read back as the same document.
  const restoreVerbatim = maskVerbatimText(mdastTree as MdastLike);
  const written = processor.stringify(mdastTree) as string;
  const cleaned = restoreVerbatim ? restoreVerbatim(unescapeAnnotations(written)) : written;

  // Prepend YAML frontmatter if present. Objects and arrays are emitted as
  // real block YAML (not JSON.stringify'd), so structured frontmatter reads
  // back as the same structure with the same types.
  if (doc.frontmatter && Object.keys(doc.frontmatter).length > 0) {
    const yaml = formatFrontmatterYaml(doc.frontmatter);
    if (yaml) return `---\n${yaml}\n---\n\n${cleaned}`;
  }

  return protectOpeningRule(cleaned);
}
