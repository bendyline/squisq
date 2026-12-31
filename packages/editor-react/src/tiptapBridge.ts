/**
 * Tiptap Bridge
 *
 * Conversion utilities between raw markdown source and Tiptap's JSON/HTML
 * content format. Uses a lightweight HTML-based approach: we convert markdown
 * to a simple HTML representation that Tiptap can consume, and parse
 * Tiptap's HTML output back to markdown.
 *
 * This bridge preserves markdown semantics much better than going through
 * Tiptap's native markdown extension, since we control the conversion.
 */

import {
  matchTrailingTemplateAnnotation,
  matchTrailingPandocAttr,
  tokenizeAttrTokens,
  parseHtmlToNodes,
  sanitizeHtmlNodes,
  stringifyHtmlNodes,
} from '@bendyline/squisq/markdown';
import { mediaEditHtmlAttribute } from '@bendyline/squisq/mediaEdit';
import { mediaEditKeysFor } from './tiptap/mediaEditAttributes';
import { MEDIA_INNER_ATTR, nestedSourceOf } from './tiptap/mediaSourceAttributes';
import {
  BACKTICK,
  htmlToInline,
  IMAGE_ROW,
  imageLineToHtml,
  inlineToHtml,
  leavesCodeSpanOpen,
} from './tiptap/inlineMarkdown';
import { escapeHtml, unescapeHtml } from './htmlEntities';
import { isEscapedMarkdownCharacter } from './markdownLinks';
import {
  fenceContentLine,
  fencedCodeToHtml,
  fencedCodeToMarkdown,
  isFenceClose,
  matchFenceOpen,
  type CodeFence,
} from './markdownFence';
import {
  alertAttributes,
  alertLines,
  alertOfTag,
  isQuoteLine,
  quoteBodyToHtml,
  quoteBodyToMarkdown,
  quoteLineContent,
  readQuoteAlert,
  THEMATIC_BREAK,
  type QuoteConverters,
} from './markdownQuote';

/** On an `<ol>` whose numbers have a `)` after them; `tiptap/listDelimiter.ts` keeps it. */
export const LIST_DELIMITER_ATTR = 'data-squisq-delimiter';

const RE_IMAGE_ROW = new RegExp(`^${IMAGE_ROW}`);
/** A tag's attributes, where a quoted value may hold `>`. */
const TAG_ATTRIBUTES = `(?:[^"'<>]|"[^"]*"|'[^']*')*`;
const RE_OPENING_TAG = new RegExp(`<[a-z][a-z0-9]*\\b${TAG_ATTRIBUTES}>`, 'gi');
const RE_IMAGE_TAG_LINE = new RegExp(`^<img\\b${TAG_ATTRIBUTES}>$`, 'i');
/** A whole player: its opening tag without the `>`, its name, and the markup inside. */
const MEDIA_ELEMENT = `(<(video|audio)\\b${TAG_ATTRIBUTES})>((?:(?!</?(?:video|audio)\\b)[\\s\\S])*)</\\2\\s*>`;
const RE_MEDIA_ELEMENT = new RegExp(MEDIA_ELEMENT, 'gi');
/** One or more whole players and nothing else. */
const RE_MEDIA_ELEMENTS = new RegExp(`^(?:${MEDIA_ELEMENT}\\s*)+$`, 'i');
/** A player's opening tag alone, naming its file. */
const RE_MEDIA_OPEN_TAG = new RegExp(`^<(video|audio)\\b(?=[^>]*\\ssrc=)${TAG_ATTRIBUTES}>$`, 'i');

/**
 * Join the physical lines a single inline code span straddles.
 *
 * A code span may cross a soft line break — `` `{shape: "circle",\n  isStatic?}` ``
 * is ONE span whose break CommonMark renders as a space, and a hard-wrapped
 * document produces them constantly. This converter, though, turns one source
 * LINE into one block, so an unjoined span would print its backticks and read
 * its code as prose, and the Write view would save that.
 *
 * Wrap-policy unwrapping cannot help here: the span is an immovable region, so
 * `unwrapMarkdownSource` correctly refuses to touch the break inside it.
 *
 * Joining stops at anything that ends the paragraph — end of input, a blank
 * line, a fence, a quote or a table row — and an opener that never closes is a literal backtick, so
 * both cases roll the join back and leave the lines exactly as written.
 */
function joinWrappedCodeSpans(lines: string[]): string[] {
  // Cheap exit: no line can leave a span open without a backtick somewhere.
  if (!lines.some((line) => line.includes(BACKTICK))) return lines;

  const joined: string[] = [];
  let fence: CodeFence | null = null;
  // Inside a list a fence sits at its item's indent, or on the marker's line.
  let inList = false;
  for (let i = 0; i < lines.length; i++) {
    const line = lines[i];
    // Mirrors the fence test in the block loop below, or this pass could
    // rewrite lines that loop treats as verbatim code. It may see MORE fences
    // than the loop: that only skips a join, never joins code.
    if (fence) {
      if (isFenceClose(inList ? line.trimStart() : line, fence)) fence = null;
      joined.push(line);
      continue;
    }
    const marker = RE_LIST_MARKER.exec(line);
    if (marker) inList = true;
    else if (/^\S/.test(line)) inList = false;
    const text = inList ? line.slice(marker?.[0].length).trimStart() : line;
    fence = matchFenceOpen(text);
    // A quote's own lines are joined once its markers are off. A fence shown
    // in indented code is code, not a span left open. A table row ends with
    // its line, and so does the code in it.
    const literal =
      fence || isQuoteLine(text) || isTableRow(text) || matchFenceOpen(text.trimStart());
    if (literal || !leavesCodeSpanOpen(line)) {
      joined.push(line);
      continue;
    }

    let merged = line;
    let next = i + 1;
    let closed = false;
    while (next < lines.length) {
      const candidate = lines[next];
      // Any of these ends the paragraph, so the span cannot reach past it;
      // the backtick was literal after all.
      if (
        candidate.trim() === '' ||
        matchFenceOpen(candidate) ||
        isQuoteLine(candidate) ||
        isTableRow(candidate)
      ) {
        break;
      }
      // The break becomes the space CommonMark says it is, and the
      // continuation’s indent goes with it — that is what a lazy
      // continuation line means.
      merged = `${merged} ${candidate.replace(/^[ \t]+/, '')}`;
      next++;
      if (!leavesCodeSpanOpen(merged)) {
        closed = true;
        break;
      }
    }

    if (!closed) {
      joined.push(line);
      continue;
    }
    joined.push(merged);
    i = next - 1;
  }
  return joined;
}

/** Quote bodies convert their nested blocks back through the bridge. */
const QUOTE_CONVERTERS: QuoteConverters = {
  markdownToHtml: (markdown) => markdownToTiptap(markdown),
  inlineToHtml: (text) => inlineToHtml(text),
  htmlToMarkdown: (html) => tiptapToMarkdown(html),
  htmlToInline: (html) => escapeBlockStarts(htmlToInline(html)),
  matchBalancedTag: (html, start, tag) => matchBalancedTag(html, start, tag),
};

/**
 * Convert raw markdown source to Tiptap-consumable HTML content.
 * Uses a simple markdown-to-HTML conversion that maps cleanly to
 * Tiptap's ProseMirror schema.
 *
 * **The HTML is not sanitized.** It keeps what the author wrote, such as a
 * `javascript:` link or an `onerror` on a `<video>`, so that it converts back
 * to the same Markdown. Give it only to a Tiptap editor, whose schema and Link
 * extension drop those; never put it into a page (`innerHTML`,
 * `dangerouslySetInnerHTML`). For a page, use `markdownDocToPlainHtml` from
 * `@bendyline/squisq-formats/html`, which sanitizes by default.
 */
