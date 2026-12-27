/**
 * Where a layer of the image editor is, and what moving it changes.
 *
 * Reads positions the way core's `imageEdit/export.ts` draws them into the
 * file: percentages and anchors resolved, a missing size filling the canvas.
 */

import { shapePath } from '@bendyline/squisq/doc';
import type { ImageEditCanvas, ImageEditLayer } from '@bendyline/squisq/schemas';
import type { CanvasRect } from './state.js';

function resolveValue(value: number | string | undefined, base: number): number {
  if (value === undefined) return base;
  if (typeof value === 'number') return value;
  const number = parseFloat(value) || 0;
  return value.endsWith('%') ? (number / 100) * base : number;
}

/** The layer's `position` in canvas pixels. A line drawn leftwards or upwards has a negative size. */
export function resolvePosition(layer: ImageEditLayer, canvas: ImageEditCanvas): CanvasRect {
  const { x, y, width: w, height: h, anchor = 'top-left' } = layer.position;
  const width = resolveValue(w, canvas.width);
  const height = resolveValue(h, canvas.height);
  const left = anchor === 'center' ? width / 2 : anchor.endsWith('right') ? width : 0;
  const top = anchor === 'center' ? height / 2 : anchor.startsWith('bottom') ? height : 0;
  return {
    x: resolveValue(x, canvas.width) - left,
    y: resolveValue(y, canvas.height) - top,
    width,
    height,
  };
}

const PATH_TOKEN = /[a-z]|[-+]?(?:\d+\.?\d*|\.\d+)(?:e[-+]?\d+)?/gi;
const isCommand = (token: string) => /^[a-z]$/i.test(token);

/**
 * The commands and coordinates of a path that is drawn where its `d` says,
 * whatever its `position` is: an arrow. Null for every other layer, and for a
 * path with commands that do not take absolute x,y pairs.
 */
function ownPath(layer: ImageEditLayer): string[] | null {
  if (layer.type !== 'path') return null;
  const { d, shapeKind } = layer.content;
  if (shapeKind && shapePath(shapeKind, 0, 0, 1, 1)) return null;
  const tokens = d.match(PATH_TOKEN) ?? [];
  if (tokens.some((token) => isCommand(token) && !/[MLCSQTZ]/.test(token))) return null;
  return tokens.length > 2 ? tokens : null;
}

/** The area a layer covers, with a width and height of zero or more. */
export function layerBox(layer: ImageEditLayer, canvas: ImageEditCanvas): CanvasRect {
  const numbers = ownPath(layer)
    ?.filter((token) => !isCommand(token))
    .map(Number);
  if (numbers) {
    const xs = numbers.filter((_, i) => i % 2 === 0);
    const ys = numbers.filter((_, i) => i % 2 === 1);
    const x = Math.min(...xs);
    const y = Math.min(...ys);
    return { x, y, width: Math.max(...xs) - x, height: Math.max(...ys) - y };
  }
  const { x, y, width, height } = resolvePosition(layer, canvas);
  return {
    x: Math.min(x, x + width),
    y: Math.min(y, y + height),
    width: Math.abs(width),
    height: Math.abs(height),
  };
}

/** The change that makes a layer cover `box`. A line and an arrow keep their direction. */
export function moveLayerTo(
  layer: ImageEditLayer,
  canvas: ImageEditCanvas,
  box: CanvasRect,
): Partial<ImageEditLayer> {
  const tokens = ownPath(layer);
  if (tokens) {
    const from = layerBox(layer, canvas);
    let i = 0;
    const d = tokens.map((token) => {
      if (isCommand(token)) return token;
      const [at, size] = i % 2 === 0 ? (['x', 'width'] as const) : (['y', 'height'] as const);
      const isStart = i++ < 2;
      // A level or upright arrow has no height or width to scale: its end moves.
      const share = from[size] ? (Number(token) - from[at]) / from[size] : isStart ? 0 : 1;
      return box[at] + share * box[size];
    });
    return {
      position: box,
      content: { ...layer.content, d: d.join(' ') },
    } as Partial<ImageEditLayer>;
  }
  const isLine = layer.type === 'shape' && layer.content.shape === 'line';
  const { width, height } = resolvePosition(layer, canvas);
  const leftwards = isLine && width < 0;
  const upwards = isLine && height < 0;
  return {
    position: {
      x: leftwards ? box.x + box.width : box.x,
      y: upwards ? box.y + box.height : box.y,
      width: leftwards ? -box.width : box.width,
      height: upwards ? -box.height : box.height,
    },
  };
}
