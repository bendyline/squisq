/**
 * Tests for the recursive plain-HTML bundle export
 * (`markdownDocsToPlainHtmlBundle`).
 */

import { describe, it, expect, vi } from 'vitest';
import JSZip from 'jszip';
import { compileTheme, createThemeRegistry } from '@bendyline/squisq/schemas';
import { markdownDocsToPlainHtmlBundle } from '../html/plainHtmlBundle';

function makeContainer(docs: Record<string, string>, binaries: Record<string, ArrayBuffer> = {}) {
  return {
    readDocument: async (p: string) => (p in docs ? docs[p] : null),
    readBinary: async (p: string) => (p in binaries ? binaries[p] : null),
  };
}

async function readZipPath(blob: Blob, path: string): Promise<string | null> {
  const zip = await JSZip.loadAsync(blob);
  const file = zip.file(path);
  return file ? file.async('text') : null;
}

async function listZipPaths(blob: Blob): Promise<string[]> {
  const zip = await JSZip.loadAsync(blob);
  // JSZip emits implicit directory entries (paths ending in `/`) when
  // any file lives in a subfolder. We're testing file content; the
  // directory placeholders are noise.
  return Object.keys(zip.files)
    .filter((p) => !p.endsWith('/'))
    .sort();
}

describe('markdownDocsToPlainHtmlBundle', () => {
  it('carries the files of audio and video clips, whichever way they are written', async () => {
    const bytes = (n: number) => new Uint8Array(n).buffer;
    const c = makeContainer(
      {
        'notes/home.md': [
          '# Home',
          '{[audio src=home_files/audio/take-edited.m4a anchor=document]}',
          '<video src="home_files/video/screen-edited.mp4" controls></video>',
          '',
        ].join('\n\n'),
      },
      {
        'notes/home_files/audio/take-edited.m4a': bytes(3),
        'notes/home_files/video/screen-edited.mp4': bytes(5),
      },
    );
    const blob = await markdownDocsToPlainHtmlBundle({ entryPath: 'notes/home.md', ...c });
    expect(await listZipPaths(blob)).toEqual([
      'notes/home.html',
      'notes/home_files/audio/take-edited.m4a',
      'notes/home_files/video/screen-edited.mp4',
    ]);
    const html = await readZipPath(blob, 'notes/home.html');
    expect(html).toContain('<audio class="squisq-media" src="home_files/audio/take-edited.m4a"');
    expect(html).toContain('src="home_files/video/screen-edited.mp4"');
  });

  it('exports a single doc with no links to a 1-file html', async () => {
    const c = makeContainer({ 'home.md': '# Home\n\nJust a single page.' });
    const blob = await markdownDocsToPlainHtmlBundle({
      entryPath: 'home.md',
      ...c,
    });
    const paths = await listZipPaths(blob);
    expect(paths).toEqual(['home.html']);
    const html = await readZipPath(blob, 'home.html');
    expect(html).toContain('<h1>Home</h1>');
  });

  it('resolves a caller-owned theme without process-global registration', async () => {
    const theme = compileTheme({
      id: 'tenant-brand',
      name: 'Tenant Brand',
      seedColors: { primary: '#123456' },
    });
    const c = makeContainer({ 'home.md': '# Home' });
    const blob = await markdownDocsToPlainHtmlBundle({
      entryPath: 'home.md',
      themeId: theme.id,
      themeRegistry: createThemeRegistry([theme]),
      ...c,
    });

    expect(await readZipPath(blob, 'home.html')).toContain('--plain-primary: #123456');
  });

  it('follows a linear chain home.md → resume.md and bundles both', async () => {
    const c = makeContainer({
      'home.md': '# Home\n\nMy [resume](resume.md) is here.',
      'resume.md': '# Resume\n\nWork history.',
    });
    const blob = await markdownDocsToPlainHtmlBundle({
      entryPath: 'home.md',
      ...c,
    });
    const paths = await listZipPaths(blob);
    expect(paths).toContain('home.html');
    expect(paths).toContain('resume.html');
    const home = await readZipPath(blob, 'home.html');
    // The .md link is rewritten to .html
    expect(home).toContain('href="resume.html"');
    expect(home).not.toContain('href="resume.md"');
    const resume = await readZipPath(blob, 'resume.html');
    expect(resume).toContain('<h1>Resume</h1>');
  });

  it('cycle-detects so a.md ↔ b.md does not loop', async () => {
    const c = makeContainer({
      'a.md': '# A\n\n[b](b.md)',
      'b.md': '# B\n\n[a](a.md)',
    });
    const blob = await markdownDocsToPlainHtmlBundle({
      entryPath: 'a.md',
      ...c,
    });
    const paths = await listZipPaths(blob);
    expect(paths.sort()).toEqual(['a.html', 'b.html']);
  });

  it('does NOT follow ../parent.md (scope rule)', async () => {
    const c = makeContainer({
      'subdir/intro.md': '# Intro\n\nLink to [parent](../outside.md).',
      'outside.md': '# Outside',
    });
    const blob = await markdownDocsToPlainHtmlBundle({
      entryPath: 'subdir/intro.md',
      ...c,
    });
    const paths = await listZipPaths(blob);
    // `outside.md` lives ABOVE the entry doc's directory → out of scope.
    expect(paths).toEqual(['subdir/intro.html']);
    const intro = await readZipPath(blob, 'subdir/intro.html');
    // The link is not rewritten to .html — it stays as authored.
    expect(intro).toContain('href="../outside.md"');
  });

  it('follows links into subfolders (still in scope)', async () => {
    const c = makeContainer({
      'home.md': '# Home\n\n[chapter 1](chapters/one.md)',
      'chapters/one.md': '# Chapter 1\n\nContent.',
    });
    const blob = await markdownDocsToPlainHtmlBundle({
      entryPath: 'home.md',
      ...c,
    });
    const paths = await listZipPaths(blob);
    expect(paths).toContain('home.html');
    expect(paths).toContain('chapters/one.html');
    const home = await readZipPath(blob, 'home.html');
    expect(home).toContain('href="chapters/one.html"');
  });

  it('preserves #anchor fragments when rewriting .md → .html', async () => {
    const c = makeContainer({
      'home.md': '# Home\n\nJump to [exp](resume.md#experience).',
      'resume.md': '# Resume\n\n## Experience',
    });
    const blob = await markdownDocsToPlainHtmlBundle({
      entryPath: 'home.md',
      ...c,
    });
    const home = await readZipPath(blob, 'home.html');
    expect(home).toContain('href="resume.html#experience"');
  });

  it('aborts with an error when a linked doc cannot be read', async () => {
    const c = makeContainer({
      'home.md': '# Home\n\n[missing](does-not-exist.md)',
    });
    await expect(markdownDocsToPlainHtmlBundle({ entryPath: 'home.md', ...c })).rejects.toThrow(
      /failed to read.*does-not-exist\.md/i,
    );
  });

  it('emits image assets at their authored relative paths inside the zip', async () => {
    const png = new Uint8Array([0x89, 0x50, 0x4e, 0x47]).buffer;
    const c = makeContainer(
      { 'home.md': '# Home\n\n![hero](home_files/hero.png)' },
      { 'home_files/hero.png': png },
    );
    const blob = await markdownDocsToPlainHtmlBundle({
      entryPath: 'home.md',
      ...c,
    });
    const paths = await listZipPaths(blob);
    expect(paths).toContain('home_files/hero.png');
    const home = await readZipPath(blob, 'home.html');
    expect(home).toContain('src="home_files/hero.png"');
  });

  it('linked sub-folder docs reference parent assets via ../', async () => {
    // The doc lives in subdir/, the image in home_files/, so the
    // rewritten src should walk up one level.
    const png = new Uint8Array([0x89]).buffer;
    const c = makeContainer(
      {
        'home.md': '# Home\n\n[deep](chapters/one.md)',
        'chapters/one.md': '# One\n\n![shared](../home_files/hero.png)',
      },
      { 'home_files/hero.png': png },
    );
    const blob = await markdownDocsToPlainHtmlBundle({
      entryPath: 'home.md',
      ...c,
    });
    const paths = await listZipPaths(blob);
    expect(paths).toContain('home_files/hero.png');
    const one = await readZipPath(blob, 'chapters/one.html');
    expect(one).toContain('src="../home_files/hero.png"');
  });

  it('passes the entry title through; sibling docs derive title from the shallowest heading', async () => {
    const c = makeContainer({
      'home.md': '# Home\n\n[resume](resume.md)\n\n[notes](notes.md)',
      'resume.md': '# Resume',
      'notes.md': 'Just a paragraph.',
    });
    const blob = await markdownDocsToPlainHtmlBundle({
      entryPath: 'home.md',
      title: 'My Home Page',
      ...c,
    });
    const home = await readZipPath(blob, 'home.html');
    expect(home).toContain('<title>My Home Page</title>');
    // Heading-bearing sibling uses its heading text, not the filename.
    const resume = await readZipPath(blob, 'resume.html');
    expect(resume).toContain('<title>Resume</title>');
    // Heading-less sibling falls back to the filename.
    const notes = await readZipPath(blob, 'notes.html');
    expect(notes).toContain('<title>notes</title>');
  });

  it('respects maxDepth — depth 0 means entry only, no link following', async () => {
    const c = makeContainer({
      'home.md': '# Home\n\n[resume](resume.md)',
      'resume.md': '# Resume',
    });
    const blob = await markdownDocsToPlainHtmlBundle({
      entryPath: 'home.md',
      maxDepth: 0,
      ...c,
    });
    const paths = await listZipPaths(blob);
    expect(paths).toEqual(['home.html']);
    // A page that was not produced keeps its link as written.
    expect(await readZipPath(blob, 'home.html')).toContain('href="resume.md"');
  });

  it('points a link at a page that a shorter way reached first', async () => {
    const blob = await markdownDocsToPlainHtmlBundle({
      entryPath: 'home.md',
      maxDepth: 1,
      ...makeContainer({
        'home.md': '[a](a.md) [b](b.md)',
        'a.md': '[b](b.md) [home](home.md)',
        'b.md': '[c](c.md)',
        'c.md': '# C',
      }),
    });
    expect(await listZipPaths(blob)).toEqual(['a.html', 'b.html', 'home.html']);
    const a = await readZipPath(blob, 'a.html');
    expect(a).toContain('href="b.html"');
    expect(a).toContain('href="home.html"');
    expect(await readZipPath(blob, 'b.html')).toContain('href="c.md"');
  });

  it('rewrites links written as raw HTML', async () => {
    const blob = await markdownDocsToPlainHtmlBundle({
      entryPath: 'home.md',
      ...makeContainer({
        'home.md':
          '<div>\n<a href="resume.md">Resume</a>\n</div>\n\nMy <a href="resume.md#work">work</a>.',
        'resume.md': '# Resume\n\n## Work {#work}',
      }),
    });
    const home = await readZipPath(blob, 'home.html');
    expect(home).toContain('<a href="resume.html">Resume</a>');
    expect(home).toContain('<a href="resume.html#work">work</a>');
    expect(await readZipPath(blob, 'resume.html')).toContain('<h2 id="work">Work</h2>');
  });

  it('draws icons from the outlines it is given', async () => {
    const blob = await markdownDocsToPlainHtmlBundle({
      entryPath: 'home.md',
      ...makeContainer({
        'home.md': 'A {[fa-solid:star]} [two](two.md)',
        'two.md': 'B {[fa-solid:star]} c',
      }),
      icons: new Map([['solid:star', { width: 576, height: 512, path: 'M0 0Z' }]]),
    });
    for (const page of ['home.html', 'two.html']) {
      expect(await readZipPath(blob, page)).toContain('<path d="M0 0Z"/>');
    }
  });

  it('warns when it leaves out an SVG it cannot use', async () => {
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => undefined);
    try {
      await markdownDocsToPlainHtmlBundle({
        entryPath: 'home.md',
        ...makeContainer(
          { 'home.md': '![Art](art.svg)' },
          { 'art.svg': new TextEncoder().encode('not an svg').buffer as ArrayBuffer },
        ),
      });
      expect(warn).toHaveBeenCalledTimes(1);
      expect(String(warn.mock.calls[0]![0])).toContain('art.svg');
    } finally {
      warn.mockRestore();
    }
  });

  it('does not rewrite external links (http://) or fragment-only links', async () => {
    const c = makeContainer({
      'home.md':
        '[google](https://google.com)\n\n[#section](#somewhere)\n\n[email](mailto:me@example.com)',
    });
    const blob = await markdownDocsToPlainHtmlBundle({
      entryPath: 'home.md',
      ...c,
    });
    const home = await readZipPath(blob, 'home.html');
    expect(home).toContain('href="https://google.com"');
    expect(home).toContain('href="#somewhere"');
    expect(home).toContain('href="mailto:me@example.com"');
  });

  it('finds linked documents, data and images by their decoded names', async () => {
    const bytes = new Uint8Array(4).buffer;
    const blob = await markdownDocsToPlainHtmlBundle({
      entryPath: 'home.md',
      ...makeContainer(
        {
          'home.md': [
            '[notes](my%20notes.md#part%20two)',
            '[same](<my notes.md>)',
            '[data](home_files/data/q3%20final.csv)',
            '![pic](my%20pic.png) ![hash](<a %23 b.png>)',
            '![odd](100%.png)',
            '',
          ].join('\n\n'),
          'my notes.md': '# Notes\n\n[back](home.md)',
        },
        {
          'home_files/data/q3 final.csv': bytes,
          'my pic.png': bytes,
          'a # b.png': bytes,
          '100%.png': bytes,
        },
      ),
    });

    expect(await listZipPaths(blob)).toEqual([
      '100%.png',
      'a # b.png',
      'home.html',
      'home_files/data/q3 final.csv',
      'my notes.html',
      'my pic.png',
    ]);
    const home = await readZipPath(blob, 'home.html');
    expect(home).toContain('href="my%20notes.html#part%20two"');
    expect(home).toContain('href="my%20notes.html"');
    expect(home).toContain('href="home_files/data/q3%20final.csv"');
    expect(home).toContain('src="my%20pic.png"');
    expect(home).toContain('src="a%20%23%20b.png"');
    expect(home).toContain('src="100%25.png"');
  });

  it('asks for nothing outside the container, however the path is written', async () => {
    const asked: string[] = [];
    const blob = await markdownDocsToPlainHtmlBundle({
      entryPath: 'docs/home.md',
      readDocument: async (path) => {
        asked.push(path);
        return path === 'docs/home.md'
          ? [
              '![a](%2e%2e/%2e%2e/secret.png) ![b](..%2F..%2Fsecret.png) ![c](..%5C..%5Csecret.png)',
              '<img src="..\\..\\secret.png"> ![d](a%00.png)',
              '[e](%2e%2e/%2e%2e/secret.md) [f](javascript%3Aalert(1))',
            ].join('\n\n')
          : null;
      },
      readBinary: async (path) => {
        asked.push(path);
        return null;
      },
    });
    expect(asked).toEqual(['docs/home.md', 'docs/a%00.png']);
    expect(await listZipPaths(blob)).toEqual(['docs/home.html']);
    expect(await readZipPath(blob, 'docs/home.html')).not.toContain('javascript:');
  });

  it('leaves an external link alone when its scheme has capital letters', async () => {
    const asked: string[] = [];
    const c = makeContainer({
      'home.md': '[spec](HTTPS://example.com/README.md) ![pic](Https://example.com/a.png)',
    });
    const blob = await markdownDocsToPlainHtmlBundle({
      entryPath: 'home.md',
      ...c,
      readBinary: async (path) => {
        asked.push(path);
        return null;
      },
    });
    expect(asked).toEqual([]);
    const home = await readZipPath(blob, 'home.html');
    expect(home).toContain('href="HTTPS://example.com/README.md"');
  });

  it('carries the pictures and documents a header or footer refers to', async () => {
    const page = (title: string) =>
      `---\nsquisq-header: '![Logo](logo.png) | [About](about.md)'\nsquisq-footer: '[Home](home.md)'\n---\n\n# ${title}\n`;
    const blob = await markdownDocsToPlainHtmlBundle({
      entryPath: 'home.md',
      ...makeContainer(
        { 'home.md': page('Home'), 'about.md': page('About') },
        { 'logo.png': new Uint8Array(4).buffer },
      ),
    });
    expect(await listZipPaths(blob)).toEqual(['about.html', 'home.html', 'logo.png']);
    for (const name of ['home.html', 'about.html']) {
      const html = await readZipPath(blob, name);
      expect(html).toContain('href="about.html"');
      expect(html).toContain('href="home.html"');
      expect(html).not.toMatch(/href="[^"]*\.md"/);
    }
  });

  it('follows reference-style links and images', async () => {
    const blob = await markdownDocsToPlainHtmlBundle({
      entryPath: 'home.md',
      ...makeContainer(
        {
          'home.md': '[notes][n] ![Logo][l]\n\n[n]: notes.md\n[l]: logo.png\n',
          'notes.md': '# Notes',
        },
        { 'logo.png': new Uint8Array(4).buffer },
      ),
    });
    expect(await listZipPaths(blob)).toEqual(['home.html', 'logo.png', 'notes.html']);
    expect(await readZipPath(blob, 'home.html')).toContain('<a href="notes.html">notes</a>');
  });
});
