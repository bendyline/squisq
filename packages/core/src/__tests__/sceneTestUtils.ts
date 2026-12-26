import { parseMarkdown } from '../markdown/parse.js';
import { createTemplateContext } from '../schemas/BlockTemplates.js';
import type { Block } from '../schemas/Doc.js';
import { DEFAULT_THEME } from '../schemas/themeLibrary.js';
import { VIEWPORT_PRESETS } from '../schemas/Viewport.js';

export function makeBlock(overrides: Partial<Block> & { id: string }): Block {
  return { startTime: 0, duration: 0, audioSegment: 0, ...overrides };
}

/** A drawing's child: `template` is the shape, and its geometry is in the overrides. */
export function shape(
  id: string,
  template: string,
  templateOverrides: Record<string, string> = {},
  extra: Partial<Block> = {},
): Block {
  return makeBlock({ id, template, templateOverrides, ...extra });
}

/** A layout's child, with an optional Markdown body. */
export function child(
  id: string,
  template: string,
  overrides: Record<string, string> = {},
  bodyMd = '',
): Block {
  return shape(id, template, overrides, bodyMd ? { contents: parseMarkdown(bodyMd).children } : {});
}

/** The context of a landscape slide that holds `children`. */
export function ctxWith(children: Block[]) {
  const ctx = createTemplateContext(DEFAULT_THEME, 0, 1, VIEWPORT_PRESETS.landscape);
  ctx.children = children;
  return ctx;
}
