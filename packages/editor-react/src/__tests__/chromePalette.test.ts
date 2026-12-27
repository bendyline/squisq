import { readFileSync, readdirSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';

/**
 * The chrome palette is only a theming seam if every chrome color actually
 * goes through it. A literal that creeps back into a stylesheet is invisible
 * until a host wonders why one button stayed blue — which is exactly how the
 * editor accumulated an indigo family beside a blue one, and a slate ramp
 * beside a gray one, before styles/chrome.css existed.
 */
const STYLE_ROOT = join(process.cwd(), 'packages/editor-react/src');
const CHROME = join(STYLE_ROOT, 'styles/chrome.css');

/**
 * Files allowed to name colors directly, and why. Add to this list only with
 * a reason that survives "the host wants its own palette here".
 */
const EXEMPT: Record<string, string> = {
  'imageEditor/image-editor.css':
    'a dark field around the picture in both themes — a photo is judged against one',
};

/** Strip comments and the document-theme fallbacks, which are not chrome. */
function chromeDeclarations(css: string): string {
  return css
    .replace(/\/\*[\s\S]*?\*\//g, '')
    .replace(/var\(\s*--squisq-(theme|page|write|prompter)-[a-z-]+\s*,[^)]*\)/g, '');
}

/**
 * The `rgb()` colors written as numbers. Neutral and slate overlays, which
 * lighten or darken whatever is under them, have no `hue`.
 */
function rgbLiterals(css: string): Array<{ text: string; hue: boolean; dark: boolean }> {
  return [...css.matchAll(/rgba?\(\s*(\d+)[\s,]+(\d+)[\s,]+(\d+)[^)]*\)/g)].map((m) => {
    const channels = [Number(m[1]), Number(m[2]), Number(m[3])];
    const max = Math.max(...channels);
    return { text: m[0], hue: max - Math.min(...channels) > 30, dark: max <= 60 };
  });
}

describe('chrome palette', () => {
  const files = readdirSync(STYLE_ROOT, { recursive: true, encoding: 'utf8' })
    .map((f) => join(STYLE_ROOT, f))
    .filter((f) => f.endsWith('.css') && f !== CHROME);

  it.each(files.map((f) => [f.slice(STYLE_ROOT.length + 1).replace(/\\/g, '/'), f]))(
    '%s names no colors of its own',
    (rel, full) => {
      if (EXEMPT[rel]) return;
      const css = chromeDeclarations(readFileSync(full, 'utf8'));
      const literals = [
        ...(css.match(/#(?:[0-9a-fA-F]{3}|[0-9a-fA-F]{6})\b/g) ?? []),
        ...rgbLiterals(css)
          .filter((c) => c.hue)
          .map((c) => c.text),
      ];
      expect(literals, `${rel} should use --squisq-* tokens, not literal colors`).toEqual([]);
    },
  );

  it.each(files.map((f) => [f.slice(STYLE_ROOT.length + 1).replace(/\\/g, '/'), f]))(
    '%s takes its shadow color from --squisq-shadow-rgb',
    (rel, full) => {
      if (EXEMPT[rel]) return;
      const css = chromeDeclarations(readFileSync(full, 'utf8'));
      const dark = [...css.matchAll(/\bbox-shadow\s*:([^;}]*)/g)].flatMap(([, value]) =>
        rgbLiterals(value)
          .filter((c) => c.dark)
          .map((c) => c.text),
      );
      expect(dark, `${rel} should build shadows from --squisq-shadow-*`).toEqual([]);
    },
  );

  it('declares every token that a sheet reads without a fallback', () => {
    const sources = readdirSync(STYLE_ROOT, { recursive: true, encoding: 'utf8' })
      .filter((f) => /\.(?:css|tsx?)$/.test(f) && !f.includes('__tests__'))
      .map((f) => readFileSync(join(STYLE_ROOT, f), 'utf8'))
      .join('\n');
    const declared = new Set(
      [
        ...sources.matchAll(/(--squisq-[\w-]+)\s*:/g),
        // Set from code, by its quoted name.
        ...sources.matchAll(/['"](--squisq-[\w-]+)['"]/g),
      ].map((m) => m[1]),
    );
    const read = files.flatMap((f) =>
      [
        ...chromeDeclarations(readFileSync(f, 'utf8')).matchAll(/var\(\s*(--squisq-[\w-]+)\s*\)/g),
      ].map((m) => m[1]),
    );
    expect(
      [...new Set(read)].filter(
        // `useJsonEditorTokens` builds these names from a prefix.
        (name) => !declared.has(name) && !name.startsWith('--squisq-jsonform-'),
      ),
    ).toEqual([]);
  });

  it('gives every token a value in both themes, or deliberately in neither', () => {
    const css = readFileSync(CHROME, 'utf8');
    const block = (selector: string) => {
      const at = css.indexOf(selector);
      const open = css.indexOf('{', at);
      return css.slice(open, css.indexOf('\n}', open));
    };
    const names = (text: string) =>
      new Set([...text.matchAll(/^\s*(--squisq-[a-z0-9-]+)\s*:/gm)].map((m) => m[1]));

    const light = names(block(":where(:root),\n:where([data-theme='light'])"));
    const dark = names(block(":where([data-theme='dark'])"));

    // Tokens that hold the same value in both themes on purpose. A find
    // highlight is a marker pen on the text: a reader scanning for the next
    // match should not have to relearn its color when the app flips theme.
    const intentionallyShared = new Set([
      '--squisq-find-match',
      '--squisq-find-match-current',
      '--squisq-find-match-ring',
      '--squisq-find-match-text',
      '--squisq-clip-audio',
      '--squisq-clip-video',
      '--squisq-clip-video-strip',
      '--squisq-text-on-clip',
      '--squisq-media-well',
    ]);

    const lightOnly = [...light].filter((n) => !dark.has(n) && !intentionallyShared.has(n));
    expect(lightOnly, 'declared for light but never rebound for dark').toEqual([]);
    expect(
      [...dark].filter((n) => !light.has(n)),
      'declared for dark but not for light',
    ).toEqual([]);
  });
});