export function markdownToTiptap(markdown: string): string {
  if (!markdown.trim()) return '<p></p>';

  // Normalize line endings — content from zip archives may use \r\n
  const html = markdown.replace(/\r\n/g, '\n').replace(/\r/g, '\n');

  // Process blocks line by line for accurate conversion. A code span that
  // crosses a soft line break is stitched back together first — one block per
  // line cannot represent it (see `joinWrappedCodeSpans`).
  const lines = joinWrappedCodeSpans(html.split('\n'));
  // Line index of a leading YAML frontmatter block's CLOSING `---`, or -1.
  // The bridge has no frontmatter handling (its fences render as <hr>, its
  // keys as paragraphs), but the setext-heading rule below must not reach
  // across it: `squisq-theme: fresh` above the closing `---` looks exactly
  // like a setext h2, and claiming it would destroy the frontmatter block.
  const frontmatterEnd = findFrontmatterEnd(lines);
  const outputBlocks: string[] = [];
  let codeFence: CodeFence | null = null;
  let codeBlockLines: string[] = [];
  // Open list levels, shallowest first. A markdown list nests by INDENT,
  // but Tiptap nests by markup (the child `<ul>` is a child of the parent
  // `<li>`, a sibling of that item's `<p>`). The stack bridges the two: an
  // item stays "open" until we know whether a deeper list follows it, so
  // the sublist can be appended inside it.
  interface ListLevel {
    indent: number;
    /**
     * Shallowest indent still considered INSIDE this level's parent item.
     * An item above this column closes the level; one below it merely snaps
     * the level's own indent down (a ragged dedent stays a sibling rather
     * than escaping to the parent list) — matching core's CommonMark parser.
     */
    minIndent: number;
    /** `1.` and `1)` are two kinds, because they make two lists. */
    type: 'ul' | 'task' | 'ol.' | 'ol)';
    /**
     * First ordinal of an `ol` (the number the author actually wrote). Only
     * the FIRST item's number counts — CommonMark ignores the rest and so
     * does `<ol start>`.
     */
    start: number | null;
    items: string[];
    openAttrs: string | null;
    openContent: string;
    /** Column where the open item's own text starts; blocks indented to it are inside. */
    content: number;
  }
  const listStack: ListLevel[] = [];
  let inTable = false;
  let tableLines: string[] = [];
  /** The buffered table belongs to the open list item, not to the document. */
  let tableInItem = false;
  let pendingBlankLines = 0;
  /**
   * Whether the most recently emitted TOP-LEVEL block was a list. Only the
   * indented-code detector reads it: a 4-space line right after a list is list
   * continuation (core reads `- a\n\n    - b` as a nested list), not code.
   */
  let lastBlockWasList = false;
  /** The line above is paragraph text, which an empty bullet may not interrupt. */
  let afterParagraph = false;
  /** Blank lines were skipped inside the open list item. */
  let blankInItem = false;
  /** The line being read. A block that spans several lines moves it on. */
  let i = 0;

  const flushPendingBlankParagraphs = () => {
    if (pendingBlankLines === 0) return;
    const emptyParagraphs =
      outputBlocks.length === 0 ? pendingBlankLines : Math.max(0, pendingBlankLines - 1);
    for (let i = 0; i < emptyParagraphs; i++) {
      outputBlocks.push('<p></p>');
    }
    pendingBlankLines = 0;
  };

  const pushBlock = (block: string) => {
    flushPendingBlankParagraphs();
    outputBlocks.push(block);
    lastBlockWasList = false;
    afterParagraph = false;
  };

  const sealOpenItem = (level: ListLevel) => {
    if (level.openAttrs === null) return;
    level.items.push(`<li${level.openAttrs}>${level.openContent}</li>`);
    level.openAttrs = null;
    level.openContent = '';
  };

  /** Close the deepest level, nesting its markup into the parent's open item. */
  const popListLevel = () => {
    const level = listStack.pop();
    if (!level) return;
    sealOpenItem(level);
    if (level.items.length === 0) return;
    const tag = level.start === null ? 'ul' : 'ol';
    let attr = level.type === 'task' ? ' data-type="taskList"' : '';
    if (level.type === 'ol)') attr += ` ${LIST_DELIMITER_ATTR}=")"`;
    // `start` is the ProseMirror OrderedList attribute; Tiptap round-trips it
    // and only renders it when it differs from the default of 1.
    if (level.start !== null && level.start !== 1) {
      attr += ` start="${level.start}"`;
    }
    const html = `<${tag}${attr}>${level.items.join('')}</${tag}>`;
    const parent = listStack[listStack.length - 1];
    if (!parent) {
      pushBlock(html);
      lastBlockWasList = true;
      return;
    }
    if (parent.openAttrs === null) {
      // A sublist with no preceding sibling item — give it an empty host
      // item so the nesting still has somewhere valid to live.
      parent.openAttrs = parent.type === 'task' ? ' data-type="taskItem"' : '';
      parent.openContent = '<p></p>';
    }
    parent.openContent += html;
  };

  const flushList = () => {
    while (listStack.length > 0) popListLevel();
  };

  /** Open an item; `fillItem` then gives it its text. */
  const addListItem = (
    indent: number,
    type: ListLevel['type'],
    attrs: string,
    /** Column where the item's text starts. */
    content: number,
    /** Ordinal the author wrote, for `ol` only. Used when OPENING a level. */
    start: number | null = null,
  ) => {
    while (listStack.length > 0 && indent < listStack[listStack.length - 1].minIndent) {
      popListLevel();
    }
    const top = listStack[listStack.length - 1];
    if (!top) {
      listStack.push({
        indent,
        minIndent: 0,
        type,
        start,
        items: [],
        openAttrs: attrs,
        openContent: '',
        content,
      });
      return;
    }
    if (indent > top.indent) {
      // Deeper than the current level's marker — open a nested list inside
      // the level's open item. Anything indented past the parent's marker
      // stays inside that item.
      listStack.push({
        indent,
        minIndent: top.indent + 1,
        type,
        start,
        items: [],
        openAttrs: attrs,
        openContent: '',
        content,
      });
      return;
    }
    // Same level (or a ragged dedent that is still inside the parent item).
    if (indent < top.indent) top.indent = indent;
    if (top.type !== type) {
      // A different marker at the same depth starts a sibling list.
      const { indent: depth, minIndent } = top;
      popListLevel();
      listStack.push({
        indent: depth,
        minIndent,
        type,
        start,
        items: [],
        openAttrs: attrs,
        openContent: '',
        content,
      });
      return;
    }
    sealOpenItem(top);
    top.openAttrs = attrs;
    top.openContent = '';
    top.content = content;
  };

  /** Whether `line` is indented to the text of an open list item. */
  const isInsideItem = (line: string | undefined): boolean =>
    line !== undefined && listStack.length > 0 && lineIndent(line) >= listStack[0].content;

  /**
   * Whether the line at `index` opens a table inside the open list item: a
   * header row indented to the item's text, over a separator row. Anything
   * else ends the list, as a table at the left margin does.
   */
  const startsItemTable = (index: number): boolean =>
    isInsideItem(lines[index]) && isTableRow(lines[index]) && isTableSeparator(lines[index + 1]);

  /**
   * Whether a numbered line opens an item. A number with no text ("1984.") is
   * one only beside other numbered items, or as the `1.` of a nested list;
   * anywhere else it is words that end a sentence. So is a number other than 1
   * straight under a paragraph.
   */
  const isNumberedItem = ([, lead, ordinal, delimiter, , text]: RegExpExecArray): boolean => {
    if (text) return listStack.length > 0 || !afterParagraph || Number(ordinal) === 1;
    const indent = indentWidth(lead);
    const level = [...listStack].reverse().find(({ minIndent }) => indent >= minIndent);
    if (!level) return false;
    return indent > level.indent ? ordinal === '1' : level.type === `ol${delimiter}`;
  };

  /** Whether a line inside an open list opens another item of it. */
  const isItemMarker = (line: string): boolean => {
    if (RE_THEMATIC_BREAK.test(line.trim())) return false;
    const numbered = RE_NUMBERED_ITEM.exec(line);
    return numbered ? isNumberedItem(numbered) : RE_BULLET_ITEM.test(line);
  };

  /** Whether an indented line only wraps the list item text above it. */
  const wrapsItemText = (line: string | undefined): boolean =>
    line !== undefined &&
    /^[ \t]+\S/.test(line) &&
    !isItemMarker(line) &&
    (/^\s*\d+[.)]\s*$/.test(line) ||
      !(RE_BLOCK_START.test(line.trimStart()) || RE_KEEPS_ITS_LINE.test(line)));

  /** Inline HTML for text in a list item: `first`, and the lines it wraps onto. */
  const readItemText = (first: string): string => {
    const rows = [first];
    for (let next = lines[i + 1]; wrapsItemText(next); next = lines[i + 1]) {
      i++;
      const above = rows.pop()!;
      const broken = stripHardBreak(above);
      if (broken !== null) rows.push(broken, next.trimStart());
      else rows.push(`${above.trimEnd()} ${next.trimStart()}`.trimStart());
    }
    return rows.map((row) => inlineToHtml(row, { sizedImages: true })).join('<br>');
  };

  /**
   * Give the item just opened its text. When its line goes straight on to a
   * block (`- > quote`, `- - a`), that block is read again as a line of its
   * own, indented to the item.
   */
  const fillItem = (text: string) => {
    const level = listStack[listStack.length - 1];
    lines[i] = ' '.repeat(level.content) + text;
    if (opensBlock(text) || startsItemTable(i) || mediaElementEnd(lines, i) >= 0) {
      level.openContent = '<p></p>';
      i--;
    } else {
      level.openContent = `<p>${readItemText(text)}</p>`;
    }
  };

  /** Read the block that starts on line `i` into the list item it is indented to. */
  const readItemBlock = () => {
    while (lineIndent(lines[i]) < listStack[listStack.length - 1].content) popListLevel();
    const level = listStack[listStack.length - 1];
    const first = dedentLine(lines[i], level.content);
    const block = [first];
    /** Take the item's next lines into the block for as long as `more` holds. */
    const take = (more: (line: string) => boolean) => {
      for (let line = lines[i + 1]; line !== undefined; line = lines[i + 1]) {
        if (line.trim() !== '' && lineIndent(line) < level.content) return;
        const inner = dedentLine(line, level.content);
        if (!more(inner)) return;
        block.push(inner);
        i++;
      }
    };

    const fence = matchFenceOpen(first);
    if (fence) {
      let closed = false;
      take((line) => {
        if (closed) return false;
        closed = isFenceClose(line, fence);
        return true;
      });
    } else if (isQuoteLine(first)) {
      take(isQuoteLine);
    } else if (blankInItem && isIndentedCodeLine(first)) {
      take((line) => line.trim() === '' || isIndentedCodeLine(line));
      while (block[block.length - 1].trim() === '') {
        block.pop();
        i--;
      }
    } else if (mediaElementEnd(lines, i) >= i) {
      const end = mediaElementEnd(lines, i);
      take(() => i < end);
    } else if (opensBlock(first.trim()) || imageLineToHtml(first)) {
      block[0] = first.trim();
    } else {
      const text = first.trim();
      level.openContent += `<p>${RE_KEEPS_ITS_LINE.test(text) ? inlineToHtml(text, { sizedImages: true }) : readItemText(text)}</p>`;
      return;
    }
    level.openContent += markdownToTiptap(block.join('\n'));
  };

  const flushTable = () => {
    if (!inTable || tableLines.length === 0) {
      inTable = false;
      tableLines = [];
      return;
    }

    if (!isTableSeparator(tableLines[1])) {
      // Not a valid table — render accumulated lines as paragraphs
      for (const tl of tableLines) {
        pushBlock(`<p>${inlineToHtml(tl)}</p>`);
      }
      afterParagraph = true;
      inTable = false;
      tableLines = [];
      return;
    }

    const alignments = parseAlignments(tableLines[1]);
    const headerCells = parseTableCells(tableLines[0]);

    // Build header row
    const thHtml = headerCells
      .map((cell, i) => {
        const align = alignments[i];
        const style = align ? ` style="text-align: ${align}"` : '';
        return `<th${style}>${tableCellToHtml(cell)}</th>`;
      })
      .join('');

    // Build body rows
    const bodyHtml = tableLines
      .slice(2)
      .map((rowLine) => {
        const cells = parseTableCells(rowLine);
        const tdHtml = cells
          .map((cell, i) => {
            const align = alignments[i];
            const style = align ? ` style="text-align: ${align}"` : '';
            return `<td${style}>${tableCellToHtml(cell)}</td>`;
          })
          .join('');
        return `<tr>${tdHtml}</tr>`;
      })
      .join('');

    const tableHtml = `<table><thead><tr>${thHtml}</tr></thead><tbody>${bodyHtml}</tbody></table>`;
    const host = tableInItem ? listStack[listStack.length - 1] : undefined;
    if (host) host.openContent += tableHtml;
    else pushBlock(tableHtml);

    inTable = false;
    tableLines = [];
  };

  for (; i < lines.length; i++) {
    const line = lines[i];

    // Code fence handling: ``` or ~~~ (three or more), closed by the same
    // character at least as long.
    if (codeFence) {
      if (isFenceClose(line, codeFence)) {
        pushBlock(fencedCodeToHtml(codeFence, codeBlockLines));
        codeFence = null;
        codeBlockLines = [];
      } else {
        codeBlockLines.push(fenceContentLine(line, codeFence));
      }
      continue;
    }
    const fenceOpen = matchFenceOpen(line);
    // A fence indented to an open item's text belongs to that item; any other
    // ends the list.
    if (fenceOpen && !isInsideItem(line)) {
      // This branch skips the "not a table row" guard below, so it flushes the
      // table itself: before the list, whose open item may hold the table.
      flushTable();
      flushList();
      codeFence = fenceOpen;
      codeBlockLines = [];
      continue;
    }

    // If in table and current line is not a table row, flush
    if (inTable && !isTableRow(line)) {
      flushTable();
    }

    // Blank line flushes list, unless the item goes on after it
    if (line.trim() === '') {
      let next = i + 1;
      while (next < lines.length && lines[next].trim() === '') next++;
      if (isInsideItem(lines[next])) {
        i = next - 1;
        blankInItem = true;
        continue;
      }
      flushList();
      pendingBlankLines++;
      afterParagraph = false;
      continue;
    }

    // Anything indented to an open item's text is inside that item. Further
    // items and tables have their own branches below.
    if (isInsideItem(line) && !inTable && !startsItemTable(i)) {
      const indent = lineIndent(line);
      const host = [...listStack].reverse().find(({ content }) => indent >= content)!;
      if (!isItemMarker(line) || (blankInItem && indent >= host.content + 4)) {
        readItemBlock();
        blankInItem = false;
        continue;
      }
    }
    blankInItem = false;

    // An indented code block may not interrupt a paragraph, so it needs to
    // know whether a blank line (or the document start) precedes it.
    const precededByBlank = pendingBlankLines > 0 || outputBlocks.length === 0;

    // Indented (4-space / tab) code block. Checked before every other block
    // start because in CommonMark an indent of 4+ columns disqualifies ATX
    // headings, thematic breaks and list markers alike: `    - item` after a
    // blank line is code that READS "- item", not a bullet.
    //
    // The guards keep this away from list content, which is the OTHER meaning
    // of a 4-space indent: an open list level means we are inside item content,
    // and `lastBlockWasList` covers the case where a blank line already
    // closed the bridge's list stack but core would still read the indented
    // line as that list's continuation (`- a\n\n    - b` is a nested list).
    if (
      precededByBlank &&
      !inTable &&
      listStack.length === 0 &&
      !lastBlockWasList &&
      isIndentedCodeLine(line)
    ) {
      const codeLines: string[] = [];
      let scan = i;
      for (; scan < lines.length; scan++) {
        const scanned = lines[scan];
        // A blank line inside the block belongs to the code (core reads
        // `    a\n\n    b` as one code block whose value is "a\n\nb").
        if (scanned.trim() === '') {
          codeLines.push('');
          continue;
        }
        if (!isIndentedCodeLine(scanned)) break;
        codeLines.push(stripCodeIndent(scanned));
      }
      // Trailing blanks belong to whatever follows, not to the code block.
      let end = codeLines.length;
      while (end > 0 && codeLines[end - 1] === '') end--;
      const trailingBlanks = codeLines.length - end;
      codeLines.length = end;
      // Hand the trailing blank lines back to the loop so the normal
      // blank-line accounting still sees them.
      i = scan - trailingBlanks - 1;
      // No info string: an indented code block has no language, exactly like
      // a bare ``` fence. Both are `code` with a null lang in core's mdast,
      // and core's own serializer normalizes indented code to a fence too.
      pushBlock(`<pre><code>${escapeHtml(codeLines.join('\n'))}</code></pre>`);
      continue;
    }

    // Headings (ATX — `# Title`)
    const headingMatch = /^ {0,3}(#{1,6})(?:\s+(.*))?$/.exec(line);
    if (headingMatch) {
      flushList();
      pushBlock(headingToHtml(headingMatch[1].length, headingMatch[2] ?? ''));
      continue;
    }

    // Thematic break
    if (RE_THEMATIC_BREAK.test(line.trim())) {
      flushList();
      pushBlock('<hr>');
      continue;
    }

    // Blockquote. A bare `>` line separates the paragraphs of ONE quote
    // (`> a\n>\n> b`, the form remark and most models write), so it is kept as
    // an empty paragraph inside the quote.
    if (isQuoteLine(line)) {
      flushList();
      const quoteLines = [quoteLineContent(line)];
      while (i + 1 < lines.length && isQuoteLine(lines[i + 1])) {
        i++;
        quoteLines.push(quoteLineContent(lines[i]));
      }
      const alert = readQuoteAlert(quoteLines);
      const attrs = Object.entries(alert ? alertAttributes(alert.kind, alert.title) : {})
        .map(([name, value]) => ` ${name}="${value}"`)
        .join('');
      const bodyLines = joinWrappedCodeSpans(alert?.body ?? quoteLines);
      const body = quoteBodyToHtml(bodyLines, QUOTE_CONVERTERS, alert?.underMarker) || '<p></p>';
      pushBlock(`<blockquote${attrs}>${body}</blockquote>`);
      continue;
    }

    // Task list item. Text is optional so freshly-typed, still-empty tasks
    // survive a round-trip. The checkbox itself is drawn by TaskItem's node
    // view from the data-checked attribute, so we only emit the text content
    // (in a paragraph, matching Tiptap's own node structure).
    const taskMatch = /^([ \t]*)[-*+](\s+)\[([xX ])\]\s*(.*)$/.exec(line);
    if (taskMatch) {
      const [, lead, gap, state, text] = taskMatch;
      const checkedAttr = state.toLowerCase() === 'x' ? ' data-checked="true"' : '';
      addListItem(
        indentWidth(lead),
        'task',
        ` data-type="taskItem"${checkedAttr}`,
        itemTextColumn(lead, 1, gap),
      );
      listStack[listStack.length - 1].openContent = `<p>${readItemText(text)}</p>`;
      continue;
    }

    // Unordered list item. An item with no text yet is still an item, so a
    // bullet the author left empty does not come back as a "-" paragraph,
    // but it may not interrupt a paragraph.
    const ulMatch = RE_BULLET_ITEM.exec(line);
    if (ulMatch && (ulMatch[3] || listStack.length > 0 || !afterParagraph)) {
      const [, lead, gap, text] = ulMatch;
      addListItem(indentWidth(lead), 'ul', '', itemTextColumn(lead, 1, text && gap));
      fillItem(text ?? '');
      continue;
    }

    // Ordered list item
    const olMatch = RE_NUMBERED_ITEM.exec(line);
    if (olMatch && isNumberedItem(olMatch)) {
      const [, lead, ordinal, delimiter, gap, text] = olMatch;
      addListItem(
        indentWidth(lead),
        delimiter === ')' ? 'ol)' : 'ol.',
        '',
        itemTextColumn(lead, ordinal.length + 1, text && gap),
        parseInt(ordinal, 10),
      );
      fillItem(text ?? '');
      continue;
    }

    // Table row
    if (isTableRow(line)) {
      if (!inTable) {
        tableInItem = startsItemTable(i);
        if (tableInItem) {
          // Close the deeper lists the table is not indented far enough for.
          while (lineIndent(line) < listStack[listStack.length - 1].content) popListLevel();
        } else {
          flushList();
        }
        inTable = true;
        tableLines = [];
      }
      tableLines.push(line);
      continue;
    }

    // A line of images and nothing else — emit each as a top-level block
    // `<img>` instead of wrapping in `<p>`. The Tiptap Image extension is
    // configured with `inline: false`, so `<p><img></p>` parses to an empty
    // paragraph (the block image can't live inside the paragraph).
    // A LINKED image (`[![alt](src)](url)`, a README badge) is the same block
    // image carrying its link target: a link mark cannot wrap a block node,
    // so `<a><img></a>` would lose the link on parse.
    const images = imageLineToHtml(line);
    if (images) {
      flushList();
      for (const image of images) pushBlock(image);
      continue;
    }

    // Standalone raw HTML `<img>` line — emitted by `tiptapToMarkdown`
    // when the user has resized an image (width/height attrs are
    // serialized as HTML rather than markdown shorthand so the
    // dimensions survive round-trip). Pass the tag through unchanged
    // so Tiptap's Image extension parses width/height attributes.
    const trimmed = line.trim();
    if (RE_IMAGE_TAG_LINE.test(trimmed)) {
      flushList();
      pushBlock(trimmed);
      continue;
    }

    // Standalone `<video>` / `<audio>` element, on one line or several —
    // emitted by the recorder (RecorderEntry) when it saves a clip, and by
    // `tiptapToMarkdown` when the WYSIWYG editor's TiptapVideo/TiptapAudio
    // nodes serialize back to markdown. Pass through unchanged so the
    // editor's parseHTML picks up the tag attributes (`src`, `controls`, …)
    // and the markup inside. It must be closed: the editor's HTML parser
    // would take everything after an open tag into the player.
    const mediaEnd = mediaElementEnd(lines, i);
    if (mediaEnd >= 0) {
      flushList();
      const element = lines
        .slice(i, mediaEnd + 1)
        .join('\n')
        .trim();
      const unclosed = RE_MEDIA_OPEN_TAG.exec(element);
      pushBlock(unclosed ? `${element}</${unclosed[1]}>` : carryMediaMarkup(element));
      i = mediaEnd;
      continue;
    }

    // Setext heading (`Title` over `===` / `---`). Deliberately the LAST
    // check: a setext underline may only follow a PARAGRAPH, so this line
    // must be one that no other block start claimed. That ordering is what
    // keeps `- foo\n---` a list plus a thematic break and `# H\n---` an ATX
    // heading plus a thematic break, matching core.
    const setextLevel =
      i + 1 < lines.length && i + 1 > frontmatterEnd ? matchSetextUnderline(lines[i + 1]) : null;
    if (setextLevel !== null) {
      flushList();
      i++; // consume the underline
      pushBlock(headingToHtml(setextLevel, line.trim()));
      continue;
    }

    // Regular paragraph. A line ending in a hard break (two trailing spaces,
    // or a backslash) runs on into the next line of the SAME paragraph, and
    // `tiptapToMarkdown` writes `<br>` back as exactly that.
    flushList();
    const paragraphLines = [line];
    while (
      i + 1 < lines.length &&
      stripHardBreak(paragraphLines[paragraphLines.length - 1]) !== null &&
      continuesParagraph(lines[i + 1])
    ) {
      i++;
      paragraphLines.push(lines[i]);
    }
    const paragraphHtml = paragraphLines
      .map((paragraphLine, index) =>
        inlineToHtml(
          index < paragraphLines.length - 1
            ? (stripHardBreak(paragraphLine) ?? paragraphLine)
            : paragraphLine,
        ),
      )
      .join('<br>');
    pushBlock(`<p>${paragraphHtml}</p>`);
    afterParagraph = true;
  }

  // Close any remaining open blocks
  if (codeFence) {
    pushBlock(fencedCodeToHtml(codeFence, codeBlockLines));
  }
  flushTable();
  flushList();
  flushPendingBlankParagraphs();

  return outputBlocks.join('') || '<p></p>';
}

