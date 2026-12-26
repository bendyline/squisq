/**
 * Inline Markdown for the Tiptap bridge: one line of text to the HTML the
 * editor parses (`inlineToHtml`) and back (`htmlToInline`). Code spans, wiki
 * links, images, mentions, icons, links, escapes and emphasis; everything that
 * opens or closes a block is in `../tiptapBridge.ts`.
 */

import { parseWikiLink } from '@bendyline/squisq/markdown';
import { formatLinkDestination } from '../markdownDestination';
import { escapeHtml, unescapeHtml } from '../htmlEntities';
import { resolveInlineIcon } from '../iconTokens';
import {
  escapeLinkTitleAttr,
  isEscapedMarkdownCharacter,
  readImage,
  readInlineTarget,
  replaceMarkdownImages,
  replaceMarkdownLinks,
  replaceReferenceLinks,
  restoreAutolinkSource,
  splitLinkDestination,
  stageAutolinks,
  type MarkdownImage,
} from '../markdownLinks';

/** Marks a backslash-escaped character; see `MarkdownEscape.ts`. */
export const MARKDOWN_ESCAPE_ATTR = 'data-md-escape';

// Hoisted regex patterns for inline markdown ↔ HTML conversion
//
// Emphasis carries CommonMark-ish flanking guards. Two rules matter:
//
//  1. A delimiter run may not open when followed by whitespace, nor close
//     when preceded by whitespace. Without this, prose arithmetic such as
//     `2 * 3 * 4` silently became `2 <em> 3 </em> 4`.
//  2. `_` additionally may not open when preceded by, nor close when
//     followed by, an alphanumeric — CommonMark forbids intraword `_`
//     emphasis. Without this, `snake_case_name` and `my_file_v2.txt`
//     became `snake<em>case</em>name` in the editor and were rewritten to
//     `snake*case*name` on the way out: permanent byte corruption of any
//     document mentioning an identifier or a filename. `*` IS allowed
//     intraword in CommonMark, so the star rules stay boundary-free.
//
// The `[\s*]` / `[\s_]` guards also stop a single-delimiter rule from
// pairing ACROSS a double-delimiter run (`** bold **` must stay literal
// rather than becoming `<em>* bold *</em>`).
//
// Backslash-escaped delimiters never reach these patterns: `inlineToHtml`
// swaps them for opaque sentinels first (see ESCAPABLE_MD_CHARS).
const RE_BOLD_STAR = /\*\*(?![\s*])(.+?)(?<![\s*])\*\*/g;
const RE_BOLD_UNDER = /(?<![\p{L}\p{N}_])__(?![\s_])(.+?)(?<![\s_])__(?![\p{L}\p{N}_])/gu;
const RE_ITALIC_STAR = /\*(?![\s*])(.+?)(?<![\s*])\*/g;
const RE_ITALIC_UNDER = /(?<![\p{L}\p{N}_])_(?![\s_])(.+?)(?<![\s_])_(?![\p{L}\p{N}_])/gu;
const RE_STRIKETHROUGH = /~~(.+?)~~/g;

// Compatibility for Markdown emitted by older versions of htmlToInline,
// which left a selected trailing space inside the mark delimiters. Keep this
// narrower than the CommonMark-ish rules above: the opener must be valid and
// the invalid closer must be followed by real text or the end of the line.
// This recovers `**Implication: **Next` as `**Implication:** Next` without
// interpreting intentionally literal whitespace-flanked forms such as
// `** bold **` or `2 * 3 * 4` as emphasis.
//
// The captured content may not itself contain a delimiter run. Without that
// restriction the lazy `.+?` happily skips PAST a well-formed pair to reach
// the next opener that happens to sit after a space, so ordinary prose with
// two emphasized phrases -- `is **bold** and this is **also bold** today` --
// matched from the first `**` to the third and fused them into one mark,
// leaving the interior delimiters as visible text.
const RE_LEGACY_BOLD_STAR = /\*\*(?![\s*])((?:(?!\*\*).)+?)(?<![\s*])([ \t]+)\*\*(?=$|[^\s*])/g;
const RE_LEGACY_ITALIC_STAR = /(?<!\*)\*(?![\s*])([^*]+?)(?<![\s*])([ \t]+)\*(?=$|[^\s*])/g;

const RE_BOLD_DELIMITER = /\*\*/g;
const RE_ITALIC_DELIMITER = /\*/g;

/**
 * Delimiter runs before `end` that can open or close emphasis. A run with
 * whitespace (or the line's edge) on both sides can do neither — it is the
 * literal `*` of `2 * 3` — so it must not tip the pairing count.
 */
function countEmphasisDelimiters(text: string, end: number, delimiter: RegExp): number {
  let count = 0;
  delimiter.lastIndex = 0;
  for (let match = delimiter.exec(text); match && match.index < end; match = delimiter.exec(text)) {
    const before = text[match.index - 1];
    const after = text[match.index + match[0].length];
    if ((before === undefined || /\s/.test(before)) && (after === undefined || /\s/.test(after))) {
      continue;
    }
    count++;
  }
  return count;
}

