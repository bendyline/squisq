/**
 * The toolbar's formatting buttons and the Insert menu's entries, by id, for a
 * host that offers only some of them (`EditorShellProps.editingTools`).
 */

export const EDITING_TOOLS = [
  'bold',
  'italic',
  'strikethrough',
  'ul',
  'ol',
  'h1',
  'h2',
  'h3',
  'h4',
  'h5',
  'h6',
  'quote',
  'code',
  'superscript',
  'subscript',
  'hr',
  'link',
  'table',
  'footnote',
  'pageBreak',
  'tasklist',
  'alert',
  'chart',
  'diagram',
  'complexdiagram',
  'tree',
  'timeline',
  'drawing',
  'layout',
  'image',
  'file',
  'video',
  'emoji',
  'codeblock',
] as const;
export type EditingTool = (typeof EDITING_TOOLS)[number];

/** Only for a host that asks: most documents are never printed page by page. */
const ON_REQUEST: ReadonlySet<EditingTool> = new Set(['footnote', 'pageBreak']);

/** What an editor offers when its host names no tools. */
export const DEFAULT_EDITING_TOOLS: readonly EditingTool[] = EDITING_TOOLS.filter(
  (tool) => !ON_REQUEST.has(tool),
);
