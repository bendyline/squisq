/**
 * sourceActions
 *
 * What a toolbar action does in the Source view: it types the Markdown for
 * the action. With text selected, an inline action wraps it and a block
 * action prefixes each selected line; with none, the action inserts
 * placeholder text and puts the caret where the author fills it in. A new block
 * (chart, diagram, layout) never takes the place of selected text.
 *
 * Link is the exception: it opens the link dialog rather than typing, so
 * {@link applySourceAction} returns what the dialog should open with and the
 * toolbar, which owns the dialog, opens it.
 *
 * Plain functions over Monaco's editor (types only: no runtime import).
 */

import type { IPosition, IRange, editor as MonacoEditor } from 'monaco-editor';
import { alertMarkerLine, type MarkdownAlertKind } from '@bendyline/squisq/markdown';
import { escapeLinkLabel, formatLinkDestination } from '../markdownDestination';
import { splitLinkDestination } from '../markdownLinks';
import { chartStarterMarkdown, DEFAULT_CHART_TYPE } from '../chart/chartTypes';
import { sourceWikiLink, type WikiLinkEdit } from '../wikiLinkEditing';
import {
  DIAGRAM_STARTER_MARKDOWN,
  LAYOUT_STARTER_MARKDOWN,
  MERMAID_STARTER_MARKDOWN,
  TIMELINE_STARTER_MARKDOWN,
  TREE_STARTER_MARKDOWN,
} from './sceneBlockInserts';
import { TASK_LIST_MARKDOWN } from './toolbarButtons';
import { insertSourceFootnote } from '../footnotes/insertFootnote';
import { PAGE_BREAK_MARKDOWN } from '../pageBreak/PageBreakExtension';
import { blockInsertionPoint, joinBlockAt } from '../sourceEdits';

/** What the link dialog opens with when Link is chosen in the Source view. */
export interface SourceLinkRequest {
  mode: 'insert' | 'update';
  /** A `[[wiki link]]` under the caret, edited in place. */
  wiki?: WikiLinkEdit;
  wikiSource?: string;
  wikiModel?: MonacoEditor.ITextModel;
  initialText: string;
  initialUrl: string;
  /** The title of the link being edited, which the dialog does not show. */
  title?: string;
  /** The `[text](url)` under the caret to replace; null uses the selection. */
  rawRange: IRange | null;
}

/** An inline link in one line of source: its text, then its destination and title. */
const SOURCE_LINK_RE =
  /\[((?:\\.|[^[\]\\]|\[[^[\]]*\])*)\]\((<[^<>]*>[^)]*|(?:\\.|[^()\\]|\([^()]*\))*)\)/g;

/** Whether every bracket in `text` that is not escaped has its partner. */
function bracketsBalance(text: string): boolean {
  let depth = 0;
  for (const [token] of text.matchAll(/\\.|[[\]]/g)) {
    if (token === '[') depth++;
    else if (token === ']' && --depth < 0) return false;
  }
  return depth === 0;
}

/**
 * `[text](url "title")` for the Source view. `text` is Markdown the author
 * wrote, so it is escaped only when its brackets would break the link.
 */
export function sourceLinkMarkdown(text: string, url: string, title?: string): string {
  const label = bracketsBalance(text) ? text : escapeLinkLabel(text);
  const suffix = title ? ` "${title.replace(/[\\"]/g, '\\$&')}"` : '';
  return `[${label}](${formatLinkDestination(url)}${suffix})`;
}

/** An alert as Markdown, on lines of its own, saying `text`. */
export function alertMarkdown(kind: MarkdownAlertKind, text = 'Text'): string {
  const lines = [alertMarkerLine(kind), ...text.replace(/[\r\n]+$/, '').split(/\r?\n/)];
  return `\n${lines.map((line) => (line ? `> ${line}` : '>')).join('\n')}\n`;
}