/**
 * Convert Tiptap HTML output back to markdown source.
 * Extracts semantic structure from HTML and produces clean markdown.
 */
export function tiptapToMarkdown(html: string): string {
  if (!html || html === '<p></p>') return '';

  const lines: string[] = [];

  // Simple regex-based HTML to markdown conversion
  // This works because Tiptap produces clean, predictable HTML
  let remaining = escapeTagAttributes(html);

  while (remaining.length > 0) {
    // Headings
    const headingMatch = remaining.match(/^<h([1-6])([^>]*)>(.*?)<\/h\1>/s);
    if (headingMatch) {
      const level = parseInt(headingMatch[1], 10);
      const attrs = headingMatch[2];
      const headingHtml = headingMatch[3];
      // Template/property badges are editor chrome, not heading content. Strip
      // them structurally before converting the inline HTML. Older builds
      // briefly rendered the template label as real badge text; using the
      // markup boundary preserves that cleanup without mistaking a legitimate
      // heading suffix (for example "A Famous Quote") for the badge label.
      const chromeStart = headingHtml.search(
        /<(?:button|span)\b[^>]*\bclass="[^"]*\bsquisq-(?:template|props)-badge\b[^"]*"[^>]*>/i,
      );
      let text = htmlToInline(chromeStart >= 0 ? headingHtml.slice(0, chromeStart) : headingHtml);

      // Re-inject heading annotations from data attributes. Canonical
      // emit order: Pandoc `{#…}` first, then squisq `{[…]}` annotation
      // (matches blockToMdast in core/markdown/convert.ts).
      const blockAttrsMatch = attrs.match(/data-block-attrs="([^"]*)"/);
      const tmplMatch = attrs.match(/data-template="([^"]+)"/);
      const paramsMatch = attrs.match(/data-template-params="([^"]+)"/);
      const hasEmptyTemplateAnnotation = /\sdata-template-empty(?:="[^"]*")?/.test(attrs);
      if (blockAttrsMatch) {
        const inner = unescapeHtml(blockAttrsMatch[1]);
        text += ` {${inner}}`;
      }
      if (tmplMatch || paramsMatch) {
        let annotation = tmplMatch ? tmplMatch[1] : '';
        if (paramsMatch) {
          annotation += (annotation ? ' ' : '') + unescapeHtml(paramsMatch[1]);
        }
        text += ` {[${annotation}]}`;
      } else if (hasEmptyTemplateAnnotation) {
        text += ' {[]}';
      }

      // A tag alone has a space before it already.
      lines.push('#'.repeat(level) + (text && ' ' + text.replace(/^ +/, '')));
      lines.push('');
      remaining = remaining.slice(headingMatch[0].length);
      continue;
    }

    // Code blocks — tolerate attributes on <pre> and <code>: real
    // editor.getHTML() output carries class="squisq-code-block" on the
    // <pre> (StarterKit codeBlock HTMLAttributes), which a bare
    // `<pre><code` anchor never matches, silently dropping the fence.
    const codeMatch = remaining.match(/^<pre\b([^>]*)><code\b([^>]*)>(.*?)<\/code><\/pre>/s);
    if (codeMatch) {
      lines.push(...fencedCodeToMarkdown(codeMatch[1] ?? '', codeMatch[2] ?? '', codeMatch[3]));
      lines.push('');
      remaining = remaining.slice(codeMatch[0].length);
      continue;
    }

    // Blockquote. Balanced, not a lazy `(.*?)</blockquote>`: a nested quote's
    // close tag would end the outer one early.
    const bqMatch = /^<blockquote\b/.test(remaining)
      ? matchBalancedTag(remaining, 0, 'blockquote')
      : null;
    if (bqMatch) {
      const alert = alertOfTag(/^<blockquote\b[^>]*>/.exec(remaining)?.[0] ?? '');
      const quoteLines = quoteBodyToMarkdown(bqMatch.inner, QUOTE_CONVERTERS);
      lines.push(...(alert ? alertLines(alert.kind, alert.title, quoteLines) : quoteLines));
      const next = remaining.slice(bqMatch.end);
      // Older bridge output and direct Tiptap edits can still leave adjacent
      // blockquote nodes, one for each line of a quote. Keep those adjacent
      // when serializing; inserting the normal block separator here turns one
      // quote into two paragraphs every time the document passes through
      // WYSIWYG mode. An alert always ends with the separator: a quote right
      // under it would become part of it, and so would the next alert's marker
      // line.
      if (alert || !/^\s*<blockquote><p>/.test(next)) lines.push('');
      remaining = next;
      continue;
    }

    // Horizontal rule
    if (
      remaining.startsWith('<hr>') ||
      remaining.startsWith('<hr/>') ||
      remaining.startsWith('<hr />')
    ) {
      const hrMatch = remaining.match(/^<hr\s*\/?>/);
      lines.push('---');
      lines.push('');
      remaining = remaining.slice(hrMatch![0].length);
      continue;
    }

    // Table (the tag may have style attrs)
    const tableMatch = remaining.match(/^<table[^>]*>(.*?)<\/table>/s);
    if (tableMatch) {
      const tableLines = tableToMarkdown(tableMatch[1]);
      if (tableLines.length > 0) lines.push(...tableLines, '');

      remaining = remaining.slice(tableMatch[0].length);
      continue;
    }

    // Lists — unordered, ordered and task lists all funnel through one
    // balanced-tag walk, because lists nest (see `matchBalancedTag`).
    const listOpenMatch = remaining.match(/^<(ul|ol)\b([^>]*)>/i);
    if (listOpenMatch) {
      const tag = listOpenMatch[1].toLowerCase();
      const matched = matchBalancedTag(remaining, 0, tag);
      if (matched) {
        lines.push(...renderList(readList(tag, listOpenMatch[2] ?? '', matched.inner)));
        lines.push('');
        remaining = remaining.slice(matched.end);
        continue;
      }
    }

    // Paragraph
    const pMatch = remaining.match(/^<p>(.*?)<\/p>/s);
    if (pMatch) {
      const text = escapeBlockStarts(htmlToInline(pMatch[1]));
      if (text.trim()) {
        lines.push(text);
        lines.push('');
      } else {
        lines.push('');
      }
      remaining = remaining.slice(pMatch[0].length);
      continue;
    }

    // Block-level images: one, or a row that shares a line. TipTap's Image
    // extension with `inline: false` emits `<img>` as a bare top-level element,
    // which the skip-unknown-tags catch-all below would drop.
    const images = RE_IMAGE_ROW.exec(remaining)?.[0];
    if (images) {
      const text = htmlToInline(images).trim();
      if (text) lines.push(text, '');
      remaining = remaining.slice(images.length);
      continue;
    }

    // Block-level `<video>` / `<audio>` — emitted by our TiptapVideo /
    // TiptapAudio atom nodes (block group). Serialize the whole tag
    // (opening + closing) back to markdown unchanged; CommonMark allows
    // inline HTML, and our renderer plus the InlinePreviewGutter both
    // know how to parse the htmlElement back out.
    const mediaMatch = remaining.match(/^<(video|audio)\b([^>]*)>(?:([\s\S]*?)<\/\1>)?/);
    if (mediaMatch) {
      const tag = mediaMatch[1] === 'video' ? 'video' : 'audio';
      lines.push(serializeMediaTag(tag, mediaMatch[2] ?? '', mediaMatch[3]));
      lines.push('');
      remaining = remaining.slice(mediaMatch[0].length);
      continue;
    }

    // Skip unknown tags or whitespace
    const skipMatch = remaining.match(/^(<[^>]+>|\s+)/);
    if (skipMatch) {
      remaining = remaining.slice(skipMatch[0].length);
      continue;
    }

    // Plain text (shouldn't happen in well-formed Tiptap output)
    const textMatch = remaining.match(/^([^<]+)/);
    if (textMatch) {
      lines.push(unescapeHtml(textMatch[1]));
      remaining = remaining.slice(textMatch[0].length);
      continue;
    }

    // Safety: skip one character to avoid infinite loop
    remaining = remaining.slice(1);
  }

  return lines.join('\n');
}

