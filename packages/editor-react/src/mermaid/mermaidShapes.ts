/** Mermaid 11.17 flowchart shape catalog used by the structured editor. */

export interface MermaidFlowchartShape {
  id: string;
  label: string;
  category: 'Basic' | 'Process' | 'Data' | 'Documents' | 'Symbols';
  aliases?: readonly string[];
}

/**
 * Every non-asset shape in Mermaid 11.17's expanded flowchart catalog.
 * `icon` and `image` are deliberately excluded: they require additional
 * asset-specific fields and, for icons, a host-registered icon pack.
 */
export const MERMAID_FLOWCHART_SHAPES = [
  { id: 'rect', label: 'Process', category: 'Basic', aliases: ['rectangle', 'proc', 'process'] },
  { id: 'rounded', label: 'Event', category: 'Basic', aliases: ['event'] },
  { id: 'stadium', label: 'Terminal', category: 'Basic', aliases: ['pill', 'terminal'] },
  { id: 'circle', label: 'Circle', category: 'Basic', aliases: ['circ'] },
  { id: 'dbl-circ', label: 'Double circle', category: 'Basic', aliases: ['double-circle'] },
  {
    id: 'diam',
    label: 'Decision',
    category: 'Basic',
    aliases: ['diamond', 'question', 'decision'],
  },
  { id: 'hex', label: 'Preparation', category: 'Basic', aliases: ['hexagon', 'prepare'] },
  { id: 'tri', label: 'Extract', category: 'Basic', aliases: ['triangle', 'extract'] },
  { id: 'odd', label: 'Odd', category: 'Basic' },

  { id: 'notch-rect', label: 'Card', category: 'Process', aliases: ['card', 'notched-rectangle'] },
  { id: 'delay', label: 'Delay', category: 'Process', aliases: ['half-rounded-rectangle'] },
  {
    id: 'div-rect',
    label: 'Divided process',
    category: 'Process',
    aliases: ['div-proc', 'divided-rectangle', 'divided-process'],
  },
  { id: 'fork', label: 'Fork / join', category: 'Process', aliases: ['join'] },
  {
    id: 'lin-rect',
    label: 'Lined process',
    category: 'Process',
    aliases: ['lin-proc', 'lined-rectangle', 'lined-process', 'shaded-process'],
  },
  {
    id: 'st-rect',
    label: 'Multi-process',
    category: 'Process',
    aliases: ['processes', 'procs', 'stacked-rectangle'],
  },
  {
    id: 'fr-rect',
    label: 'Subprocess',
    category: 'Process',
    aliases: ['subprocess', 'subproc', 'framed-rectangle', 'subroutine'],
  },
  {
    id: 'tag-rect',
    label: 'Tagged process',
    category: 'Process',
    aliases: ['tag-proc', 'tagged-rectangle', 'tagged-process'],
  },

  { id: 'lean-r', label: 'Input / output', category: 'Data', aliases: ['in-out', 'lean-right'] },
  { id: 'lean-l', label: 'Output / input', category: 'Data', aliases: ['out-in', 'lean-left'] },
  { id: 'datastore', label: 'Data store', category: 'Data', aliases: ['data-store'] },
  { id: 'cyl', label: 'Database', category: 'Data', aliases: ['database', 'db', 'cylinder'] },
  {
    id: 'h-cyl',
    label: 'Direct access storage',
    category: 'Data',
    aliases: ['das', 'horizontal-cylinder'],
  },
  { id: 'lin-cyl', label: 'Disk storage', category: 'Data', aliases: ['disk', 'lined-cylinder'] },
  {
    id: 'bow-rect',
    label: 'Stored data',
    category: 'Data',
    aliases: ['stored-data', 'bow-tie-rectangle'],
  },
  {
    id: 'win-pane',
    label: 'Internal storage',
    category: 'Data',
    aliases: ['window-pane', 'internal-storage'],
  },
  { id: 'bucket', label: 'Bucket', category: 'Data' },

  { id: 'doc', label: 'Document', category: 'Documents', aliases: ['document'] },
  {
    id: 'docs',
    label: 'Multi-document',
    category: 'Documents',
    aliases: ['documents', 'st-doc', 'stacked-document'],
  },
  { id: 'lin-doc', label: 'Lined document', category: 'Documents', aliases: ['lined-document'] },
  { id: 'tag-doc', label: 'Tagged document', category: 'Documents', aliases: ['tagged-document'] },
  { id: 'flag', label: 'Paper tape', category: 'Documents', aliases: ['paper-tape'] },
  { id: 'folder', label: 'Folder', category: 'Documents', aliases: ['directory'] },

  { id: 'bang', label: 'Bang', category: 'Symbols' },
  { id: 'cloud', label: 'Cloud', category: 'Symbols' },
  { id: 'hourglass', label: 'Collate', category: 'Symbols', aliases: ['collate'] },
  {
    id: 'bolt',
    label: 'Communication link',
    category: 'Symbols',
    aliases: ['com-link', 'lightning-bolt'],
  },
  { id: 'brace', label: 'Comment left', category: 'Symbols', aliases: ['comment', 'brace-l'] },
  { id: 'brace-r', label: 'Comment right', category: 'Symbols' },
  { id: 'braces', label: 'Comment both', category: 'Symbols' },
  {
    id: 'curv-trap',
    label: 'Display',
    category: 'Symbols',
    aliases: ['display', 'curved-trapezoid'],
  },
  {
    id: 'notch-pent',
    label: 'Loop limit',
    category: 'Symbols',
    aliases: ['loop-limit', 'notched-pentagon'],
  },
  {
    id: 'flip-tri',
    label: 'Manual file',
    category: 'Symbols',
    aliases: ['manual-file', 'flipped-triangle'],
  },
  {
    id: 'sl-rect',
    label: 'Manual input',
    category: 'Symbols',
    aliases: ['manual-input', 'sloped-rectangle'],
  },
  {
    id: 'trap-t',
    label: 'Manual operation',
    category: 'Symbols',
    aliases: ['manual', 'trapezoid-top', 'inv-trapezoid'],
  },
  {
    id: 'trap-b',
    label: 'Priority action',
    category: 'Symbols',
    aliases: ['priority', 'trapezoid-bottom', 'trapezoid'],
  },
  { id: 'f-circ', label: 'Junction', category: 'Symbols', aliases: ['junction', 'filled-circle'] },
  { id: 'sm-circ', label: 'Start', category: 'Symbols', aliases: ['start', 'small-circle'] },
  { id: 'fr-circ', label: 'Stop', category: 'Symbols', aliases: ['stop', 'framed-circle'] },
  {
    id: 'cross-circ',
    label: 'Summary',
    category: 'Symbols',
    aliases: ['summary', 'crossed-circle'],
  },
  { id: 'text', label: 'Text block', category: 'Symbols' },
  { id: 'person', label: 'Person', category: 'Symbols' },
  { id: 'console', label: 'Console', category: 'Symbols' },
  { id: 'browser', label: 'Browser', category: 'Symbols' },
] as const satisfies readonly MermaidFlowchartShape[];