/** Type an alert at the Monaco selection, around the selected text when there is some. */
export function insertSourceAlert(
  monacoEditor: MonacoEditor.ICodeEditor,
  kind: MarkdownAlertKind,
): void {
  const selection = monacoEditor.getSelection();
  const model = monacoEditor.getModel();
  if (!selection || !model) return;
  const selected = model.getValueInRange(selection);
  const markdown = alertMarkdown(kind, selected || undefined);
  const { startLineNumber, endLineNumber, endColumn } = selection;
  // Text right under a quote still belongs to it, so what follows on the line
  // is kept out of the alert by a blank line.
  const rest = model.getLineContent(endLineNumber).slice(endColumn - 1);
  monacoEditor.executeEdits('toolbar-alert', [
    { range: selection, text: rest.trim() ? `${markdown}\n` : markdown },
  ]);
  // Select the placeholder, so typing replaces it; otherwise end on the
  // alert's last line. Counted in lines: a CRLF file has longer offsets.
  const lineNumber = startLineNumber + markdown.split('\n').length - 2;
  const column = model.getLineMaxColumn(lineNumber);
  monacoEditor.setSelection({
    startLineNumber: lineNumber,
    startColumn: selected ? column : '> '.length + 1,
    endLineNumber: lineNumber,
    endColumn: column,
  });
  monacoEditor.revealPositionInCenterIfOutsideViewport({ lineNumber, column });
  monacoEditor.focus();
}

/**
 * Insert a new block's Markdown at the caret, as one undoable edit, and put the
 * caret under it. Selected text is kept: the block goes after the one the
 * selection ends in, where the Write view puts it.
 */
export function insertSourceBlock(monacoEditor: MonacoEditor.ICodeEditor, markdown: string): void {
  const selection = monacoEditor.getSelection();
  const model = monacoEditor.getModel();
  if (!selection || !model) return;
  const { endLineNumber, endColumn } = selection;
  let range: IRange = selection;
  let text = markdown;
  if (selection.isEmpty()) {
    // A blank line keeps the rest of the line out of the block: a chart's data
    // table would take it as a row.
    if (
      model
        .getLineContent(endLineNumber)
        .slice(endColumn - 1)
        .trim()
    )
      text += '\n';
  } else {
    const source = model.getValue();
    const lastSelected = model.getOffsetAt({ lineNumber: endLineNumber, column: endColumn }) - 1;
    const { offset } = blockInsertionPoint(source, lastSelected, 'afterBlock');
    const edit = joinBlockAt(source, offset, markdown);
    const from = model.getPositionAt(edit.start);
    const to = model.getPositionAt(edit.end);
    range = {
      startLineNumber: from.lineNumber,
      startColumn: from.column,
      endLineNumber: to.lineNumber,
      endColumn: to.column,
    };
    text = edit.text;
  }
  monacoEditor.executeEdits('toolbar', [{ range, text }]);
  // Counted in lines: a CRLF file has longer offsets.
  const caret = {
    lineNumber: range.startLineNumber + text.trimEnd().split('\n').length,
    column: 1,
  };
  monacoEditor.setPosition(caret);
  monacoEditor.revealPositionInCenterIfOutsideViewport(caret);
  monacoEditor.focus();
}

/**
 * Where typing `text` at `start` leaves the caret. Counted in lines: a CRLF
 * file has longer offsets.
 */
export function positionAfter(start: IPosition, text: string): IPosition {
  const lines = text.split('\n');
  const last = lines[lines.length - 1]!.length;
  return lines.length === 1
    ? { lineNumber: start.lineNumber, column: start.column + last }
    : { lineNumber: start.lineNumber + lines.length - 1, column: last + 1 };
}

/**
 * Apply toolbar action `id` at the Monaco selection as one undoable edit.
 * Returns the link dialog's request for Link, which edits nothing itself.
 */