/** A line shaped like a table row: it starts and ends with a pipe. */
function isTableRow(line: string): boolean {
  return /^\|.*\|$/.test(line.trim());
}

/** The `| --- | :---: |` row that makes the row above it a table header. */
function isTableSeparator(line: string | undefined): boolean {
  if (line === undefined || !isTableRow(line)) return false;
  const cells = parseTableCells(line);
  return cells.length > 0 && cells.every((cell) => /^:?-+:?$/.test(cell.trim()));
}

/**
 * Column where a list item's text starts: past its marker and the space after
 * it. More than four columns of space, or no text at all, counts as one space.
 */
function itemTextColumn(lead: string, markerWidth: number, gap: string | undefined): number {
  const marker = indentWidth(lead) + markerWidth;
  let column = marker;
  for (const ch of gap ?? '') column += ch === '\t' ? 4 - (column % 4) : 1;
  return column > marker && column <= marker + 4 ? column : marker + 1;
}

/** Move the markup inside each player to the attribute its node keeps it in, unaltered. */
function carryMediaMarkup(elements: string): string {
  return elements.replace(RE_MEDIA_ELEMENT, (element, open: string, tag: string, inner: string) =>
    inner.trim() ? `${open} ${MEDIA_INNER_ATTR}="${escapeHtml(inner)}"></${tag}>` : element,
  );
}

