import type { Editor as TiptapEditor } from '@tiptap/core';
import { Fragment } from '@tiptap/pm/model';
import { TextSelection, type EditorState, type Transaction } from '@tiptap/pm/state';
import {
  DEFAULT_MERMAID_DIAGRAM_TYPE,
  mermaidDiagramMarkdown,
} from '../mermaid/mermaidDiagramTypes';
import { CODE_SNIPPET_FOCUS_INSERTED_META } from '../codeSnippet/codeSnippetFocus';
import { tiptapBlockInsertion } from '../blockInsertion';
import { headingDepthForInsertion } from '../sourceEdits';
import { PAGE_BREAK_MARKDOWN } from '../pageBreak/PageBreakExtension';
import { createTrailingParagraph } from '../trailingParagraph';
import { tableContent } from './tiptapToolbar';

// ─── Scene-block inserts (diagram / drawing / layout) ───

/**
 * A freshly-inserted layout starts with one centered text layer so the
 * canvas isn't a blank surface. Each layer is a readable child sub-block
 * (`### {#id} {[type …]}`); a text layer's content is its markdown body.
 * Coordinates are absolute within the 1920×1080 scene viewport
 * (`SceneBlockWidget`). See `scene/commands/layoutCommands.ts`. No color:
 * un-styled text takes the theme's ink, where a fixed dark slate vanished on
 * every dark theme's slides.
 */
const LAYOUT_STARTER_TEXT_PARAMS =
  'x=360 y=380 width=1200 height=320 fontSize=64 fontWeight=bold align=center valign=middle';
/** Multi-line markdown for a new layout (raw / code views). */
export const LAYOUT_STARTER_MARKDOWN = `\n## Layout {[layout]}\n\n### {#text-1} {[text ${LAYOUT_STARTER_TEXT_PARAMS}]}\n\nLayout\n`;

/**
 * Starter art for a new diagram — diagrams are authored as ASCII-art code
 * fences (the fence is the source of truth; `AsciiDiagramExtension` mounts
 * the interactive canvas over it). This exact art is the codec's own
 * canonical rendering of a two-node flow, so it re-parses and re-renders
 * byte-stably. The leading rows/columns are deliberate: ASCII has no
 * separate canvas-origin metadata, so this persisted gutter gives the first
 * node real grid space to move north/west. Without it, content-fit makes the
 * node look centered while its authored coordinate is still (0, 0), and a
 * drag into the apparent margin clamps straight back to that corner.
 */
const DIAGRAM_STARTER_ART = [
  '',
  '',
  '        ┌─────────┐',
  '        │  Start  │',
  '        └────┬────┘',
  '             │',
  '             ▼',
  '        ┌────┴────┐',
  '        │  Next   │',
  '        └─────────┘',
].join('\n');
/**
 * Fenced form for raw / code views — tagged with the explicit `diagram`
 * language so the block's identity survives markdown ↔ Tiptap round-trips.
 */
export const DIAGRAM_STARTER_MARKDOWN = '\n```diagram\n' + DIAGRAM_STARTER_ART + '\n```\n';

/** Insert a starter ASCII-diagram code fence after the current top-level block. */
export function insertAsciiDiagramBlock(editor: TiptapEditor): void {
  insertFenceBlock(editor, DIAGRAM_STARTER_ART, 'diagram');
}

/** Default source for callers that invoke the legacy single-click action. */
const MERMAID_STARTER_ART = DEFAULT_MERMAID_DIAGRAM_TYPE.starter;
export const MERMAID_STARTER_MARKDOWN = mermaidDiagramMarkdown(MERMAID_STARTER_ART);

/** Insert a Mermaid fence that MermaidDiagramExtension turns into the complex canvas. */
export function insertMermaidDiagramBlock(
  editor: TiptapEditor,
  source = MERMAID_STARTER_ART,
): void {
  insertFenceBlock(editor, source, 'mermaid');
}

/**
 * Starter art for a new file tree — an ASCII tree fence (the fence is the
 * source of truth; `TreeViewExtension` mounts the interactive outline).
 */