export function applySourceAction(
  monacoEditor: MonacoEditor.ICodeEditor,
  id: string,
): SourceLinkRequest | null {
  const selection = monacoEditor.getSelection();
  const model = monacoEditor.getModel();
  if (!selection || !model) return null;

  const selectedText = model.getValueInRange(selection);
  const hasSelection = selectedText.length > 0;

  let replacement = '';
  let newCursorOffset = 0; // offset from start of replacement to place cursor

  // Inline wrapping: wrap selection or insert placeholder
  const wrapInline = (before: string, after: string, placeholder: string) => {
    if (hasSelection) {
      replacement = before + selectedText + after;
    } else {
      replacement = before + placeholder + after;
      // Select the placeholder text after insertion
      newCursorOffset = before.length;
    }
  };

  // Block-level: prefix each selected line, or insert a new block
  const prefixLines = (prefix: string, placeholder: string) => {
    if (hasSelection) {
      replacement = selectedText
        .split('\n')
        .map((line: string) => prefix + line)
        .join('\n');
    } else {
      replacement = prefix + placeholder;
      newCursorOffset = prefix.length;
    }
  };

  switch (id) {
    case 'bold':
      wrapInline('**', '**', 'bold text');
      break;
    case 'italic':
      wrapInline('*', '*', 'italic text');
      break;
    case 'strikethrough':
      wrapInline('~~', '~~', 'strikethrough');
      break;
    // Markdown has no delimiter for vertical alignment — the source form
    // is inline HTML, which core's parser folds back into a real node.
    case 'superscript':
      wrapInline('<sup>', '</sup>', '1');
      break;
    case 'subscript':
      wrapInline('<sub>', '</sub>', '2');
      break;
    case 'code':
      wrapInline('`', '`', 'code');
      break;
    case 'h1':
      prefixLines('# ', 'Heading 1');
      break;
    case 'h2':
      prefixLines('## ', 'Heading 2');
      break;
    case 'h3':
      prefixLines('### ', 'Heading 3');
      break;
    case 'h4':
      prefixLines('#### ', 'Heading 4');
      break;
    case 'h5':
      prefixLines('##### ', 'Heading 5');
      break;
    case 'h6':
      prefixLines('###### ', 'Heading 6');
      break;
    case 'quote':
      prefixLines('> ', 'Quote');
      break;
    case 'ul':
      prefixLines('- ', 'Item');
      break;
    case 'ol':
      prefixLines('1. ', 'Item');
      break;
    case 'codeblock': {
      const inner = hasSelection ? selectedText : 'code';
      replacement = '```\n' + inner + '\n```';
      if (!hasSelection) newCursorOffset = 4; // after ```\n
      break;
    }
    case 'hr': {
      replacement = '\n---\n';
      break;
    }
    case 'link': {
      const source = model.getValue();
      const startOffset = model.getOffsetAt(selection.getStartPosition());
      const wiki = sourceWikiLink(source, startOffset + (selection.isEmpty() ? 0 : 1));
      if (wiki) {
        const start = model.getPositionAt(wiki.from);
        const end = model.getPositionAt(wiki.to);
        return {
          mode: 'update',
          wiki,
          wikiSource: source,
          wikiModel: model,
          initialText: wiki.label ?? '',
          initialUrl: wiki.target,
          rawRange: {
            startLineNumber: start.lineNumber,
            startColumn: start.column,
            endLineNumber: end.lineNumber,
            endColumn: end.column,
          },
        };
      }
      // Open the LinkDialog instead of inserting literal text. If the
      // cursor sits inside an existing `[text](url)` on this line,
      // prefill from it and replace the whole match on confirm.
      const lineNumber = selection.startLineNumber;
      const lineText = model.getLineContent(lineNumber);
      const cursorCol = selection.startColumn;
      let existing: { text: string; url: string; title: string | null; range: IRange } | null =
        null;
      for (const match of lineText.matchAll(SOURCE_LINK_RE)) {
        const startCol = (match.index ?? 0) + 1; // 1-based
        const endCol = startCol + match[0].length;
        if (cursorCol >= startCol && cursorCol <= endCol) {
          existing = {
            text: match[1]!,
            ...splitLinkDestination(match[2]!),
            range: {
              startLineNumber: lineNumber,
              startColumn: startCol,
              endLineNumber: lineNumber,
              endColumn: endCol,
            },
          };
          break;
        }
      }
      // No edit here — the dialog applies its own on confirm.
      return {
        mode: existing ? 'update' : 'insert',
        initialText: existing ? existing.text : hasSelection ? selectedText : '',
        initialUrl: existing ? existing.url : '',
        title: existing?.title ?? undefined,
        rawRange: existing ? existing.range : null,
      };
    }
    case 'table': {
      const tpl =
        '| Header 1 | Header 2 | Header 3 |\n| --- | --- | --- |\n| Cell | Cell | Cell |\n| Cell | Cell | Cell |';
      replacement = '\n' + tpl + '\n';
      newCursorOffset = 3; // after \n|
      break;
    }
    case 'tasklist': {
      replacement = `\n${TASK_LIST_MARKDOWN}\n`;
      newCursorOffset = replacement.length;
      break;
    }
    // New blocks share their starters with the document that has no Monaco
    // editor yet.
    case 'chart':
    case 'diagram':
    case 'complexdiagram':
    case 'tree':
    case 'timeline':
    case 'drawing':
    case 'layout':
    case 'pageBreak':
      insertSourceBlock(monacoEditor, appendedSourceMarkdown(id));
      return null;
    case 'footnote':
      insertSourceFootnote(monacoEditor);
      return null;
  }

  // Apply the edit via Monaco's executeEdits for proper undo support
  const range = selection;
  monacoEditor.executeEdits('toolbar', [{ range, text: replacement }]);

  // If no selection, move the cursor to the command's preferred edit point.
  if (!hasSelection && newCursorOffset > 0) {
    const caret = positionAfter(range.getStartPosition(), replacement.slice(0, newCursorOffset));
    monacoEditor.setPosition(caret);
    monacoEditor.revealPositionInCenterIfOutsideViewport(caret);
  }

  monacoEditor.focus();
  return null;
}

