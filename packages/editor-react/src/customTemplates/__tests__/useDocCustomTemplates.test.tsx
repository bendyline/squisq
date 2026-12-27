/**
 * useDocCustomTemplates + useDocCustomThemes — a save, a delete or a copy
 * starts from the live Markdown source and changes only its own definition.
 */

import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { act, cleanup, renderHook } from '@testing-library/react';
import type { ReactNode } from 'react';
import {
  readCustomTemplatesFromFrontmatter,
  readCustomThemesFromFrontmatter,
} from '@bendyline/squisq/doc';
import { compileTheme, type CustomTemplateDefinition } from '@bendyline/squisq/schemas';
import { parseMarkdown, stringifyMarkdown } from '@bendyline/squisq/markdown';
import { EditorProvider, useEditorContext } from '../../EditorContext';
import { CustomThemeProvider, useCustomThemes, useDocCustomThemes } from '../../customThemes';
import { CustomTemplateProvider, useCustomTemplates } from '../CustomTemplateContext';
import { useDocCustomTemplates } from '../useDocCustomTemplates';

/** A stored layout, in the compact form, whose one layer has the given type. */
const stored = (label: string, type = 'text') => ({
  lb: label,
  ly: [
    {
      id: 'a',
      ty: type,
      po: { x: '0%', y: '0%', wd: '50%' },
      ct: { tx: '{title}', sy: { fz: 40, cl: '#fff' } },
    },
  ],
});

const layout = (name: string, label = name): CustomTemplateDefinition => ({
  name,
  label,
  viewport: { width: 1920, height: 1080 },
  layers: [
    {
      id: 'a',
      type: 'text',
      position: { x: '0%', y: '0%', width: '50%' },
      content: { text: '{title}', style: { fontSize: 40, color: '#fff' } },
    },
  ],
});

const withTemplates = (json: string) =>
  `---\ntitle: T\nsquisq-custom-templates: ${json}\nauthor: Ada\n---\n\n# Hi {[alpha]}\n\nBody.\n`;
const withThemes = (json: string) =>
  `---\ntitle: T\nsquisq-custom-themes: ${json}\nauthor: Ada\n---\n\n# Hi\n`;

function Providers({ children }: { children: ReactNode }) {
  const templates = useDocCustomTemplates();
  const themes = useDocCustomThemes();
  return (
    <CustomTemplateProvider {...templates}>
      <CustomThemeProvider {...themes}>{children}</CustomThemeProvider>
    </CustomTemplateProvider>
  );
}

function open(markdown: string) {
  const { result } = renderHook(
    () => ({
      editor: useEditorContext(),
      templates: useCustomTemplates()!,
      themes: useCustomThemes()!,
    }),
    {
      wrapper: ({ children }: { children: ReactNode }) => (
        <EditorProvider initialMarkdown={markdown}>
          <Providers>{children}</Providers>
        </EditorProvider>
      ),
    },
  );
  return {
    result,
    source: () => result.current.editor.markdownSource,
    /** The value stored under a key, as the JSON object it is. */
    payload: (key: string) =>
      JSON.parse(
        String(parseMarkdown(result.current.editor.markdownSource).frontmatter?.[key]),
      ) as Record<string, unknown>,
  };
}

const TEMPLATES = 'squisq-custom-templates';
const THEMES = 'squisq-custom-themes';