const TREE_STARTER_ART = ['src/', '├── index.ts', '└── utils/', '    └── helpers.ts'].join('\n');
export const TREE_STARTER_MARKDOWN = '\n```tree\n' + TREE_STARTER_ART + '\n```\n';

/** Insert a starter ASCII tree code fence after the current top-level block. */
export function insertTreeBlock(editor: TiptapEditor): void {
  insertFenceBlock(editor, TREE_STARTER_ART, 'tree');
}

/** Starter multi-event rail for the authored timeline view. */
const TIMELINE_STARTER_ART =
  'Milestones: ● Start {#start} ─────● Review {#review} ─────● Ship {#ship} ───►';
export const TIMELINE_STARTER_MARKDOWN = '\n```timeline\n' + TIMELINE_STARTER_ART + '\n```\n';

/** Insert a starter ASCII timeline code fence after the current top-level block. */
export function insertTimelineBlock(editor: TiptapEditor): void {
  insertFenceBlock(editor, TIMELINE_STARTER_ART, 'timeline');
}

export interface InsertFenceBlockOptions {
  /** Ask the ordinary-code-fence widget to focus its Monaco model at the body end. */
  focusInsertedCodeSnippet?: boolean;
}

/**
 * Insert a code fence after the current top-level block. `lang` tags the
 * fence's `language` attribute — pass the explicit authored-view tag so its
 * identity round-trips through markdown and Tiptap.
 */
export function insertFenceBlock(
  editor: TiptapEditor,
  art: string,
  lang?: string,
  options: InsertFenceBlockOptions = {},
): void {
  editor
    .chain()
    .focus()
    .command(({ tr, state, dispatch }) => {
      const codeBlockType = state.schema.nodes.codeBlock;
      if (!codeBlockType) return false;
      const attrs = lang ? { language: lang } : null;
      const block = codeBlockType.create(attrs, state.schema.text(art));
      // After the caret's top-level block — or before a drawing/layout the
      // caret sits in, so the fence never lands among its child headings.
      const insertPos = tiptapBlockInsertion(state, 'afterBlock').pos;
      // An empty line the author made for the block becomes the block,
      // rather than staying behind as a blank line above it.
      const empty = emptyLineBefore(state, insertPos);
      if (dispatch) {
        if (empty) tr.replaceWith(empty.from, insertPos, block);
        else tr.insert(insertPos, block);
        const blockPos = empty ? empty.from : insertPos;
        if (options.focusInsertedCodeSnippet) {
          tr.setMeta(CODE_SNIPPET_FOCUS_INSERTED_META, blockPos);
        } else {
          // Most fences draw a widget over hidden source text; leave the
          // caret on the line below it so typing carries on after the block.
          placeCaretAfterBlock(tr, blockPos + block.nodeSize);
        }
      }
      return true;
    })
    .run();
}

/** Start a new page after the current top-level block, with the caret on the line below. */
export function insertPageBreak(editor: TiptapEditor): void {
  editor
    .chain()
    .focus()
    .command(({ tr, state, dispatch }) => {
      const { paragraph } = state.schema.nodes;
      if (!paragraph) return false;
      const block = paragraph.create(null, state.schema.text(PAGE_BREAK_MARKDOWN));
      const insertPos = tiptapBlockInsertion(state, 'afterBlock').pos;
      const empty = emptyLineBefore(state, insertPos);
      if (dispatch) {
        const from = empty?.from ?? insertPos;
        tr.replaceWith(from, insertPos, block);
        placeCaretAfterBlock(tr, from + block.nodeSize);
      }
      return true;
    })
    .run();
}

/**
 * The empty top-level paragraph holding the caret, when it is the block a
 * new block would be inserted straight after (`insertPos`).
 */
function emptyLineBefore(state: EditorState, insertPos: number): { from: number } | null {
  const { $from, empty } = state.selection;
  if (!empty || $from.depth !== 1) return null;
  const line = $from.parent;
  if (line.type.name !== 'paragraph' || line.content.size > 0) return null;
  const from = $from.before(1);
  return from + line.nodeSize === insertPos ? { from } : null;
}

/** Blocks a table would land inside of, rather than next to, at the caret. */
const TABLE_HOSTS = new Set(['listItem', 'taskItem', 'tableCell', 'tableHeader']);