export type MermaidFlowchartShapeId = (typeof MERMAID_FLOWCHART_SHAPES)[number]['id'];

const SHAPE_IDS = new Set<string>(MERMAID_FLOWCHART_SHAPES.map((shape) => shape.id));

const LEGACY_SHAPE_IDS: Readonly<Record<string, MermaidFlowchartShapeId>> = {
  square: 'rect',
  round: 'rounded',
  subroutine: 'fr-rect',
  cylinder: 'cyl',
  doublecircle: 'dbl-circ',
  trapezoid: 'trap-b',
  inv_trapezoid: 'trap-t',
  lean_right: 'lean-r',
  lean_left: 'lean-l',
};

export function isMermaidFlowchartShapeId(value: string): value is MermaidFlowchartShapeId {
  return SHAPE_IDS.has(value);
}

/** The catalog id for an id, alias, or legacy parser name, or null when the catalog has none. */
export function findMermaidFlowchartShape(value: string): MermaidFlowchartShapeId | null {
  if (isMermaidFlowchartShapeId(value)) return value;
  const legacy = LEGACY_SHAPE_IDS[value];
  if (legacy) return legacy;
  for (const shape of MERMAID_FLOWCHART_SHAPES) {
    if ('aliases' in shape && (shape.aliases as readonly string[]).includes(value)) return shape.id;
  }
  return null;
}

/** Normalize legacy parser names and documented aliases to the general-syntax id. */
export function normalizeMermaidFlowchartShape(
  value: string | null | undefined,
): MermaidFlowchartShapeId {
  return (value && findMermaidFlowchartShape(value)) || 'rect';
}