describe('custom layouts in the document', () => {
  beforeEach(() => window.localStorage.clear());
  afterEach(cleanup);

  it('keeps layouts saved since the last parse', () => {
    const doc = open(withTemplates(JSON.stringify({ alpha: stored('Alpha') })));
    act(() => doc.result.current.templates.upsertDocTemplate(layout('gamma')));
    act(() => doc.result.current.templates.upsertDocTemplate(layout('delta')));
    expect(Object.keys(doc.payload(TEMPLATES))).toEqual(['alpha', 'gamma', 'delta']);
  });

  it('keeps an unreadable layout when another is added, edited or removed', () => {
    const typo = stored('Beta', 'txt');
    const doc = open(withTemplates(JSON.stringify({ alpha: stored('Alpha'), beta: typo })));

    act(() => doc.result.current.templates.upsertDocTemplate(layout('gamma')));
    expect(doc.payload(TEMPLATES)).toEqual({
      alpha: stored('Alpha'),
      beta: typo,
      gamma: stored('gamma'),
    });

    act(() => doc.result.current.templates.upsertDocTemplate(layout('alpha', 'Renamed')));
    expect(doc.payload(TEMPLATES).alpha).toEqual(stored('Renamed'));
    expect(doc.payload(TEMPLATES).beta).toEqual(typo);

    act(() => doc.result.current.templates.removeDocTemplate('alpha'));
    act(() => doc.result.current.templates.removeDocTemplate('gamma'));
    expect(doc.payload(TEMPLATES)).toEqual({ beta: typo });
  });

  it('keeps the whole text of a value that is not JSON', () => {
    const comma = `${JSON.stringify({ alpha: stored('Alpha') }).slice(0, -1)},}`;
    const doc = open(withTemplates(comma));
    act(() => doc.result.current.templates.upsertDocTemplate(layout('gamma')));
    expect(doc.payload(TEMPLATES)).toEqual({ unreadable: comma, gamma: stored('gamma') });
  });

  it('keeps JSON spread over several lines without a block scalar', () => {
    const lines = '{\n  "alpha": { "lb": "Alpha", "ly": [] }\n  }';
    const doc = open(withTemplates(lines));
    act(() => doc.result.current.templates.upsertDocTemplate(layout('gamma')));
    expect(doc.payload(TEMPLATES)).toEqual({
      alpha: { lb: 'Alpha', ly: [] },
      gamma: stored('gamma'),
    });
    expect(doc.source()).toContain('\nauthor: Ada\n---\n\n# Hi {[alpha]}\n\nBody.\n');
  });

  it('gives a new layout its own name when an unreadable one already uses it', () => {
    const typo = stored('Beta', 'txt');
    const doc = open(withTemplates(JSON.stringify({ beta: typo })));
    act(() => doc.result.current.templates.upsertDocTemplate(layout('beta')));
    expect(doc.payload(TEMPLATES)).toEqual({ 'beta-2': typo, beta: stored('beta') });
  });

  it('leaves the source alone when nothing changes', () => {
    const legacy = btoa(JSON.stringify([layout('alpha')]));
    const doc = open(withTemplates(legacy));
    act(() => doc.result.current.templates.upsertDocTemplate(layout('alpha')));
    expect(doc.source()).toBe(withTemplates(legacy));
  });

  it('still reads and migrates the base64 form', () => {
    const doc = open(withTemplates(btoa(JSON.stringify([layout('alpha')]))));
    expect(doc.result.current.templates.docTemplates.map((t) => t.name)).toEqual(['alpha']);
    act(() => doc.result.current.templates.upsertDocTemplate(layout('gamma')));
    const frontmatter = parseMarkdown(doc.source()).frontmatter;
    expect(readCustomTemplatesFromFrontmatter(frontmatter)).toEqual([
      layout('alpha'),
      layout('gamma'),
    ]);
  });
});

describe('custom themes in the document', () => {
  afterEach(cleanup);

  const theme = (id: string) => compileTheme({ id, name: id, seedColors: { primary: '#3182ce' } });

  it('deletes only the chosen theme right after another was saved', () => {
    const doc = open(withThemes(JSON.stringify({ old: theme('old'), keep: theme('keep') })));
    act(() => doc.result.current.themes.upsertDocTheme(theme('new')));
    act(() => doc.result.current.themes.removeDocTheme('old'));
    expect(Object.keys(doc.payload(THEMES))).toEqual(['keep', 'new']);
  });

  it('keeps an unreadable theme when another is added or removed', () => {
    const broken = { id: 'broken', name: 'Broken', colors: { primary: '#123456' } };
    const doc = open(withThemes(JSON.stringify({ old: theme('old'), broken })));
    act(() => doc.result.current.themes.upsertDocTheme(theme('new')));
    act(() => doc.result.current.themes.removeDocTheme('old'));
    expect(doc.payload(THEMES)).toEqual({ broken, new: theme('new') });
    const reparsed = parseMarkdown(stringifyMarkdown(parseMarkdown(doc.source())));
    expect(readCustomThemesFromFrontmatter(reparsed.frontmatter)?.map((t) => t.id)).toEqual([
      'new',
    ]);
  });

  it('keeps multi-line JSON in its block', () => {
    const pretty = JSON.stringify({ old: theme('old') }, null, 2).replace(/\n/g, '\n  ');
    const doc = open(withThemes(`|-\n  ${pretty}`));
    act(() => doc.result.current.themes.upsertDocTheme(theme('new')));
    expect(doc.source()).toContain('squisq-custom-themes: |-\n  {\n    "old": {');
    expect(doc.payload(THEMES)).toEqual({ old: theme('old'), new: theme('new') });
  });
});
