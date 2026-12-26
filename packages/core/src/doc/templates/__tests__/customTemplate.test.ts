/**
 * makeCustomTemplateFn — verifies a CustomTemplateDefinition expands
 * correctly via the standard template function signature.
 */

import { describe, it, expect } from 'vitest';
import { makeCustomTemplateFn } from '../customTemplate';
import type { CustomTemplateDefinition } from '../../../schemas/CustomTemplates.js';
import type { Block, TextLayer } from '../../../schemas/Doc.js';
import type { RawLayersInput, TemplateContext } from '../../../schemas/BlockTemplates.js';
import { createTemplateContext } from '../../../schemas/BlockTemplates.js';
import { DEFAULT_THEME } from '../../../schemas/themeLibrary.js';
import { VIEWPORT_PRESETS } from '../../../schemas/Viewport.js';

function defn(layers: TextLayer[]): CustomTemplateDefinition {
  return {
    name: 'hero',
    label: 'Hero',
    viewport: { width: 1920, height: 1080 },
    layers,
  };
}

function makeContext(block: Block): TemplateContext {
  const ctx = createTemplateContext(DEFAULT_THEME, 0, 1, VIEWPORT_PRESETS.landscape);
  ctx.block = block;
  return ctx;
}

function makeBlock(overrides: Partial<Block> = {}): Block {
  return {
    id: 'b',
    startTime: 0,
    duration: 1,
    audioSegment: 0,
    title: 'Welcome',
    template: 'hero',
    ...overrides,
  };
}

function makeInput(): RawLayersInput {
  return {
    id: 'b',
    template: 'layout',
    duration: 1,
    audioSegment: 0,
  };
}

describe('makeCustomTemplateFn', () => {
  it('substitutes the block title into a layer carrying {title}', () => {
    const fn = makeCustomTemplateFn(
      defn([
        {
          id: 't',
          type: 'text',
          position: { x: '10%', y: '20%', width: '80%', height: '15%' },
          content: { text: 'Hello, {title}!', style: { fontSize: 48, color: '#000' } },
        },
      ]),
    );
    const ctx = makeContext(makeBlock({ title: 'World' }));
    const layers = fn(makeInput(), ctx);
    expect(layers).toHaveLength(1);
    expect((layers[0] as TextLayer).content.text).toBe('Hello, World!');
  });

  it('resolves {attr:key} from the input block when context.block is missing', () => {
    const fn = makeCustomTemplateFn(
      defn([
        {
          id: 't',
          type: 'text',
          position: { x: '0%', y: '0%', width: '100%', height: '10%' },
          content: { text: '{attr:role}', style: { fontSize: 24, color: '#000' } },
        },
      ]),
    );
    const ctx = createTemplateContext(DEFAULT_THEME, 0, 1, VIEWPORT_PRESETS.landscape);
    const input = { ...makeInput(), templateOverrides: { role: 'lead' } } as RawLayersInput;
    const layers = fn(input, ctx);
    expect((layers[0] as TextLayer).content.text).toBe('lead');
  });
});