/**
 * The Markdown appended to the document for action `id` when the Source view
 * has no Monaco editor to type into; empty when the action has none.
 */
export function appendedSourceMarkdown(id: string): string {
  const level = Number(/^h([1-6])$/.exec(id)?.[1] ?? 0);
  if (level) return `\n${'#'.repeat(level)} Heading ${level}\n`;
  switch (id) {
    case 'bold':
      return '**bold text**';
    case 'italic':
      return '*italic text*';
    case 'strikethrough':
      return '~~strikethrough~~';
    case 'superscript':
      return '<sup>1</sup>';
    case 'subscript':
      return '<sub>2</sub>';
    case 'code':
      return '`code`';
    case 'quote':
      return '\n> Quote\n';
    case 'ul':
      return '\n- Item\n';
    case 'ol':
      return '\n1. Item\n';
    case 'codeblock':
      return '\n```\ncode\n```\n';
    case 'hr':
      return '\n---\n';
    case 'link':
      return '[link text](url)';
    case 'table':
      return '\n| Header 1 | Header 2 | Header 3 |\n| --- | --- | --- |\n| Cell | Cell | Cell |\n| Cell | Cell | Cell |\n';
    case 'tasklist':
      return `\n${TASK_LIST_MARKDOWN}\n`;
    case 'chart':
      return chartStarterMarkdown(DEFAULT_CHART_TYPE);
    case 'diagram':
      return DIAGRAM_STARTER_MARKDOWN;
    case 'complexdiagram':
      return MERMAID_STARTER_MARKDOWN;
    case 'tree':
      return TREE_STARTER_MARKDOWN;
    case 'timeline':
      return TIMELINE_STARTER_MARKDOWN;
    case 'drawing':
      return '\n## Drawing {[drawing]}\n';
    case 'layout':
      return LAYOUT_STARTER_MARKDOWN;
    case 'footnote':
      return '[^1]\n\n[^1]: Note\n';
    case 'pageBreak':
      return `\n${PAGE_BREAK_MARKDOWN}\n`;
    default:
      return '';
  }
}
