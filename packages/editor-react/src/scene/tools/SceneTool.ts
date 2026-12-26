/**
 * SceneTool — the contract every editing mode (select, connect, draw,
 * shape, text) implements. A tool is plain data + handlers, not a React
 * component, so adapters can compose toolsets without reaching into JSX.
 *
 * The Scene component owns event binding, pan/zoom, and selection state;
 * tools receive a `SceneToolContext` with helpers for hit-testing,
 * coordinate conversion, and command dispatch.
 */

import type { JSX } from 'react';
import type { SceneCommand } from '../commands/SceneCommand';
import type { HitTestable } from '../hooks/useSceneHitTest';
import type { SceneTransform } from '../hooks/useScenePanZoom';

/** Mutable gesture storage owned by one Scene instance. */
export interface SceneInteractionState {
  selectDrag?: unknown;
  connect?: unknown;
}

export interface SceneToolContext {
  /** Gesture state private to the owning Scene instance. */
  interaction: SceneInteractionState;
  /** Current pan/zoom transform. */
  transform: SceneTransform;
  /** Currently selected layer ids. */
  selection: ReadonlySet<string>;
  /** Hit-testable bounding boxes for every layer (precomputed by Scene). */
  hitItems: readonly HitTestable[];
  /** Convert a screen-pixel point (relative to the Scene root) → viewport units. */
  screenToViewport: (sx: number, sy: number) => { x: number; y: number };
  /** Convert a viewport-unit point → screen-pixel point. */
  viewportToScreen: (vx: number, vy: number) => { x: number; y: number };
  /** Topmost layer id at the given viewport-unit point, or null. */
  hit: (point: { x: number; y: number }) => string | null;
  /** Replace selection. */
  setSelection: (ids: Iterable<string>) => void;
  /** Dispatch a SceneCommand to the host adapter. */
  dispatch: (cmd: SceneCommand) => void;
  /** Optional setter for the active tool id (a tool that adds one thing hands back to Select). */
  setActiveTool?: (id: string) => void;
  /**
   * Open the shared inline text editor for the given hit layer id (the host
   * must supply a `textEditing` config). Used by SelectTool's double-click.
   */
  beginTextEdit?: (hitLayerId: string) => void;
}

export interface SceneTool {
  /** Stable id, e.g. `'select'`, `'connect'`. */
  id: string;
  /** Human-readable label for the toolbar. */
  label: string;
  /** CSS cursor while the tool is active. */
  cursor: string;
  /** Optional keyboard accelerator (single-character, lowercase). */
  shortcut?: string;
  /** Hide resize handles on selected layers while this tool is active. */
  hideSelectionHandles?: boolean;
  onPointerDown?(e: React.PointerEvent, ctx: SceneToolContext): void;
  onPointerMove?(e: React.PointerEvent, ctx: SceneToolContext): void;
  onPointerUp?(e: React.PointerEvent, ctx: SceneToolContext): void;
  /** The system took the pointer: drop a gesture the tool keeps itself (not in `ctx.interaction`). */
  onPointerCancel?(): void;
  onDoubleClick?(e: React.MouseEvent, ctx: SceneToolContext): void;
  onKeyDown?(e: KeyboardEvent, ctx: SceneToolContext): void;
  /**
   * Optional overlay rendered above the scene (e.g. marquee box, in-flight
   * connection preview, drag ghost). Returned JSX is appended into the
   * Scene's overlay SVG layer.
   */
  renderOverlay?(ctx: SceneToolContext): JSX.Element | null;
}