/** Whether text in a list item is a block of its own rather than a paragraph. */
function opensBlock(text: string): boolean {
  return (
    matchFenceOpen(text) !== null ||
    isQuoteLine(text) ||
    /^#{1,6}(?:\s|$)/.test(text) ||
    RE_THEMATIC_BREAK.test(text) ||
    Boolean(RE_BULLET_ITEM.exec(text)?.[3] || RE_NUMBERED_ITEM.exec(text)?.[5]) ||
    RE_IMAGE_TAG_LINE.test(text)
  );
}

/**
 * Index of the line that ends the player opening on line `start`, or -1 when
 * there is no whole one there. A lone opening tag that names its file counts
 * as whole; its closing tag is added.
 */
function mediaElementEnd(lines: string[], start: number): number {
  if (!/^\s*<(?:video|audio)\b/i.test(lines[start] ?? '')) return -1;
  for (let end = start; end < lines.length && lines[end].trim() !== ''; end++) {
    if (
      RE_MEDIA_ELEMENTS.test(
        lines
          .slice(start, end + 1)
          .join('\n')
          .trim(),
      )
    )
      return end;
  }
  return RE_MEDIA_OPEN_TAG.test(lines[start].trim()) ? start : -1;
}

/** Render a `<table>`'s inner HTML as GFM table lines, or none when it has no rows. */
function tableToMarkdown(tableContent: string): string[] {
  const rows: { content: string; align: string | null }[][] = [];
  const rowRegex = /<tr[^>]*>(.*?)<\/tr>/gs;
  let rowExec;
  while ((rowExec = rowRegex.exec(tableContent)) !== null) {
    const rowHtml = rowExec[1];
    const cells: { content: string; align: string | null }[] = [];
    const cellRegex = /<(th|td)([^>]*)>(.*?)<\/\1>/gs;
    let cellExec;
    while ((cellExec = cellRegex.exec(rowHtml)) !== null) {
      const attrs = cellExec[2];
      const content = htmlToTableCell(cellExec[3]);
      const alignExec = attrs.match(/text-align:\s*(left|center|right)/);
      cells.push({
        content,
        align: alignExec ? alignExec[1] : null,
      });
    }
    if (cells.length > 0) {
      rows.push(cells);
    }
  }
  if (rows.length === 0) return [];

  // Markdown's header is always the first row, so the editor's first
  // row is the header. Promoting "the first row with th cells" instead
  // reordered tables: a header row moved down keeps its th cells (there
  // is no move-row command), so every save wrote it back on top.
  const [headerRow, ...dataRows] = rows;
  const separators = headerRow.map(({ align }) => {
    if (align === 'center') return ':---:';
    if (align === 'right') return '---:';
    // `parseAlignments` reads `:---` as explicit left and `---` as
    // none; write them back the same way.
    if (align === 'left') return ':---';
    return '---';
  });
  const toRow = (cells: { content: string }[]) =>
    '| ' + cells.map((cell) => cell.content || ' ').join(' | ') + ' |';
  return [toRow(headerRow), `| ${separators.join(' | ')} |`, ...dataRows.map(toRow)];
}

