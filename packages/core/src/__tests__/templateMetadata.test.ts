import { describe, it, expect } from 'vitest';
import { templateRegistry, TEMPLATE_METADATA } from '../doc/templates/index';
import { coerceTemplateParams, lintTemplateParams } from '../doc/templates/inputDescriptors';
import { isShapeName } from '../doc/templates/drawingLayout';
import { hasTemplate } from '../doc/templates/index';
import { TEMPLATE_ALIASES, resolveTemplateName } from '../doc/templates/templateNames';
import { createTemplateContext, resolveColorScheme } from '../doc/index';
import { DEFAULT_THEME } from '../schemas/themeLibrary';

describe('TEMPLATE_METADATA', () => {
  it('stays exactly 1:1 with templateRegistry (same ids)', () => {
    const registryIds = Object.keys(templateRegistry).sort();
    const metadataIds = Object.keys(TEMPLATE_METADATA).sort();
    // If this fails, a template was added to the registry without metadata
    // (or vice versa). Add the missing entry — the editor's TemplatePicker
    // renders its gallery from TEMPLATE_METADATA, so a registry-only template
    // would never appear in the picker.
    expect(metadataIds).toEqual(registryIds);
  });

  it('every entry has a non-empty label and description', () => {
    for (const [id, meta] of Object.entries(TEMPLATE_METADATA)) {
      expect(meta.label, `label for "${id}"`).toBeTruthy();
      expect(meta.description, `description for "${id}"`).toBeTruthy();
    }
  });
});

describe('names every object inherits', () => {
  it.each(['constructor', 'toString', 'valueOf'])(
    '%s is an unknown name like any other',
    (name) => {
      expect(resolveTemplateName(name)).toBe(name);
      expect(hasTemplate(name)).toBe(false);
      expect(isShapeName(name)).toBe(false);
      expect(coerceTemplateParams(name, { x: '1' }).input).toEqual({ x: '1' });
      expect(lintTemplateParams(name, { x: '1' })).toEqual([]);
      const context = createTemplateContext(DEFAULT_THEME, 0, 1);
      expect(resolveColorScheme(context, name)).toBe(resolveColorScheme(context, 'nonesuch'));
    },
  );
});

describe('TEMPLATE_ALIASES', () => {
  it('every alias target resolves to a real registry entry', () => {
    // A typo'd alias target would otherwise fall through resolveTemplateName's
    // `?? name` fallback and silently resolve to a non-existent template.
    for (const [alias, target] of Object.entries(TEMPLATE_ALIASES)) {
      expect(target in templateRegistry, `alias "${alias}" → "${target}"`).toBe(true);
    }
  });
});