/**
 * Apply a legacy-recovery pattern only where its delimiter really OPENS.
 *
 * The legacy shape — an opener, text ending in a space, then a delimiter
 * before a word — also describes the gap BETWEEN two ordinary spans when
 * punctuation follows the first: in `**content**; the tag chooses the
 * **template**`, the span `**; the tag chooses the **` matches. Recovering
 * it nested the marks, Tiptap fused them, and simply opening the document
 * in Write rewrote it as `**content; the tag chooses the** template`. An
 * odd number of delimiters before a match means its first delimiter closes
 * an earlier span, so the scan steps past that delimiter and carries on.
 */
function recoverLegacyEmphasis(
  text: string,
  pattern: RegExp,
  delimiter: RegExp,
  delimiterLength: number,
  tag: 'strong' | 'em',
): string {
  let output = '';
  let copied = 0;
  pattern.lastIndex = 0;
  for (let match = pattern.exec(text); match; match = pattern.exec(text)) {
    if (countEmphasisDelimiters(text, match.index, delimiter) % 2 === 1) {
      pattern.lastIndex = match.index + delimiterLength;
      continue;
    }
    output += `${text.slice(copied, match.index)}<${tag}>${match[1]}</${tag}>${match[2]}`;
    copied = match.index + match[0].length;
  }
  return output + text.slice(copied);
}

// The delimiters whose backslash escapes this pass understands. `\\` is
// included so an even backslash run collapses correctly instead of
// leaking a literal backslash in front of live emphasis.
const ESCAPABLE_MD_CHARS: readonly string[] = ['*', '_', '~', '\\'];
const RE_MD_ESCAPE = /\\([*_~\\])/g;

/** Every backslash pair in order, so `\\$` reads as `\\` then a bare `$`. */
const RE_BACKSLASH_PAIR = /\\([\s\S])/g;
/**
 * ASCII punctuation a backslash escapes in CommonMark, less the four above:
 * these become a `MarkdownEscape` mark rather than being dropped, because
 * nothing downstream can tell when their backslash was load-bearing.
 */
const RE_MARK_ESCAPABLE = /[!"#$%&'()+,\-./:;<=>?@[\]^`{|}]/;
/** Any ASCII punctuation: a literal backslash in front of one must be doubled. */
const RE_ASCII_PUNCTUATION = /[!-/:-@[-`{-~]/;
const RE_ESCAPE_SPAN = new RegExp(
  `<span\\b[^>]*\\b${MARKDOWN_ESCAPE_ATTR}\\b[^>]*>([\\s\\S]*?)<\\/span>`,
  'gi',
);

/** What precedes an escaped character: an odd run of backslashes. */
const ESCAPED = String.raw`(?<!\\)(?:\\\\)*\\`;
/**
 * A run of backticks, the code, and the next run of the same length. An
 * escaped backtick is not part of a run, and a run is never split.
 */
const RE_INLINE_CODE = new RegExp(
  `(?<!${ESCAPED})(?<!(?<!${ESCAPED})\`)(\`+)(?!\`)(.+?)(?<!\`)\\1(?!\`)`,
  'g',
);
export const BACKTICK = '`';
// The raw tag `serializeImage` writes for a sized image. Any other raw `<img>`
// in a line of text stays text: an image node would drop its extra attributes.
const SIZED_IMAGE = '<img alt="[^"]*" src="[^"]*"(?: (?:width|height)="\\d+"| title="[^"]*")*>';
const RE_SIZED_IMAGE = new RegExp(SIZED_IMAGE, 'g');
const RE_SIZED_IMAGE_HERE = new RegExp(SIZED_IMAGE, 'y');

/** On an image that shares its line with the one before it: the space between them. */
const ROW_ATTR = 'data-squisq-image-row';
/** An image element, and the ones that follow it on the same line. A regex source. */
export const IMAGE_ROW =
  '(?:<a\\b[^>]*><img\\b[^>]*></a>|<img\\b[^>]*>)' +
  `(?:(?:<a\\b[^>]*>)?<img\\b[^>]*\\b${ROW_ATTR}="[^>]*>(?:</a>)?)*`;
const RE_ROW_GAP = new RegExp(`(?:<a\\b[^>]*>)?<img\\b[^>]*\\b${ROW_ATTR}="([^"]*)"`, 'g');

// Mentions: `@[Display](scheme:id)` — scheme-part must start with a letter
// so plain `$100` or price-style parentheticals don't accidentally match.
// remark-stringify may round-trip the colon as `\:` — tolerate either.
// An `@` before a web, email or phone link is only a character, as in core.
const RE_MENTION =
  /@\[([^\]]+?)\]\((?!(?:https?|mailto|tel)\\?:)([a-z][a-z0-9+.-]*)\\?:([^)\s]+)\)/gi;
const RE_MENTION_TAG = /<span\b[^>]*?\bdata-mention\b[^>]*?>(?:<[^>]+>)*([^<]*)<\/span>/gi;

// Inline FontAwesome icon. Markdown form: `{[github]}` (bare) or
// `{[fa-solid:user]}` (qualified). HTML form (produced by the
// `InlineIcon` Tiptap node and consumed back by `htmlToInline`):
// `<i data-icon="github" data-family="brands" data-name="github"
//     class="fa-brands fa-github" contenteditable="false"></i>`.
const RE_ICON_MD = /\{\[([a-zA-Z0-9_:-]+)\]\}/g;
const RE_ICON_TAG = /<i\b[^>]*?\bdata-icon="([^"]*)"[^>]*?><\/i>/gi;
const RE_MARK_TAG = /<(strong|b|em|i|s|del|sup|sub)>(.*?)<\/\1>/gs;
const RE_CODE_TAG = /<code\b[^>]*>(.*?)<\/code>/g;
/** A bare `<sup>…</sup>` / `<sub>…</sub>` pair with no nested sup/sub inside. */
const RE_VERT_ALIGN_TAG = /<(sup|sub)>((?:(?!<\/?(?:sup|sub)>)[\s\S])*)<\/\1>/gi;
// Attribute-order agnostic: Tiptap's Link extension renders
// `<a target rel href>` while `markdownToTiptap` emits `<a href title>`.
// The attrs are parsed out of the capture rather than positionally so a
// `title` on either side of `href` is still found.
const RE_A_TAG = /<a\b([^>]*)>(.*?)<\/a>/g;
// Matches any `<img>` tag whatever its attribute order: TipTap's stock Image
// extension writes `src` first, `markdownToTiptap` writes `alt` first. An
// unmatched `<img>` would be deleted by `RE_STRIP_TAGS` below.
const RE_IMG_TAG = /<img\b([^>]*)>/g;
const RE_STRIP_TAGS = /<[^>]+>/g;

