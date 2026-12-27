/** Browser-only, lazy Mermaid renderer shared by all complex-diagram widgets. */

import type { RenderResult } from 'mermaid';
import type { Theme } from '@bendyline/squisq/schemas';
import { buildMermaidThemeCss, buildMermaidThemeVariables } from '@bendyline/squisq/schemas';
import { DEFAULT_THEME } from '@bendyline/squisq/doc';
import { withMermaidLabelWrapping } from '@bendyline/squisq-react';
import type {
  MermaidEditableEdge,
  MermaidEditableModel,
  MermaidEditableNode,
  MermaidFlowchartDirection,
} from './mermaidModel';
import { decodeMermaidLabel } from './mermaidEntities';
import { findMermaidFlowchartShape } from './mermaidShapes';
import { inspectMermaidSourceAdapter } from './mermaidSourceAdapters';

let mermaidPromise: Promise<typeof import('mermaid').default> | null = null;

const MERMAID_BASE_CONFIG = {
  startOnLoad: false,
  securityLevel: 'strict' as const,
  suppressErrorRendering: true,
  deterministicIds: false,
  logLevel: 'error' as const,
  // Mermaid 12 changed how it draws by default: the ELK layout, the "neo" look,
  // nodes at least 120 wide and labels wrapped at 120. These are Mermaid 11's
  // settings, so a document keeps the drawing it had. Its own `config:` still
  // decides. A mind map needs its layout named, because `layout` replaces it.
  layout: 'dagre',
  look: 'classic' as const,
  flowchart: { wrappingWidth: 200, minNodeWidth: 0 },
  state: { wrappingWidth: 200, minNodeWidth: 0 },
  mindmap: { layout: 'cose-bilkent' },
};

interface MermaidQueueHost {
  __squisqMermaidWorkQueue?: Promise<void>;
}

function enqueueMermaidWork<T>(run: () => Promise<T>): Promise<T> {
  // Mermaid shares mutable diagram databases across imports. The React
  // rendition package uses this same global queue so an editor widget cannot
  // inspect while Page or Slideshow is rendering (or vice versa).
  const host = globalThis as typeof globalThis & MermaidQueueHost;
  const previous = host.__squisqMermaidWorkQueue ?? Promise.resolve();
  const result = previous.then(run, run);
  host.__squisqMermaidWorkQueue = result.then(
    () => undefined,
    () => undefined,
  );
  return result;
}

interface FlowVertexLike {
  id?: unknown;
  domId?: unknown;
  text?: unknown;
  type?: unknown;
  classes?: unknown;
}

interface FlowEdgeLike {
  id?: unknown;
  start?: unknown;
  end?: unknown;
  text?: unknown;
  type?: unknown;
  stroke?: unknown;
  isUserDefinedId?: unknown;
}

interface FlowDbLike {
  getVertices?: () => Map<string, FlowVertexLike>;
  getEdges?: () => FlowEdgeLike[];
  getDirection?: () => string | undefined;
}

export interface MermaidRenderResult extends Pick<RenderResult, 'svg' | 'diagramType'> {
  /** Present for flowcharts and for every grammar {@link inspectMermaidSourceAdapter} reads. */
  model?: MermaidEditableModel;
}

async function loadMermaid(): Promise<typeof import('mermaid').default> {
  if (!mermaidPromise) {
    mermaidPromise = import('mermaid')
      .then(({ default: mermaid }) => mermaid)
      .catch((error: unknown) => {
        // A transient chunk-load failure should not poison every diagram for
        // the rest of the editor session.
        mermaidPromise = null;
        throw error;
      });
  }
  return mermaidPromise;
}

/**
 * Render through Mermaid's public API so all diagram types supported by the
 * pinned Mermaid release share the same path. The caller owns insertion of
 * the returned SVG; interactive `bindFunctions` are intentionally not run in
 * the editor, preventing authored links/callbacks from hijacking editing.
 */
export async function renderMermaidDiagram(
  id: string,
  source: string,
  container?: Element,
  theme: Theme = DEFAULT_THEME,
): Promise<MermaidRenderResult> {
  const run = async (): Promise<MermaidRenderResult> => {
    const mermaid = await loadMermaid();
    mermaid.initialize({
      ...MERMAID_BASE_CONFIG,
      theme: 'base',
      themeVariables: buildMermaidThemeVariables(theme),
      themeCSS: buildMermaidThemeCss(theme),
    });
    const model = await inspectMermaidSourceWith(mermaid, source);
    const { svg, diagramType } = await withMermaidLabelWrapping(() =>
      mermaid.render(id, source, container),
    );
    return model ? { svg, diagramType, model } : { svg, diagramType };
  };
  // `getDiagramFromText` and `render` share Mermaid diagram databases. Keep
  // each inspect+render pair together when several widgets mount at once.
  return enqueueMermaidWork(run);
}