/** Whether the caret is in a list item or a table cell, at any depth. */
function caretInTableHost(state: EditorState): boolean {
  const { $from } = state.selection;
  for (let depth = $from.depth; depth > 0; depth--) {
    if (TABLE_HOSTS.has($from.node(depth).type.name)) return true;
  }
  return false;
}

/**
 * The empty last item of a top-level list holding the caret: the bullet that
 * pressing Enter leaves behind before the author reaches for Insert. The whole
 * list, when that item is all it has.
 */
function emptyLastItem(state: EditorState): { from: number; to: number } | null {
  const { $from, empty } = state.selection;
  if (!empty || $from.depth !== 3) return null;
  const list = $from.node(1);
  const item = $from.node(2);
  const isItem = item.type.name === 'listItem' || item.type.name === 'taskItem';
  // The line's own size: a wiki link or an icon has no `textContent`.
  if (!isItem || $from.parent.content.size > 0 || item.childCount !== 1) return null;
  if ($from.index(1) !== list.childCount - 1) return null;
  const depth = list.childCount === 1 ? 1 : 2;
  return { from: $from.before(depth), to: $from.after(depth) };
}

/**
 * Insert an empty 3×3 table with a header row, caret in its first cell. At the
 * caret, except in a list item or a table cell: there it goes after the whole
 * list or table, where every other Insert command puts its block. Nested in a
 * cell it could not be written as Markdown at all.
 */
export function insertEmptyTable(editor: TiptapEditor): void {
  if (!caretInTableHost(editor.state)) {
    editor.chain().focus().insertTable({ rows: 3, cols: 3, withHeaderRow: true }).run();
    return;
  }
  editor
    .chain()
    .focus()
    .command(({ tr, state, dispatch }) => {
      const table = state.schema.nodeFromJSON(tableContent(Array(3).fill(['', '', ''])));
      const { pos } = tiptapBlockInsertion(state, 'afterBlock');
      const unused = emptyLastItem(state);
      if (dispatch) {
        tr.insert(pos, table);
        if (unused) tr.delete(unused.from, unused.to);
        // Past the table, its first row and that row's first cell.
        const firstCell = tr.mapping.map(pos, -1) + 3;
        tr.setSelection(TextSelection.near(tr.doc.resolve(firstCell))).scrollIntoView();
      }
      return true;
    })
    .run();
}

/**
 * Put the caret at the start of the paragraph after `pos`, creating an
 * empty one when the next block is not a paragraph (or there is none).
 */
function placeCaretAfterBlock(tr: Transaction, pos: number): void {
  const schema = tr.doc.type.schema;
  const paragraph = schema.nodes.paragraph;
  if (!paragraph) return;
  const next = tr.doc.nodeAt(pos);
  if (!next || next.type !== paragraph) {
    // At the end of the document this is the trailing line the editor keeps
    // anyway, and like it is not saved until typed in.
    const line = next ? paragraph.create() : createTrailingParagraph(schema);
    if (!line) return;
    tr.insert(pos, line);
  }
  tr.setSelection(TextSelection.create(tr.doc, pos + 1)).scrollIntoView();
}

/**
 * Select a freshly inserted heading's text, so the first keystroke names the
 * block instead of being prepended to its placeholder title.
 */
function selectInsertedHeading(tr: Transaction, headingPos: number): void {
  const heading = tr.doc.nodeAt(headingPos);
  const from = headingPos + 1;
  const to = from + (heading?.content.size ?? 0);
  tr.setSelection(TextSelection.create(tr.doc, from, to)).scrollIntoView();
}

/**
 * Insert a chart starter: a `{[barChart]}`-style annotated heading plus a
 * sample GFM table as one fragment, at the end of the caret's section. The
 * table is the chart's data — editing it re-renders the chart. If the
 * schema has no table nodes (a host without the table extension), the
 * heading still inserts alone and the chart renders its content fallback
 * until the author adds a table.
 */