/**
 * Find the tag opened at `start` and return its inner HTML plus the index
 * just past its matching close tag, counting nested opens of the same tag.
 *
 * A lazy `/^<ul>(.*?)<\/ul>/s` cannot do this: it stops at the FIRST
 * `</ul>`, which for any nested list is the INNER list's close tag.
 */
function matchBalancedTag(
  html: string,
  start: number,
  tag: string,
): { inner: string; end: number } | null {
  const re = new RegExp(`<${tag}\\b[^>]*>|</${tag}\\s*>`, 'gi');
  re.lastIndex = start;
  let depth = 0;
  let innerStart = -1;
  let match: RegExpExecArray | null;
  while ((match = re.exec(html)) !== null) {
    if (match[0][1] === '/') {
      depth--;
      if (depth === 0)
        return { inner: html.slice(innerStart, match.index), end: match.index + match[0].length };
      if (depth < 0) return null;
    } else {
      if (depth === 0) {
        if (match.index !== start) return null;
        innerStart = match.index + match[0].length;
      }
      depth++;
    }
  }
  return null;
}

/** Split a list's inner HTML into its top-level `<li>` items (depth-counted). */
function splitTopLevelListItems(inner: string): { attrs: string; inner: string }[] {
  const items: { attrs: string; inner: string }[] = [];
  const re = /<li\b([^>]*)>|<\/li\s*>/gi;
  let depth = 0;
  let itemStart = -1;
  let itemAttrs = '';
  let match: RegExpExecArray | null;
  while ((match = re.exec(inner)) !== null) {
    if (match[0][1] === '/') {
      depth--;
      if (depth === 0 && itemStart >= 0) {
        items.push({ attrs: itemAttrs, inner: inner.slice(itemStart, match.index) });
      }
      if (depth < 0) depth = 0;
    } else {
      if (depth === 0) {
        itemStart = match.index + match[0].length;
        itemAttrs = match[1] ?? '';
      }
      depth++;
    }
  }
  return items;
}

interface ListMarkup {
  ordered: boolean;
  task: boolean;
  inner: string;
  /** First ordinal of an ordered list, and what its author wrote after each one. */
  start: number;
  delimiter: '.' | ')';
}

/** A `<ul>` or `<ol>` from its tag's name and attributes, and the markup inside. */
function readList(tag: string, attrs: string, inner: string): ListMarkup {
  return {
    ordered: tag === 'ol',
    task: /data-type="taskList"/i.test(attrs),
    inner,
    // ProseMirror leaves out a start of 1.
    start: Number(/\bstart="(\d+)"/i.exec(attrs)?.[1] ?? 1),
    delimiter: attrs.includes(`${LIST_DELIMITER_ATTR}=")"`) ? ')' : '.',
  };
}

/** One stretch of a list item: its own text, or a block nested inside it. */
type ItemPart =
  | { kind: 'content'; html: string }
  | { kind: 'list'; list: ListMarkup }
  | { kind: 'table'; inner: string }
  | { kind: 'code' | 'media' | 'block'; html: string };

/**
 * Split an `<li>` into its own content and the blocks nested in it, in the
 * order the author sees them. Tiptap nests every block as a CHILD of the
 * `<li>`, a sibling of the item's `<p>`, so they must be lifted out before the
 * item's text is rendered, or they would be flattened into that text.
 */
function splitItemContent(itemHtml: string): ItemPart[] {
  const parts: ItemPart[] = [];
  let cursor = 0;
  const pushContent = (end: number) => {
    const html = itemHtml.slice(cursor, end);
    if (html.trim()) parts.push({ kind: 'content', html });
  };
  const re = /<(ul|ol|table|blockquote|pre|h[1-6]|video|audio|hr)\b([^>]*)>/gi;
  let match: RegExpExecArray | null;
  while ((match = re.exec(itemHtml)) !== null) {
    const tag = match[1].toLowerCase();
    const matched =
      tag === 'hr'
        ? { inner: '', end: match.index + match[0].length }
        : matchBalancedTag(itemHtml, match.index, tag);
    if (!matched) break;
    pushContent(match.index);
    if (tag === 'ul' || tag === 'ol') {
      parts.push({ kind: 'list', list: readList(tag, match[2] ?? '', matched.inner) });
    } else if (tag === 'table') {
      parts.push({ kind: 'table', inner: matched.inner });
    } else {
      const kind = tag === 'pre' ? 'code' : tag === 'video' || tag === 'audio' ? 'media' : 'block';
      parts.push({ kind, html: itemHtml.slice(match.index, matched.end) });
    }
    cursor = matched.end;
    // Skip past the whole nested block so only TOP-level ones are collected.
    re.lastIndex = matched.end;
  }
  pushContent(itemHtml.length);
  return parts;
}

/**
 * A task item's own content. Tiptap draws the checkbox as a `<label>` and puts
 * the text in the `<div>` after it; neither belongs in the Markdown.
 */
function taskItemBody(itemHtml: string): string {
  const body = itemHtml.replace(/<label\b[^>]*>.*?<\/label>/s, '').trim();
  return /^<div\b[^>]*>(.*)<\/div>$/s.exec(body)?.[1] ?? body;
}

/**
 * Render a `<ul>`/`<ol>` (including task lists) as markdown lines, recursing
 * into nested lists at any depth. An item's further lines are indented to its
 * marker's content column, which is what makes them re-parse as its content.
 *
 * Marker WIDTH follows from the real ordinal, so the indent below is correct
 * for two-digit markers too.
 */
function renderList({ inner, ordered, task, start, delimiter }: ListMarkup): string[] {
  const lines: string[] = [];
  splitTopLevelListItems(inner).forEach((item, idx) => {
    const marker = ordered ? `${start + idx}${delimiter} ` : '- ';
    const indent = ' '.repeat(marker.length);
    // Read checked state from the attribute value only — a bare
    // includes('checked') matches the substring in data-checked="false".
    const checkbox = /data-checked="true"/.test(item.attrs) ? '[x] ' : '[ ] ';
    const [first = '', ...rest] = renderListItem(
      task ? taskItemBody(item.inner) : item.inner,
      task,
    );
    const opening = marker + (task ? checkbox : '') + first;
    // A task with no text yet is written without a trailing space.
    lines.push(task && !first ? opening.trimEnd() : opening);
    lines.push(...rest.map((line) => (line ? indent + line : line)));
  });
  return lines;
}

/**
 * A list item's content as markdown lines, not yet indented. The first line
 * goes beside the marker; it is empty when the item opens with a block, which
 * then starts on the line below.
 */
function renderListItem(html: string, task: boolean): string[] {
  const lines: string[] = [];
  let previous: ItemPart['kind'] | null = null;
  for (const part of splitItemContent(html)) {
    let block: string[];
    if (part.kind === 'content') {
      // Text beside a checkbox is always text; nothing there needs escaping.
      block = renderItemText(part.html, task && previous === null);
    } else if (part.kind === 'list') {
      block = renderList(part.list);
    } else if (part.kind === 'table') {
      block = tableToMarkdown(part.inner);
    } else {
      block = tiptapToMarkdown(part.html).trimEnd().split('\n');
    }
    if (block.length === 0) continue;

    if (previous === null) {
      if (part.kind !== 'content' && part.kind !== 'media') lines.push('');
    } else {
      // A list, or a table or code straight under text, needs nothing between.
      // Elsewhere the block would join the one above it.
      const joins =
        part.kind === 'list' ||
        (previous === 'content' && (part.kind === 'table' || part.kind === 'code'));
      if (!joins) lines.push('');
    }
    lines.push(...block);
    previous = part.kind;
  }
  return lines;
}