/** Outcome of {@link validateMermaidSource}. */
export type MermaidValidationResult =
  { ok: true; diagramType: string } | { ok: false; message: string };

/**
 * Check that Mermaid can parse `source`, without rendering or measuring
 * anything. Runs on the shared work queue like rendering, since parsing uses
 * the same diagram databases. `message` is Mermaid's own error, trimmed.
 */
export function validateMermaidSource(source: string): Promise<MermaidValidationResult> {
  return enqueueMermaidWork(async (): Promise<MermaidValidationResult> => {
    const mermaid = await loadMermaid();
    mermaid.initialize({ ...MERMAID_BASE_CONFIG, theme: 'base' });
    try {
      const parsed = await mermaid.parse(source);
      if (!parsed) return { ok: false, message: 'Mermaid could not read this source.' };
      return { ok: true, diagramType: parsed.diagramType };
    } catch (error) {
      return { ok: false, message: mermaidErrorMessage(error) };
    }
  });
}

/** The editable nodes, edges and texts of a source, or null when its grammar is edited as text. */
export function inspectMermaidSource(source: string): Promise<MermaidEditableModel | null> {
  return enqueueMermaidWork(async () => {
    const mermaid = await loadMermaid();
    mermaid.initialize({
      ...MERMAID_BASE_CONFIG,
      theme: 'base',
      themeVariables: buildMermaidThemeVariables(DEFAULT_THEME),
    });
    return inspectMermaidSourceWith(mermaid, source);
  });
}

async function inspectMermaidSourceWith(
  mermaid: typeof import('mermaid').default,
  source: string,
): Promise<MermaidEditableModel | null> {
  const getDiagramFromText = mermaid.mermaidAPI?.getDiagramFromText;
  if (typeof getDiagramFromText !== 'function') return null;
  try {
    const diagram = await getDiagramFromText(source);
    if (diagram.type !== 'flowchart' && diagram.type !== 'flowchart-v2') {
      return inspectMermaidSourceAdapter(source);
    }
    const db = diagram.db as FlowDbLike;
    if (typeof db.getVertices !== 'function' || typeof db.getEdges !== 'function') return null;

    const nodes: MermaidEditableNode[] = [];
    for (const [fallbackId, vertex] of db.getVertices()) {
      const nodeId = typeof vertex.id === 'string' ? vertex.id : fallbackId;
      if (!nodeId) continue;
      const type = typeof vertex.type === 'string' ? vertex.type : 'rect';
      const shape = findMermaidFlowchartShape(type);
      nodes.push({
        id: nodeId,
        domId: typeof vertex.domId === 'string' ? vertex.domId : nodeId,
        label: typeof vertex.text === 'string' ? decodeMermaidLabel(vertex.text) : nodeId,
        shape: shape ?? 'rect',
        classes: Array.isArray(vertex.classes)
          ? vertex.classes.filter((value): value is string => typeof value === 'string')
          : [],
        // A shape newer than the catalog is written back under its own name.
        ...(shape ? {} : { origin: { authoredShape: type } }),
      });
    }

    const edges: MermaidEditableEdge[] = db
      .getEdges()
      .map((edge, index) => ({
        id: typeof edge.id === 'string' ? edge.id : `edge-${index}`,
        source: typeof edge.start === 'string' ? edge.start : '',
        target: typeof edge.end === 'string' ? edge.end : '',
        label: typeof edge.text === 'string' ? decodeMermaidLabel(edge.text) : '',
        ...(typeof edge.type === 'string' ? { type: edge.type } : {}),
        ...(typeof edge.stroke === 'string' ? { stroke: edge.stroke } : {}),
        ...(typeof edge.isUserDefinedId === 'boolean'
          ? { userDefinedId: edge.isUserDefinedId }
          : {}),
      }))
      .filter((edge) => edge.source && edge.target);

    const rawDirection = db.getDirection?.();
    const direction: MermaidFlowchartDirection =
      rawDirection === 'TB' ||
      rawDirection === 'TD' ||
      rawDirection === 'BT' ||
      rawDirection === 'RL' ||
      rawDirection === 'LR'
        ? rawDirection
        : 'TB';
    return { kind: 'flowchart', direction, nodes, edges };
  } catch {
    // Rendering still owns the user-facing syntax error. Inspection is an
    // optional enhancement and must never prevent full Mermaid rendering.
    return null;
  }
}

export function mermaidErrorMessage(error: unknown): string {
  const raw = error instanceof Error ? error.message : String(error);
  const message = raw
    .split(/\r?\n/)
    .map((line) => line.trimEnd())
    .filter(Boolean)
    .slice(0, 8)
    .join('\n');
  return message || 'Unknown Mermaid rendering error.';
}