export function insertChartBlock(
  editor: TiptapEditor,
  opts: {
    template: string;
    headingText: string;
    table: { headers: readonly string[]; rows: readonly (readonly string[])[] };
  },
): void {
  editor
    .chain()
    .focus()
    .command(({ tr, state, dispatch }) => {
      const { heading, paragraph, table, tableRow, tableHeader, tableCell } = state.schema.nodes;
      if (!heading) return false;
      // A chart heading owns everything up to the next heading, so it goes at
      // the end of the caret's section rather than splitting it.
      const { pos: insertPos, ...context } = tiptapBlockInsertion(state, 'sectionEnd');
      const level = headingDepthForInsertion(context) ?? 2;
      const headingNode = heading.create(
        { level, dataTemplate: opts.template },
        state.schema.text(opts.headingText),
      );
      const nodes = [headingNode];
      if (paragraph && table && tableRow && tableHeader && tableCell) {
        const cell = (type: typeof tableCell, text: string) =>
          type.create(null, paragraph.create(null, text ? state.schema.text(text) : undefined));
        const headerRow = tableRow.create(
          null,
          Fragment.fromArray(opts.table.headers.map((h) => cell(tableHeader, h))),
        );
        const bodyRows = opts.table.rows.map((row) =>
          tableRow.create(null, Fragment.fromArray(row.map((c) => cell(tableCell, c)))),
        );
        nodes.push(table.create(null, Fragment.fromArray([headerRow, ...bodyRows])));
      }
      if (dispatch) {
        tr.insert(insertPos, Fragment.fromArray(nodes));
        selectInsertedHeading(tr, insertPos);
      }
      return true;
    })
    .run();
}

/**
 * Insert a block-level heading carrying a Scene template (`drawing` /
 * `layout`) at the top level, at the end of the caret's section. Going
 * through a command (rather than `insertContent` at the caret)
 * keeps the heading from being coerced into inline text when the caret is
 * nested inside a list item or other block. `SceneBlockExtension` then
 * mounts the editable canvas right below it.
 */
export function insertTemplateHeading(
  editor: TiptapEditor,
  opts: { template: string; text: string },
): void {
  editor
    .chain()
    .focus()
    .command(({ tr, state, dispatch }) => {
      const headingType = state.schema.nodes.heading;
      if (!headingType) return false;
      // Scene templates consume the headings under them: insert at the end
      // of the caret's section, deep enough to nest and shallow enough that
      // the next heading closes the new block.
      const { pos: insertPos, ...context } = tiptapBlockInsertion(state, 'sectionEnd');
      const heading = headingType.create(
        {
          level: headingDepthForInsertion(context, { childLevels: 1 }) ?? 2,
          dataTemplate: opts.template,
        },
        state.schema.text(opts.text),
      );
      if (dispatch) {
        tr.insert(insertPos, heading);
        selectInsertedHeading(tr, insertPos);
      }
      return true;
    })
    .run();
}

/**
 * Insert a `{[layout]}` block seeded with one text layer. The layer is a
 * child sub-block heading (`### {#text-1} {[text …]}`) whose markdown body
 * ("Layout") is the text content — the readable counterpart to the old
 * base64 `layers=` blob. The parent + child + body go in as one fragment so
 * the layout widget mounts with the seed already present.
 */
export function insertLayoutBlock(editor: TiptapEditor): void {
  editor
    .chain()
    .focus()
    .command(({ tr, state, dispatch }) => {
      const headingType = state.schema.nodes.heading;
      const paragraphType = state.schema.nodes.paragraph;
      if (!headingType || !paragraphType) return false;
      const { pos: insertPos, ...context } = tiptapBlockInsertion(state, 'sectionEnd');
      const level = headingDepthForInsertion(context, { childLevels: 1 }) ?? 2;
      const parent = headingType.create(
        { level, dataTemplate: 'layout' },
        state.schema.text('Layout'),
      );
      const child = headingType.create({
        level: level + 1,
        dataTemplate: 'text',
        dataTemplateParams: LAYOUT_STARTER_TEXT_PARAMS,
        dataBlockAttrs: '#text-1',
      });
      const body = paragraphType.create(null, state.schema.text('Layout'));
      if (dispatch) {
        tr.insert(insertPos, Fragment.fromArray([parent, child, body]));
        selectInsertedHeading(tr, insertPos);
      }
      return true;
    })
    .run();
}