/**
 * Whether `text` ends with an unterminated inline code span. Uses
 * `RE_INLINE_CODE`, so this pass and `inlineToHtml` always agree about what is
 * a span.
 */
export function leavesCodeSpanOpen(text: string): boolean {
  return text
    .replace(RE_INLINE_CODE, '')
    .replace(/\\[\s\S]/g, '')
    .includes(BACKTICK);
}

/** The code between two backtick runs: one space of padding on each side is not part of it. */
function readCodeSpan(content: string): string {
  return /^ .*[^ ].* $/.test(content) ? content.slice(1, -1) : content;
}

/** The editor's parser takes out spaces that HTML does not show, except under this style. */
const KEEP_SPACES = ' style="white-space: pre"';

function codeToHtml(code: string): string {
  const style = /^ | $| {2}/.test(code) ? KEEP_SPACES : '';
  return `<code${style}>${escapeHtml(code)}</code>`;
}

/** A code span whose backtick runs are a length the code itself does not hold. */
function writeCodeSpan(code: string): string {
  const inside = new Set(code.match(/`+/g)?.map((run) => run.length));
  let length = 1;
  while (inside.has(length)) length++;
  const fence = BACKTICK.repeat(length);
  // Padding where a backtick would join the fence, or would-be padding be lost.
  const pad = /^`|`$/.test(code) || readCodeSpan(code) !== code ? ' ' : '';
  return `${fence}${pad}${code}${pad}${fence}`;
}

const attribute = (name: string, value: string | null) =>
  value === null ? '' : ` ${name}="${escapeHtml(value)}"`;

/** An image from the source as the tag the Image extension parses. */
function imageToHtml({ alt, src, title }: MarkdownImage): string {
  return `<img${attribute('alt', alt)}${attribute('src', src)}${attribute('title', title)}>`;
}

/** The image that starts at `at`, Markdown or a sized tag, and the index just past it. */
function readImageTag(text: string, at: number): { html: string; end: number } | null {
  const image = readImage(text, at);
  if (image) return { html: imageToHtml(image.image), end: image.end };
  RE_SIZED_IMAGE_HERE.lastIndex = at;
  const tag = RE_SIZED_IMAGE_HERE.exec(text)?.[0];
  return tag ? { html: tag, end: at + tag.length } : null;
}

/**
 * The image in a link that starts at `at`. The target alone rides on the image;
 * a link with a title stays an `<a>`, which every editor's image or link reads.
 */
function readLinkedImageTag(text: string, at: number): { html: string; end: number } | null {
  const link = text[at] === '[' ? readInlineTarget(text, at) : null;
  const image = link && readImageTag(link.label, 0);
  if (!link || image?.end !== link.label.length) return null;
  const { url, title } = splitLinkDestination(link.destination);
  const html =
    title === null
      ? image.html.replace(/>$/, () => `${attribute('data-squisq-image-href', url)}>`)
      : `<a${attribute('href', url)}${attribute('title', title)}>${image.html}</a>`;
  return { html, end: link.end };
}

/**
 * One tag for each image on a line that holds images, plain or linked, and
 * nothing else; null for any other line. Each image is a block in the editor,
 * so those after the first remember that they share its line.
 */
export function imageLineToHtml(line: string): string[] | null {
  const text = line.trim();
  const tags: string[] = [];
  let at = 0;
  while (at < text.length) {
    const start = at;
    while (/\s/.test(text[at]!)) at++;
    const found = readImageTag(text, at) ?? readLinkedImageTag(text, at);
    if (!found) return null;
    const row = tags.length > 0 ? attribute(ROW_ATTR, at > start ? ' ' : '') : '';
    tags.push(found.html.replace('<img', () => `<img${row}`));
    at = found.end;
  }
  return tags.length > 0 ? tags : null;
}

/** An attribute value for a raw tag. An `&` that starts no entity is written as authors do. */
const rawAttribute = (value: string) => value.replace(/&amp;(?=\s|[\w-]+=|$)/g, '&');

/**
 * Serialize a parsed `<img>` tag back to finished markdown. When the tag
 * carries an explicit `width` and/or `height` we emit a raw HTML `<img>` (the
 * markdown shorthand `![alt](src)` has no syntax for dimensions);
 * otherwise the friendlier shorthand is used. Markdown allows inline
 * HTML, so the HTML form parses and renders identically in any
 * CommonMark/GFM viewer.
 */
function serializeImage(src: string, alt: string, attrs: string): string {
  const width = /\bwidth="([^"]*)"/i.exec(attrs)?.[1];
  const height = /\bheight="([^"]*)"/i.exec(attrs)?.[1];
  const title = /(?:^|\s)title="([^"]*)"/i.exec(attrs)?.[1];
  // A linked image (`[![alt](src)](url)`, a README badge): the editor's image
  // is a block node a link mark cannot wrap, so its target rides along.
  const href = /\bdata-squisq-image-href="([^"]*)"/i.exec(attrs)?.[1];
  const linkTitle = /\bdata-squisq-image-link-title="([^"]*)"/i.exec(attrs)?.[1];
  const target = (url: string, targetTitle: string | undefined): string => {
    const titlePart = targetTitle ? ` "${unescapeHtml(escapeLinkTitleAttr(targetTitle))}"` : '';
    return `(${formatLinkDestination(unescapeHtml(url))}${titlePart})`;
  };
  const linked = (image: string): string => (href ? `[${image}]${target(href, linkTitle)}` : image);
  // Upload placeholders are editor state, never durable image references.
  if (title?.startsWith('squisq-upload:')) return '';
  if (!width && !height) return linked(`![${unescapeHtml(alt)}]${target(src, title)}`);
  const parts = [`<img alt="${rawAttribute(alt)}" src="${rawAttribute(src)}"`];
  if (width) parts.push(` width="${width}"`);
  if (height) parts.push(` height="${height}"`);
  if (title) parts.push(` title="${rawAttribute(title)}"`);
  parts.push('>');
  return linked(parts.join(''));
}

interface InlineOptions {
  autolinks?: boolean;
  /**
   * Whether a sized `<img>` tag among the words becomes an image. Only a list
   * item and a table cell put the image and the words back on one line; a
   * paragraph would be split around it, so there the tag stays text.
   */
  sizedImages?: boolean;
  /** The calls around this one (a link's label, a `<sup>`), whose placeholders may be in the text. */
  depth?: number;
  /** Text with those calls' placeholders replaced by their Markdown. */
  outerSource?: (text: string) => string;
}

/** Convert inline markdown to HTML for Tiptap consumption. */
export function inlineToHtml(text: string, options: InlineOptions = {}): string {
  const { autolinks = true, sizedImages = false, depth = 0, outerSource } = options;
  // Extract code/images/mentions/links to opaque placeholders BEFORE running
  // any other inline-formatting regexes. Otherwise `_` characters inside a URL
  // (e.g. `mikehome_files/IMG_6829.JPEG`) get turned into `<em>` tags by
  // the underscore-italic rule, mangling the src so the image renders
  // broken after a markdown ↔ WYSIWYG round-trip. Code comes first because
  // every markdown-looking character inside a code span must stay literal.
  const placeholders: Array<{ html: string; source: string }> = [];
  const placeholder = (index: number) => `\u0000PH${depth}N${index}\u0000`;
  const stash = (html: string, source = ''): string => {
    const token = placeholder(placeholders.length);
    placeholders.push({ html, source });
    return token;
  };
  // Newest first: a link placeholder can contain an older code/icon placeholder
  // from its label, so a single pass would leave that nested token unresolved.
  const restore = (staged: string, part: 'html' | 'source'): string =>
    placeholders.reduceRight(
      (out, held, index) => out.split(placeholder(index)).join(held[part]),
      staged,
    );
  /** Pieces of the text that no pass below may read as an image or a link. */
  const held: string[] = [];
  const release = (staged: string): string =>
    held.reduce((out, raw, index) => out.replace(`\u0000REF${index}\u0000`, () => raw), staged);
  /** `staged` as it was written: a destination, title or description holds no markup. */
  const sourceOf = (staged: string): string => {
    const own = restore(release(staged), 'source');
    return outerSource ? outerSource(own) : own;
  };
  const nested: InlineOptions = { sizedImages, depth: depth + 1, outerSource: sourceOf };

  // We run extraction on the RAW text (before escapeHtml) so the
  // captured groups are the literal markdown contents; then we
  // selectively escape the parts of each placeholder that need it.
  // Whichever opens first owns its contents: code stays code, and wiki
  // labels keep backticks, <br>, and emphasis markers as literal words.
  let staged = text.replace(
    new RegExp(`${RE_INLINE_CODE.source}|\\[\\[([^\\u005b\\]\\n]+)\\]\\]`, 'g'),
    (full, _run, code: string | undefined, value: string | undefined, offset: number) => {
      // The editor drops an element that holds only spaces: that span stays text.
      if (code !== undefined && !code.trim()) return full;
      if (code !== undefined) return stash(codeToHtml(readCodeSpan(code)), full);
      const wiki = parseWikiLink((value ?? '').replace(/\\\|/g, '|'));
      if (isEscapedMarkdownCharacter(text, offset) || !wiki) return full;
      const labelAttr =
        wiki.label !== undefined ? ` data-wiki-label="${escapeHtml(wiki.label)}"` : '';
      return stash(
        `<span data-wiki-link="${escapeHtml(wiki.target)}"${labelAttr}>${escapeHtml(wiki.label ?? wiki.target)}</span>`,
        full,
      );
    },
  );

  // Vertical alignment: `<sup>…</sup>` / `<sub>…</sub>`. Stashed (rather than
  // escaped into visible `&lt;sup&gt;` text) so the Superscript / Subscript
  // marks pick the tags up, and recursed so formatting inside them still works.
  staged = staged.replace(RE_VERT_ALIGN_TAG, (full, tag: string, inner: string) => {
    const name = tag.toLowerCase();
    return stash(`<${name}>${inlineToHtml(inner, nested)}</${name}>`, full);
  });

  // A literal `<br>` is the only portable way to keep a hard break inside a
  // one-line GFM table cell. The table serializer emits this form rather than
  // a physical newline, so restore it as a real hard-break node on re-entry.
  staged = staged.replace(/<br\s*\/?>/gi, (full) => stash('<br>', full));

  // An image in a reference link (`[![alt](src)][ref]`) stays text. The bridge
  // has no link to put around it, and the image alone would leave the brackets.
  staged = replaceReferenceLinks(
    staged,
    (label) => /!\[|<img\b/i.test(label),
    (raw) => `\u0000REF${held.push(raw) - 1}\u0000`,
  );

  // Images first: ![alt](src) — must be before links so the `!` prefix is consumed
  if (sizedImages) staged = staged.replace(RE_SIZED_IMAGE, (tag) => stash(sourceOf(tag)));
  staged = replaceMarkdownImages(staged, ({ alt, src, title }) =>
    stash(
      imageToHtml({
        alt: sourceOf(alt),
        src: sourceOf(src),
        title: title === null ? null : sourceOf(title),
      }),
    ),
  );

  // Mentions: @[Display](scheme:id) — must run before links so the
  // bracket+paren isn't consumed as a regular link.
  staged = staged.replace(RE_MENTION, (full, label, kind, id) =>
    stash(
      `<span data-mention="true" data-kind="${escapeHtml(kind)}" data-id="${escapeHtml(id)}" data-label="${escapeHtml(label)}" class="mention">@${escapeHtml(label)}</span>`,
      full,
    ),
  );

  // FontAwesome inline icons: {[github]} / {[fa-solid:user]} — resolve
  // against the FA catalog so unknown / ambiguous tokens stay as
  // literal text (preserved through escapeHtml later). Stashing here
  // alongside images/mentions keeps the `_` and other punctuation in
  // the class attribute from being mangled by the underscore-italic
  // regex below.
  staged = staged.replace(RE_ICON_MD, (full, token) => {
    const icon = resolveInlineIcon(token);
    if (!icon) return full; // leave literal text — author may have meant it
    return stash(
      `<i class="fa-${icon.family} fa-${icon.name}" data-icon="${escapeHtml(token)}" data-family="${icon.family}" data-name="${icon.name}" contenteditable="false"></i>`,
      full,
    );
  });

  // Links: [text](url) / [text](url "title") — stash but keep the link text
  // available to inline formatting by recursing. The destination must be
  // SPLIT from the optional title before the href is built.
  staged = replaceMarkdownLinks(staged, (linkText, destination) => {
    const { url, title } = splitLinkDestination(sourceOf(destination));
    const titleAttr = title === null ? '' : ` title="${escapeHtml(title)}"`;
    const label = inlineToHtml(release(linkText), { ...nested, autolinks: false });
    return stash(`<a href="${escapeHtml(url)}"${titleAttr}>${label}</a>`);
  });

  // Autolinks: `<https://…>` and GFM's literal `https://…` / `www.…`. A
  // link's own text cannot hold another link, so not there. Before the
  // escape pass: a backslash inside an autolink is part of the address.
  if (autolinks) staged = stageAutolinks(staged, stash);

  staged = release(staged);

  // Escaped punctuation the emphasis pass below does not own (`\$`, `\#`,
  // `\[` …) becomes a `MarkdownEscape` mark: the Write view shows the bare
  // character and `tiptapToMarkdown` writes the backslash back. Runs after
  // code, links and images are stashed — an escape inside a code span is
  // literal text, and one in a link destination belongs to the URL.
  const escapes: string[] = [];
  staged = staged.replace(RE_BACKSLASH_PAIR, (pair: string, ch: string) => {
    if (!RE_MARK_ESCAPABLE.test(ch)) return pair;
    escapes.push(`<span ${MARKDOWN_ESCAPE_ATTR}="">${escapeHtml(ch)}</span>`);
    return `\u0000ME${escapes.length - 1}\u0000`;
  });

  let result = escapeHtml(staged);

  // Neutralize backslash-escaped emphasis delimiters BEFORE the emphasis
  // regexes run: the inner `*` of `\*not italic\*` would match RE_ITALIC_STAR.
  // The restore step swaps in the BARE character, so no backslash survives
  // into the editor either.
  // `\\*x*` still emphasizes: the even backslash run is consumed as one
  // escaped backslash before the delimiter is ever considered.
  result = result.replace(
    RE_MD_ESCAPE,
    (_m, ch: string) => `\u0000ESC${ESCAPABLE_MD_CHARS.indexOf(ch)}\u0000`,
  );

  // Recover the invalid delimiter placement emitted by older versions of
  // this bridge before applying the normal CommonMark-ish emphasis rules.
  result = recoverLegacyEmphasis(result, RE_LEGACY_BOLD_STAR, RE_BOLD_DELIMITER, 2, 'strong');

  // Bold: **text** or __text__
  result = result.replace(RE_BOLD_STAR, '<strong>$1</strong>');
  result = result.replace(RE_BOLD_UNDER, '<strong>$1</strong>');

  // Italic: *text* or _text_
  // Bold is already tags here, so every remaining `*` is a single delimiter.
  result = recoverLegacyEmphasis(result, RE_LEGACY_ITALIC_STAR, RE_ITALIC_DELIMITER, 1, 'em');
  result = result.replace(RE_ITALIC_STAR, '<em>$1</em>');
  result = result.replace(RE_ITALIC_UNDER, '<em>$1</em>');

  // Strikethrough: ~~text~~
  result = result.replace(RE_STRIKETHROUGH, '<s>$1</s>');

  // Restore escaped delimiters as their literal character. split/join
  // rather than a regex: the sentinel is a control character, which a
  // RegExp literal cannot carry cleanly (and the placeholder restore
  // below already uses this same idiom).
  for (let index = 0; index < ESCAPABLE_MD_CHARS.length; index++) {
    result = result.split(`\u0000ESC${index}\u0000`).join(ESCAPABLE_MD_CHARS[index]);
  }

  result = restore(result, 'html');
  // The space after code that ends with one. No node or mark reads a <data>.
  result = result.replace(/( <\/code>(?:<\/\w+>)*) /g, `$1<data${KEEP_SPACES}> </data>`);
  for (let index = escapes.length - 1; index >= 0; index--) {
    result = result.split(`\u0000ME${index}\u0000`).join(escapes[index] ?? '');
  }

  return preserveLeadingSpaces(result);
}

function isMarkdownWordChar(ch: string | undefined): boolean {
  return ch !== undefined && /[\p{L}\p{N}_]/u.test(ch);
}

/** Start/end of a text run counts as whitespace, matching CommonMark flanking. */
function isMarkdownSpace(ch: string | undefined): boolean {
  return ch === undefined || /\s/.test(ch);
}

/**
 * Bare URLs that GFM will autolink on re-parse. Their delimiters must NOT be
 * escaped: a backslash inside an autolink destination is not an escape, it is
 * a literal character of the URL (`.../_next/` would come back as
 * `.../\_next/`, a different — broken — link). Inside the autolink's extent
 * the delimiters are inert anyway, because the autolink consumes them before
 * emphasis pairing runs.
 *
 * Markdown-syntax links (`[x](url)`) don't need this: they are still `<a>`
 * tags when the text is escaped, and {@link escapeMarkdownTextNodes} skips tags.
 */
const RE_BARE_URL = /(?:https?:\/\/|ftp:\/\/|www\.)(?:\([^\s<>()]*\)|[^\s<>[\]()])+/gi;

/**
 * Escape the markdown delimiters in a run of literal TEXT so it survives a
 * re-parse as text rather than turning into emphasis.
 *
 * A delimiter reaching this function came from a text node, so by definition
 * it was NOT emphasis in the editor — escaping it can never lose meaning,
 * only add bytes. The escape is therefore deliberately MINIMAL rather than
 * blanket: a char is escaped only where the inbound rules above would
 * actually re-read it as a delimiter. That is what keeps `snake_case_name`,
 * `my_file_v2.txt`, `2 * 3 * 4` and `~/home` byte-identical through a
 * round-trip while still neutering `*not italic*`.
 *
 * Bare URLs are passed through verbatim (see {@link RE_BARE_URL}).
 *
 * NOTE on why `*` is escaped conservatively (whenever it could flank) rather
 * than only when a partner exists in the same text node: emphasis pairs
 * ACROSS text nodes. `a*b <em>x</em> c*d` serializes to `a*b *x* c*d`, whose
 * four delimiters re-pair into nested emphasis. Per-node pair counting is
 * therefore unsound, and the extra backslash is the price of correctness.
 */
function escapeMarkdownText(text: string): string {
  let out = '';
  let cursor = 0;
  RE_BARE_URL.lastIndex = 0;
  let url: RegExpExecArray | null;
  while ((url = RE_BARE_URL.exec(text)) !== null) {
    out += escapeMarkdownRun(text.slice(cursor, url.index));
    out += url[0];
    cursor = url.index + url[0].length;
  }
  return out + escapeMarkdownRun(text.slice(cursor));
}

/** Escape delimiters in a run of text known to contain no bare URL. */
function escapeMarkdownRun(text: string): string {
  let out = '';
  for (let i = 0; i < text.length; i++) {
    const ch = text[i];
    const prev = text[i - 1];
    const next = text[i + 1];

    if (ch === '\\') {
      // A backslash before any ASCII punctuation is an escape, so a literal
      // one there is doubled — as is one at the end of the run or before a
      // vaulted token, where the character that follows is not known here.
      // `\\` always reads back as one backslash; `C:\path` stays as written.
      out +=
        next === undefined || next === '\u0000' || RE_ASCII_PUNCTUATION.test(next) ? '\\\\' : '\\';
      continue;
    }
    if (ch === '~') {
      // Only `~~` opens strikethrough; a lone `~` (e.g. `~/home`) is literal.
      out += prev === '~' || next === '~' ? '\\~' : '~';
      continue;
    }
    if (ch === '*') {
      out += !isMarkdownSpace(next) || !isMarkdownSpace(prev) ? '\\*' : '*';
      continue;
    }
    if (ch === '_') {
      const canOpen = !isMarkdownWordChar(prev) && !isMarkdownSpace(next);
      const canClose = !isMarkdownWordChar(next) && !isMarkdownSpace(prev);
      out += canOpen || canClose ? '\\_' : '_';
      continue;
    }
    out += ch;
  }
  return out;
}

/**
 * Apply `escapeMarkdownText` to the text nodes of an HTML fragment, leaving
 * tags (and the literal contents of `<code>` spans) untouched. Must run
 * BEFORE the tag→markdown conversions below, otherwise it would escape the
 * `*` / `~~` delimiters those conversions legitimately emit.
 */
function escapeMarkdownTextNodes(html: string): string {
  let out = '';
  let cursor = 0;
  const re = /<code\b[^>]*>[\s\S]*?<\/code>|<[^>]+>/gi;
  let match: RegExpExecArray | null;
  while ((match = re.exec(html)) !== null) {
    out += escapeMarkdownText(html.slice(cursor, match.index));
    out += match[0];
    cursor = match.index + match[0].length;
  }
  return out + escapeMarkdownText(html.slice(cursor));
}

/**
 * Convert Tiptap's inline mark tags to Markdown delimiters while keeping
 * boundary whitespace outside the delimiters.
 *
 * ProseMirror can legitimately emit `<strong>Implication: </strong>Next`
 * when the selected bold range includes its trailing space. Emitting that
 * verbatim as `**Implication: **Next` is not valid emphasis: a delimiter run
 * preceded by whitespace cannot close. On the next Markdown -> Tiptap pass
 * the asterisks therefore become visible text. Moving the space produces the
 * equivalent, stable `**Implication:** Next` form. Recursing over the inner
 * HTML keeps the same rule valid for nested marks.
 */
function markdownFromMarkTags(html: string): string {
  return html.replace(RE_MARK_TAG, (_match, tag: string, inner: string) => {
    const convertedInner = markdownFromMarkTags(inner);
    const leading = convertedInner.match(/^\s*/)?.[0] ?? '';
    const trailing = convertedInner.match(/\s*$/)?.[0] ?? '';
    const content = convertedInner.slice(leading.length, convertedInner.length - trailing.length);
    if (!content) return convertedInner;

    // Markdown has no delimiter pair for vertical alignment, so sup/sub keep
    // their HTML form — core's parser folds `<sup>…</sup>` back into a real
    // inline node on the next parse. The raw-HTML vault in `htmlToInline` is
    // what stops the trailing tag-stripper from eating these again.
    if (tag === 'sup' || tag === 'sub') {
      return `${leading}<${tag}>${content}</${tag}>${trailing}`;
    }

    const delimiter =
      tag === 'strong' || tag === 'b' ? '**' : tag === 'em' || tag === 'i' ? '*' : '~~';
    return `${leading}${delimiter}${content}${delimiter}${trailing}`;
  });
}

/**
 * Text that is already markdown and must reach the output intact.
 *
 * `htmlToInline` strips every tag that is left at the end, and converts what it
 * finds on the way. `<sup>`/`<sub>`, a sized `<img>`, wiki links, escaped
 * punctuation and autolinks are swapped for an opaque sentinel before that and
 * restored after it — the same idiom the markdown → HTML direction uses for
 * code spans and links.
 */
class RawHtmlVault {
  private readonly parts: string[] = [];

  /** Replace a raw HTML string with a sentinel the tag-stripper won't match. */
  protect(html: string): string {
    this.parts.push(html);
    return `\u0000RAW${this.parts.length - 1}\u0000`;
  }

  /** Swap every sentinel back for its raw HTML. */
  restore(text: string): string {
    let out = text;
    for (let i = this.parts.length - 1; i >= 0; i--) {
      out = out.split(`\u0000RAW${i}\u0000`).join(this.parts[i]!);
    }
    return out;
  }
}

/** Convert inline HTML back to markdown */
export function htmlToInline(html: string): string {
  let result = html;
  const vault = new RawHtmlVault();
  // Wiki atoms serialize their label as escaped text, never child elements.
  // Match only those leaf spans so a heading's outer content span cannot
  // consume its first wiki link before the data-wiki-link check runs.
  result = result.replace(
    /<span\b((?:[^>"']|"[^"]*"|'[^']*')*)>[^<]*<\/span>/gi,
    (full, attrs: string) => {
      const values = new Map(
        [...attrs.matchAll(/([-\w]+)="([^"]*)"/g)].map((match) => [match[1], match[2]]),
      );
      const target = values.get('data-wiki-link');
      if (target === undefined) return full;
      const label = values.get('data-wiki-label');
      const value = target + (label !== undefined ? `|${label}` : '');
      return parseWikiLink(unescapeHtml(value)) ? vault.protect(`[[${value}]]`) : full;
    },
  );

  // Characters the source escaped (see `MarkdownEscape`) get their backslash
  // back. Vaulted so no later pass escapes or strips it again, and kept
  // HTML-escaped because the closing `unescapeHtml` decodes the string once.
  // Only punctuation is re-escaped: text typed inside the mark stays plain.
  result = result.replace(RE_ESCAPE_SPAN, (_span, inner: string) =>
    inner.replace(/(<[^>]+>)|([^<]+)/g, (_segment, tag?: string, text?: string) =>
      tag !== undefined
        ? tag
        : [...unescapeHtml(text ?? '')]
            .map((ch) =>
              RE_ASCII_PUNCTUATION.test(ch) ? vault.protect(escapeHtml(`\\${ch}`)) : escapeHtml(ch),
            )
            .join(''),
    ),
  );

  result = result.replace(RE_ROW_GAP, (image, gap: string) => gap + image);

  // Soft line breaks — convert <br> to GFM hard-break syntax (two trailing
  // spaces + newline) before stripping tags so the newline survives.
  result = result.replace(/<br\s*\/?>/gi, '  \n');

  // Autolinks go back out in the form they came in, vaulted before the
  // escaping below: a backslash inside one is part of the address.
  result = restoreAutolinkSource(result, (raw) => vault.protect(raw));

  // Before any tag becomes markdown: see `escapeMarkdownTextNodes`.
  result = escapeMarkdownTextNodes(result);

  // FontAwesome inline icons — emit the original token. Must run before
  // generic mark converter (which treats a bare `<i>` as emphasis and would
  // otherwise eat icon tags too). The token captured via data-icon carries the
  // qualified form when needed, so source round-trips exactly.
  result = result.replace(RE_ICON_TAG, (_m, token) => `{[${token}]}`);

  // Strong / emphasis / strikethrough. Boundary spaces must sit outside
  // delimiters or the next Markdown parse will expose those delimiters as
  // literal text. Convert marks recursively so nested marks remain valid.
  result = markdownFromMarkTags(result);

  // Vertical alignment stays as HTML (see `markdownFromMarkTags`), so vault the
  // tags now — the strip pass below removes every tag it can still see.
  result = result.replace(/<\/?(?:sup|sub)>/gi, (tag) => vault.protect(tag));

  result = result.replace(RE_CODE_TAG, (_tag, code: string) => writeCodeSpan(code));

  // Mentions — match before the link handler so the span isn't stripped
  // out as an unknown tag. Pull kind + id out of the data attributes.
  result = result.replace(RE_MENTION_TAG, (match, _inner) => {
    const kind = /data-kind="([^"]*)"/i.exec(match)?.[1] ?? '';
    const id = /data-id="([^"]*)"/i.exec(match)?.[1] ?? '';
    const label = /data-label="([^"]*)"/i.exec(match)?.[1] ?? '';
    if (!kind || !id || !label) return match;
    return `@[${label}](${kind}:${id})`;
  });

  // Links — re-emit the title as `[text](url "title")` when the anchor
  // carries one. Attributes are read by name so Tiptap's own
  // `<a target rel href>` ordering works as well as our `<a href title>`.
  result = result.replace(RE_A_TAG, (match, attrs: string, text: string) => {
    const href = /\bhref="([^"]*)"/i.exec(attrs)?.[1];
    if (href === undefined) return match;
    const title = /\btitle="([^"]*)"/i.exec(attrs)?.[1];
    const titlePart = title ? ` "${escapeLinkTitleAttr(title)}"` : '';
    // Still HTML-escaped, for the final `unescapeHtml`.
    return `[${text}](${escapeHtml(formatLinkDestination(unescapeHtml(href)))}${titlePart})`;
  });

  // Images — attributes are read by name, in any order (see `RE_IMG_TAG`).
  // When a width/height is present we serialize as raw HTML `<img>` so
  // the dimensions survive the round-trip; otherwise the markdown
  // shorthand `![alt](src)` is used.
  result = result.replace(RE_IMG_TAG, (match, attrs: string) => {
    const src = /(?:^|\s)(?:data-squisq-image-)?src="([^"]*)"/i.exec(attrs)?.[1];
    if (!src) return match;
    const alt = /\balt="([^"]*)"/i.exec(attrs)?.[1] ?? '';
    // Vaulted because the strip pass below would delete a sized image's raw
    // `<img>` tag, linked or not, and escaped for the final `unescapeHtml`.
    return vault.protect(escapeHtml(serializeImage(src, alt, attrs)));
  });

  result = result.replace(RE_STRIP_TAGS, '');
  result = vault.restore(result);

  return restoreLeadingSpaces(unescapeHtml(result));
}

function preserveLeadingSpaces(html: string): string {
  return html.replace(/^ +/, (spaces) => '&nbsp;'.repeat(spaces.length));
}

function restoreLeadingSpaces(text: string): string {
  return text.replace(/(^|\n)(\u00a0+)/g, (_match, prefix: string, spaces: string) => {
    return prefix + ' '.repeat(spaces.length);
  });
}