/**
 * A list item's own text as markdown lines: a blank line between paragraphs,
 * and two trailing spaces for a `<br>` hard break.
 */
function renderItemText(html: string, besideCheckbox: boolean): string[] {
  const lines: string[] = [];
  const paragraphs = html
    // The editor lifts an image out of its line of text; put them back apart.
    .replace(/(<\/p>|<img\b[^>]*>)\s*(?=<img\b(?![^>]*\bdata-squisq-image-row=))/gi, '$1 ')
    .split(/<\/p>\s*<p\b[^>]*>/i)
    .map((p) => p.replace(/^\s*<p\b[^>]*>/i, '').replace(/<\/p>\s*$/i, ''));
  for (const paragraph of paragraphs) {
    const inline = htmlToInline(paragraph).trim();
    if (!inline) continue;
    const rows = inline.split('\n');
    const plain = besideCheckbox && lines.length === 0 ? rows.splice(0, 1) : [];
    if (lines.length > 0) lines.push('');
    lines.push(...plain, ...rows.map((row) => escapeBlockStarts(row)));
  }
  return lines;
}

/**
 * Line index of the closing `---` of a leading YAML frontmatter block, or -1
 * when the document has none. Mirrors core: a `---` on the FIRST line opens
 * frontmatter that runs to the next `---` line, and core's parser really does
 * read `---\nfoo\n---\nbar` that way (frontmatter + one paragraph).
 */
function findFrontmatterEnd(lines: string[]): number {
  if (lines[0]?.trim() !== '---') return -1;
  for (let i = 1; i < lines.length; i++) {
    if (lines[i].trim() === '---') return i;
  }
  return -1;
}

/**
 * Match a setext heading underline, returning the heading level it implies
 * (`=` → 1, `-` → 2) or null. Per CommonMark the run may be any length —
 * a single `-` counts — and may be indented up to three columns.
 */
function matchSetextUnderline(line: string): 1 | 2 | null {
  const match = /^ {0,3}(=+|-+)[ \t]*$/.exec(line);
  if (!match) return null;
  return match[1][0] === '=' ? 1 : 2;
}

/** A line that is indented far enough (4 columns / one tab) to be code. */
function isIndentedCodeLine(line: string): boolean {
  return /^(?: {4}|\t)/.test(line) && line.trim() !== '';
}

/** Remove the 4-column indent that marks a line as indented code. */
function stripCodeIndent(line: string): string {
  return line.startsWith('\t') ? line.slice(1) : line.slice(4);
}

/**
 * The line without its trailing hard-break marker (two or more spaces, or an
 * unescaped backslash), or null when it ends in neither. `\\` at the end is
 * an escaped backslash, not a break.
 */
function stripHardBreak(line: string): string | null {
  if (/\S {2,}$/.test(line)) return line.replace(/ {2,}$/, '');
  if (line.endsWith('\\') && isEscapedMarkdownCharacter(`${line}x`, line.length)) {
    return line.slice(0, -1);
  }
  return null;
}

/** Lines that open a block of their own rather than continuing a paragraph. */
const RE_BLOCK_START = new RegExp(
  '^ {0,3}(?:#{1,6}(?:\\s|$)|>|[-*+]\\s|\\d+[.)]\\s|```|~~~|\\||<(?:img|video|audio)\\b|={3,}\\s*$|' +
    THEMATIC_BREAK +
    ')',
);
const RE_THEMATIC_BREAK = new RegExp('^' + THEMATIC_BREAK);

/** A bullet or numbered line: its indent, (number, delimiter,) the space after them, its text. */
const RE_BULLET_ITEM = /^([ \t]*)[-*+](?:(\s+)(.*))?$/;
const RE_NUMBERED_ITEM = /^([ \t]*)(\d{1,9})([.)])(?:(\s+)(.*))?$/;
const RE_LIST_MARKER = /^[ \t]*(?:[-*+]|\d+[.)])(?:[ \t]+|$)/;

