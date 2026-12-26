import { describe, expect, it, vi } from 'vitest';
import JSZip from 'jszip';
import { markdownDocsToHtmlBundle } from '../html/docsHtmlBundle';

function makeContainer(docs: Record<string, string>, binaries: Record<string, ArrayBuffer> = {}) {
  return {
    readDocument: async (path: string) => (path in docs ? docs[path]! : null),
    readBinary: async (path: string) => (path in binaries ? binaries[path]! : null),
  };
}

async function openZip(blob: Blob): Promise<JSZip> {
  return JSZip.loadAsync(blob);
}

async function readZipPath(zip: JSZip, path: string): Promise<string | null> {
  const file = zip.file(path);
  return file ? file.async('text') : null;
}

function listZipPaths(zip: JSZip): string[] {
  return Object.keys(zip.files)
    .filter((path) => !path.endsWith('/'))
    .sort();
}

function readEmbeddedDoc(html: string): unknown {
  const parsed = new DOMParser().parseFromString(html, 'text/html');
  const payload = parsed.querySelector('script[data-squisq-doc="1"]')?.textContent;
  if (!payload) throw new Error('Rendered page did not contain an embedded Doc');
  return JSON.parse(payload) as unknown;
}

describe('markdownDocsToHtmlBundle', () => {
  it('renders an entry page and a shared external player', async () => {
    const blob = await markdownDocsToHtmlBundle({
      entryPath: 'home.md',
      ...makeContainer({ 'home.md': '# Home\n\nWelcome.' }),
      playerScript: 'window.SquisqPlayer = testPlayer;',
      title: 'Documentation Home',
    });
    const zip = await openZip(blob);

    expect(listZipPaths(zip)).toEqual(['home.html', 'squisq-player.js']);
    expect(await readZipPath(zip, 'squisq-player.js')).toBe('window.SquisqPlayer = testPlayer;');
    const html = await readZipPath(zip, 'home.html');
    expect(html).toContain('<title>Documentation Home</title>');
    expect(html).toContain('<script src="squisq-player.js"></script>');
    expect(html).toContain('mode: "static"');
  });

  it('passes the fenced-code Copy option to every standalone page', async () => {
    const blob = await markdownDocsToHtmlBundle({
      entryPath: 'home.md',
      ...makeContainer({ 'home.md': '# Home\n\n```sh\nnpm run all\n```' }),
      playerScript: 'player();',
      showCodeCopyButton: true,
    });
    const zip = await openZip(blob);

    expect(await readZipPath(zip, 'home.html')).toContain('showCodeCopyButton: true');
  });

  it('follows links, preserves fragments, rewrites raw HTML anchors, and handles cycles', async () => {
    const blob = await markdownDocsToHtmlBundle({
      entryPath: 'home.md',
      ...makeContainer({
        'home.md': '# Home\n\n[Resume](resume.md#work)\n\n<a href="resume.md#work">HTML resume</a>',
        'resume.md': '# Resume\n\n[Home](home.md)',
      }),
      playerScript: 'player();',
    });
    const zip = await openZip(blob);
    const home = await readZipPath(zip, 'home.html');
    const resume = await readZipPath(zip, 'resume.html');

    expect(listZipPaths(zip)).toEqual(['home.html', 'resume.html', 'squisq-player.js']);
    expect(home).toContain('resume.html#work');
    // The parser retains the authored `rawHtml` string for lossless round-trips,
    // while the structured HTML tree consumed by renderers gets the new href.
    expect(JSON.stringify(readEmbeddedDoc(home!))).toContain(
      '"attributes":{"href":"resume.html#work"}',
    );
    expect(resume).toContain('home.html');
    expect(resume).not.toContain('home.md');
  });

  it('rewrites links in headings, and follows reference-style links', async () => {
    const blob = await markdownDocsToHtmlBundle({
      entryPath: 'home.md',
      ...makeContainer({
        'home.md':
          '# Home\n\nHi [notes][n]\n\n## See [other](other.md) and <a href="other.md">it</a>\n\n[n]: notes.md\n',
        'other.md': '# Other',
        'notes.md': '# Notes',
      }),
      playerScript: 'player();',
    });
    const zip = await openZip(blob);
    expect(listZipPaths(zip)).toEqual([
      'home.html',
      'notes.html',
      'other.html',
      'squisq-player.js',
    ]);
    const home = JSON.stringify(readEmbeddedDoc((await readZipPath(zip, 'home.html'))!));
    expect(home).toContain('"url":"other.html"');
    expect(home).toContain('"href":"other.html"');
    expect(home).toContain('"url":"notes.html"');
    expect(home).not.toMatch(/"(url|href)":"other\.md"/);
  });

  it('warns when it leaves out an SVG it cannot use', async () => {
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => undefined);
    try {
      await markdownDocsToHtmlBundle({
        entryPath: 'home.md',
        ...makeContainer(
          { 'home.md': '# Home\n\n![Art](art.svg)' },
          { 'art.svg': new TextEncoder().encode('not an svg').buffer as ArrayBuffer },
        ),
        playerScript: 'player();',
      });
      expect(warn).toHaveBeenCalledTimes(1);
      expect(String(warn.mock.calls[0]![0])).toContain('art.svg');
    } finally {
      warn.mockRestore();
    }
  });

  it('supports an index entry in a subdirectory with correct relative paths', async () => {
    const blob = await markdownDocsToHtmlBundle({
      entryPath: 'docs/home.md',
      entryAsIndex: true,
      ...makeContainer({
        'docs/home.md': '# Home\n\n[Guide](guide.md)',
        'docs/guide.md': '# Guide\n\n[Home](home.md)',
      }),
      playerScript: 'player();',
    });
    const zip = await openZip(blob);
    const index = await readZipPath(zip, 'docs/index.html');
    const guide = await readZipPath(zip, 'docs/guide.html');

    expect(listZipPaths(zip)).toEqual(['docs/guide.html', 'docs/index.html', 'squisq-player.js']);
    expect(index).toContain('<script src="../squisq-player.js"></script>');
    expect(index).toContain('guide.html');
    expect(guide).toContain('index.html');
  });

  it('honors maxDepth and does not follow documents outside the entry scope', async () => {
    const blob = await markdownDocsToHtmlBundle({
      entryPath: 'docs/home.md',
      maxDepth: 1,
      ...makeContainer({
        'docs/home.md': '# Home\n\n[One](chapters/one.md)\n\n[Outside](../outside.md)',
        'docs/chapters/one.md': '# One\n\n[Two](two.md) [Home](../home.md)',
        'docs/chapters/two.md': '# Two',
        'outside.md': '# Outside',
      }),
      playerScript: 'player();',
    });
    const zip = await openZip(blob);
    const home = await readZipPath(zip, 'docs/home.html');

    expect(listZipPaths(zip)).toEqual([
      'docs/chapters/one.html',
      'docs/home.html',
      'squisq-player.js',
    ]);
    expect(home).toContain('../outside.md');
    // A page that was not produced keeps its link as written.
    const one = JSON.stringify(
      readEmbeddedDoc((await readZipPath(zip, 'docs/chapters/one.html'))!),
    );
    expect(one).toContain('"url":"two.md"');
    expect(one).toContain('"url":"../home.html"');
  });

  it('bundles markdown and raw-HTML images while ignoring remote and missing assets', async () => {
    const png = new Uint8Array([0x89, 0x50, 0x4e, 0x47]).buffer;
    const webp = new Uint8Array([0x52, 0x49, 0x46, 0x46]).buffer;
    const blob = await markdownDocsToHtmlBundle({
      entryPath: 'docs/home.md',
      ...makeContainer(
        {
          'docs/home.md':
            '# Home\n\n![Hero](assets/hero.png)\n\n<img src="assets/card.webp">\n\n' +
            '![Remote](https://example.com/remote.png)\n\n![Missing](assets/missing.png)',
        },
        {
          'docs/assets/hero.png': png,
          'docs/assets/card.webp': webp,
        },
      ),
      playerScript: 'player();',
    });
    const zip = await openZip(blob);
    const html = await readZipPath(zip, 'docs/home.html');

    expect(listZipPaths(zip)).toEqual([
      'docs/assets/card.webp',
      'docs/assets/hero.png',
      'docs/home.html',
      'squisq-player.js',
    ]);
    expect(html).toContain('assets/hero.png');
    expect(html).toContain('assets/card.webp');
    expect(html).toContain('https://example.com/remote.png');
  });

  it('fails clearly for an empty or unreadable entry', async () => {
    const c = makeContainer({});

    await expect(
      markdownDocsToHtmlBundle({ entryPath: '', ...c, playerScript: 'player();' }),
    ).rejects.toThrow(/entryPath is required/);
    await expect(
      markdownDocsToHtmlBundle({ entryPath: 'missing.md', ...c, playerScript: 'player();' }),
    ).rejects.toThrow(/failed to read "missing\.md"/);
  });

  it('carries audio, video and poster files, and pictures a heading tag names', async () => {
    const bytes = new Uint8Array(4).buffer;
    const files = ['clip.mp4', 'still.png', 'take.mp3', 'intro.mp3', 'hero.jpg'];
    const blob = await markdownDocsToHtmlBundle({
      entryPath: 'docs/home.md',
      ...makeContainer(
        {
          'docs/home.md': [
            '# Home',
            '<video src="clip.mp4" poster="still.png" controls></video>',
            '<audio controls><source src="take.mp3"></audio>',
            '{[audio src=intro.mp3 anchor=document]}',
            '### Photo {[imageWithCaption imageSrc=hero.jpg caption=Hi]}',
            '',
          ].join('\n\n'),
        },
        Object.fromEntries(files.map((name) => [`docs/${name}`, bytes])),
      ),
      playerScript: 'player();',
    });
    expect(listZipPaths(await openZip(blob))).toEqual(
      [...files.map((name) => `docs/${name}`), 'docs/home.html', 'squisq-player.js'].sort(),
    );
  });

  it('finds linked documents and images by their decoded names', async () => {
    const asked: string[] = [];
    const c = makeContainer(
      {
        'home.md':
          '# Home\n\n[notes](my%20notes.md) ![pic](my%20pic.png) ![out](%2e%2e/secret.png)\n\n' +
          '[spec](HTTPS://example.com/README.md)',
        'my notes.md': '# Notes',
      },
      { 'my pic.png': new Uint8Array(4).buffer },
    );
    const blob = await markdownDocsToHtmlBundle({
      entryPath: 'home.md',
      ...c,
      readBinary: async (path) => {
        asked.push(path);
        return c.readBinary(path);
      },
      playerScript: 'player();',
    });
    const zip = await openZip(blob);
    expect(listZipPaths(zip)).toEqual([
      'home.html',
      'my notes.html',
      'my pic.png',
      'squisq-player.js',
    ]);
    expect(asked).toEqual(['my pic.png']);
    const home = (await readZipPath(zip, 'home.html'))!;
    expect(JSON.stringify(readEmbeddedDoc(home))).toContain('"url":"my%20notes.html"');
    expect(home).toMatch(/my%20pic\.png[\\"]+:[\\"]+my%20pic\.png/);
  });

  it('carries the pictures of a header or footer and points its links at the pages', async () => {
    const page = (title: string) =>
      `---\nsquisq-header: '![Logo](logo.png) | [About](about.md)'\n---\n\n# ${title}\n`;
    const blob = await markdownDocsToHtmlBundle({
      entryPath: 'home.md',
      ...makeContainer(
        { 'home.md': page('Home'), 'about.md': page('About') },
        { 'logo.png': new Uint8Array(4).buffer },
      ),
      playerScript: 'player();',
    });
    const zip = await openZip(blob);
    expect(listZipPaths(zip)).toEqual(['about.html', 'home.html', 'logo.png', 'squisq-player.js']);
    expect(readEmbeddedDoc((await readZipPath(zip, 'home.html'))!)).toMatchObject({
      frontmatter: { 'squisq-header': '![Logo](logo.png) | [About](about.html)' },
    });
  });
});