/** Lines the bridge shows one by one because joining them could undo a block it has no node for. */
const RE_KEEPS_ITS_LINE = /^\s*(?:<[a-z/!?]|\$\$|:::|\||\{\[)/i;

function continuesParagraph(line: string): boolean {
  return line.trim() !== '' && !RE_BLOCK_START.test(line);
}

/**
 * Render a heading line's text as Tiptap heading HTML, peeling off any
 * trailing brace-blocks into data attributes.
 *
 * Shared by the ATX (`# Title`) and setext (`Title` / `---`) branches: the two
 * markdown spellings produce the SAME heading node, so annotation handling
 * must not depend on which one the author used.
 */
function headingToHtml(level: number, rawText: string): string {
  let text = rawText;
  let attrs = '';

  // Peel off trailing brace-blocks in any order: the squisq-native
  // `{[template …]}` annotation and the Pandoc `{#id .class key=value}`
  // attribute block may both appear at the end of the heading line.
  // Loop until neither matches. The matchers are imported from core so
  // this stays in sync with packages/core/src/markdown/convert.ts.
  let templateInner: string | null = null;
  let pandocInner: string | null = null;
  for (let pass = 0; pass < 4; pass++) {
    let matched = false;
    if (templateInner == null) {
      const m = matchTrailingTemplateAnnotation(text);
      if (m) {
        templateInner = m.inner.trim();
        text = text.slice(0, m.index).trimEnd();
        matched = true;
      }
    }
    if (pandocInner == null) {
      const m = matchTrailingPandocAttr(text);
      if (m) {
        pandocInner = m.inner.trim();
        text = text.slice(0, m.index).trimEnd();
        matched = true;
      }
    }
    if (!matched) break;
  }

  if (templateInner != null) {
    // Quote-aware tokenization (shared with the core parser) keeps a
    // quoted value like caption="Beach at sunset" as one token. The
    // tokens are stored raw — quotes included — so tiptapToMarkdown
    // can re-join them into the annotation verbatim.
    const tokens = tokenizeAttrTokens(templateInner);
    if (tokens.length === 0) {
      // Preserve an authored `{[]}` through the editable Tiptap document
      // while keeping the raw marker out of the visible heading text.
      attrs += ' data-template-empty="true"';
    }
    const firstIsParam = tokens.length > 0 && tokens[0].indexOf('=') > 0;
    if (!firstIsParam && tokens[0]) {
      attrs += ` data-template="${escapeHtml(tokens[0])}"`;
    }
    const params = tokens.slice(firstIsParam ? 0 : 1).filter((t) => t.includes('='));
    if (params.length > 0) {
      attrs += ` data-template-params="${escapeHtml(params.join(' '))}"`;
    }
  }
  if (pandocInner != null) {
    attrs += ` data-block-attrs="${escapeHtml(pandocInner)}"`;
  }

  return `<h${level}${attrs}>${inlineToHtml(text)}</h${level}>`;
}

/** Leading-whitespace width of a list line, counting a tab as 4 columns. */
function indentWidth(raw: string): number {
  let width = 0;
  for (const ch of raw) width += ch === '\t' ? 4 : 1;
  return width;
}

function lineIndent(line: string): number {
  return indentWidth(/^[ \t]*/.exec(line)![0]);
}

/** `line` without `columns` of its indent. */
function dedentLine(line: string, columns: number): string {
  const lead = /^[ \t]*/.exec(line)![0];
  return ' '.repeat(Math.max(0, indentWidth(lead) - columns)) + line.slice(lead.length);
}

/** Split a GFM table row into trimmed cell strings (strips outer pipes). */
function parseTableCells(line: string): string[] {
  let inner = line.trim();
  if (inner.startsWith('|')) inner = inner.slice(1);
  if (inner.endsWith('|')) inner = inner.slice(0, -1);
  const cells: string[] = [];
  let cell = '';
  let slashes = 0;
  for (const char of inner) {
    if (char === '|') {
      if (slashes % 2) cell = cell.slice(0, -1) + '|';
      else {
        cells.push(cell.trim());
        cell = '';
      }
    } else cell += char;
    slashes = char === '\\' ? slashes + 1 : 0;
  }
  cells.push(cell.trim());
  return cells;
}

/** Parse a GFM separator line into column alignments. */
function parseAlignments(separatorLine: string): (string | null)[] {
  return parseTableCells(separatorLine).map((cell) => {
    const s = cell.replace(/\s/g, '');
    if (s.startsWith(':') && s.endsWith(':')) return 'center';
    if (s.endsWith(':')) return 'right';
    if (s.startsWith(':')) return 'left';
    return null;
  });
}

/**
 * Encode `<` and `>` inside quoted attribute values. A DOM may write them as
 * they are, and the patterns below take the first `>` for the end of a tag.
 */
function escapeTagAttributes(html: string): string {
  return html.replace(RE_OPENING_TAG, (tag) =>
    tag.replace(/"[^"]*"|'[^']*'/g, (value) => value.replace(/</g, '&lt;').replace(/>/g, '&gt;')),
  );
}

/**
 * Escape whatever would make a line of literal text open a block when it is
 * read back: the editor would hold that block, not a paragraph, if it were
 * one. Table rows are left alone, because the bridge shows some real ones as
 * plain lines, and an escape would undo them.
 */
function escapeBlockStarts(text: string): string {
  return text
    .split('\n')
    .map((line, index) => {
      const lead = /^[ \t]*/.exec(line)![0];
      const body = line.slice(lead.length);
      const fence = matchFenceOpen(body);
      if (fence) {
        const marker = [...fence.marker].map((ch) => `\\${ch}`).join('');
        return lead + marker + body.slice(fence.marker.length);
      }
      if (/^\d+[.)]\s+\S/.test(body)) return lead + body.replace(/[.)]/, '\\$&');
      const opens =
        /^(?:#{1,6}(?:\s|$)|[-+*](?:\s|$)|>)/.test(body) ||
        RE_THEMATIC_BREAK.test(body) ||
        // Under another line, a run of either is a heading's underline.
        (index > 0 && matchSetextUnderline(body) !== null);
      return opens ? `${lead}\\${body}` : line;
    })
    .join('\n');
}

/**
 * Serialize a `<video>` or `<audio>` tag (from the Tiptap atom node's
 * `renderHTML`) back to markdown. We re-emit only the attributes the
 * recorder + the renderer care about, in a stable order, so the
 * round-tripped markdown stays deterministic regardless of how Tiptap
 * decided to order them on its output. The author's markup inside the element
 * goes back as written, and names the file when a `<source>` in it did.
 */
function serializeMediaTag(tag: 'video' | 'audio', attrs: string, children = ''): string {
  const carried = new RegExp(`\\b${MEDIA_INNER_ATTR}="([^"]*)"`).exec(attrs)?.[1];
  const inner = carried === undefined ? children : unescapeHtml(carried);
  const src = /(?:^|\s)src="([^"]*)"/i.exec(attrs)?.[1];
  const nested = nestedSourceOf(inner);
  const named = nested !== null && (src === undefined || unescapeHtml(src) === nested);
  const controls = /\bcontrols\b/i.test(attrs.replace(/"[^"]*"/g, ''));
  const width = /\bwidth="([^"]*)"/i.exec(attrs)?.[1];
  const height = /\bheight="([^"]*)"/i.exec(attrs)?.[1];
  const poster = tag === 'video' ? /\bposter="([^"]*)"/i.exec(attrs)?.[1] : undefined;
  const placement =
    tag === 'video' ? /\bdata-squisq-video-placement="([^"]*)"/i.exec(attrs)?.[1] : undefined;
  const lockToBlock =
    tag === 'video' ? /\bdata-squisq-video-lock-to-block="([^"]*)"/i.exec(attrs)?.[1] : undefined;
  const pipSize =
    tag === 'video' ? /\bdata-squisq-video-pip-size="([^"]*)"/i.exec(attrs)?.[1] : undefined;
  const pipShape =
    tag === 'video' ? /\bdata-squisq-video-pip-shape="([^"]*)"/i.exec(attrs)?.[1] : undefined;
  const pipPosition =
    tag === 'video' ? /\bdata-squisq-video-pip-position="([^"]*)"/i.exec(attrs)?.[1] : undefined;
  const timingPrefix = `data-squisq-${tag}`;
  const startAt = new RegExp(`\\b${timingPrefix}-start-at="([^"]*)"`, 'i').exec(attrs)?.[1];
  const clipStart = new RegExp(`\\b${timingPrefix}-clip-start="([^"]*)"`, 'i').exec(attrs)?.[1];
  const clipEnd = new RegExp(`\\b${timingPrefix}-clip-end="([^"]*)"`, 'i').exec(attrs)?.[1];
  const parts = [named ? `<${tag}` : `<${tag} src="${src ?? ''}"`];
  if (controls) parts.push(' controls');
  if (width) parts.push(` width="${width}"`);
  if (height) parts.push(` height="${height}"`);
  if (poster) parts.push(` poster="${poster}"`);
  if (placement === 'picture-in-picture' || placement === 'overlay') {
    parts.push(` data-squisq-video-placement="${placement}"`);
  }
  if (lockToBlock === 'false') parts.push(' data-squisq-video-lock-to-block="false"');
  if (pipSize === 'small' || pipSize === 'large') {
    parts.push(` data-squisq-video-pip-size="${pipSize}"`);
  }
  if (pipShape === 'square' || pipShape === 'wide') {
    parts.push(` data-squisq-video-pip-shape="${pipShape}"`);
  }
  if (
    pipPosition === 'top-left' ||
    pipPosition === 'top-right' ||
    pipPosition === 'bottom-left' ||
    pipPosition === 'bottom-right'
  ) {
    parts.push(` data-squisq-video-pip-position="${pipPosition}"`);
  }
  if (startAt != null) parts.push(` ${timingPrefix}-start-at="${startAt}"`);
  if (clipStart != null) parts.push(` ${timingPrefix}-clip-start="${clipStart}"`);
  if (clipEnd != null) parts.push(` ${timingPrefix}-clip-end="${clipEnd}"`);
  // Edit recipe attributes, in canonical recipe order, verbatim.
  for (const key of mediaEditKeysFor(tag)) {
    const name = mediaEditHtmlAttribute(tag, key);
    const value = new RegExp(`\\b${name}="([^"]*)"`, 'i').exec(attrs)?.[1];
    if (value != null && value !== '') parts.push(` ${name}="${value}"`);
  }
  parts.push(`>${inner.trim() ? inner : ''}</${tag}>`);
  return parts.join('');
}

const RICH_TABLE_CELL = /^<div data-squisq-table-cell="">([\s\S]*)<\/div>$/;

/** GFM permits HTML in cells. Only our explicit rich-cell envelope enters
 * this path, and the shared sanitizer runs again on untrusted source input.
 * Simple cells retain readable Markdown and the existing <br> convention.
 */
function tableCellToHtml(cell: string): string {
  const rich = RICH_TABLE_CELL.exec(cell);
  return rich
    ? stringifyHtmlNodes(sanitizeHtmlNodes(parseHtmlToNodes(rich[1])))
    : inlineToHtml(cell, { sizedImages: true });
}

/**
 * Convert a table cell without allowing an inline hard break to terminate the
 * physical GFM table row. A normal paragraph can represent `<br>` as two
 * trailing spaces plus a newline, but GFM has no multiline table-cell syntax:
 * that newline makes every remaining cell part of a separate paragraph on the
 * next parse. Inline HTML is portable GFM here and Tiptap understands it on
 * re-entry, so keep the complete row on one line with a literal `<br>`.
 */
function htmlToTableCell(html: string): string {
  if (/<(?:ul|ol|blockquote|h[1-6]|pre|div|video|audio)\b/i.test(html)) {
    // Tiptap regenerates checkbox chrome from taskItem attributes. Keeping
    // its label/input markup would duplicate it on each Write/Source toggle.
    const content = html.replace(/<label\b[^>]*>[\s\S]*?<\/label>/gi, '');
    const safe = stringifyHtmlNodes(sanitizeHtmlNodes(parseHtmlToNodes(content)));
    // A pipe or physical line break would end the GFM cell/row. Entities
    // retain their exact text when the HTML is parsed on re-entry.
    return `<div data-squisq-table-cell="">${safe.replace(/\|/g, '&#124;').replace(/\r/g, '&#13;').replace(/\n/g, '&#10;')}</div>`;
  }
  // A TableCell contains `block+` in ProseMirror, so pressing Enter or
  // pasting multiline spreadsheet text produces sibling `<p>` nodes. Merely
  // stripping those tags fuses their text (`Location: ...Population: ...`).
  // Turn every paragraph boundary into an inline break first; the outer tags
  // are then safe to remove. Empty paragraphs naturally become two adjacent
  // `<br>` tags, preserving blank lines as well.
  const withParagraphBreaks = html
    .replace(/<\/p>\s*<p(?:\s[^>]*)?>/gi, '<br>')
    .replace(/^\s*<p(?:\s[^>]*)?>/i, '')
    .replace(/<\/p>\s*$/i, '');

  return htmlToInline(withParagraphBreaks)
    .replace(/ {2}\n/g, '<br>')
    .replace(/\\*\|/g, (match) => ((match.length - 1) % 2 ? match : `${match.slice(0, -1)}\\|`));
}
