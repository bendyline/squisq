import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { beforeAll, describe, expect, it } from 'vitest';
import { TEMPLATE_METADATA } from '@bendyline/squisq/doc';
import {
  buildDocsSite,
  decorateBody,
  type DocsFileSource,
  type DocsSiteBuild,
} from '../docsSite/buildDocsSite';
import { highlightEscapedCode, escapeHtml } from '../docsSite/highlight';
import { githubSlug, Slugger } from '../docsSite/markdownTools';
import { nodeDocsSource } from '../docsSite/nodeDocsSource';
import { decodeSharedMarkdown, encodeSharedMarkdown } from '../sharedMarkdown';

const repoDir = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../../../..');

let cached: DocsSiteBuild | null = null;
function site(): DocsSiteBuild {
  if (!cached) throw new Error('docs site not built');
  return cached;
}

function text(file: string | Uint8Array | undefined): string {
  if (file === undefined) throw new Error('missing file');
  return typeof file === 'string' ? file : new TextDecoder().decode(file);
}

describe('documentation site', () => {
  // Building every page (and converting every live example) takes ~2.7 s on
  // its own and ~6 s under coverage — past the 5 s default before a saturated
  // full-suite run slows it further. Build once here, so no single test is
  // charged for it, under a timeout that covers the build.
  beforeAll(() => {
    cached = buildDocsSite({ source: nodeDocsSource(repoDir) });
  }, 60_000);

  it('builds with no broken links, missing anchors, or failed examples', () => {
    expect(site().problems).toEqual([]);
  });

  it('has a gallery page with a live example for every built-in template', () => {
    for (const id of Object.keys(TEMPLATE_METADATA)) {
      const page = site().pages.find((candidate) => candidate.path === `blocks/${id}.html`);
      expect(page, `blocks/${id}.md`).toBeDefined();
      expect(page!.previews, `blocks/${id}.md has no live example`).toBeGreaterThan(0);
    }
  });

  it('publishes no placeholder pages', () => {
    for (const page of site().pages) {
      expect(text(site().files.get(page.path)), page.source).not.toMatch(/\bSTUB\b|\bTODO\b/);
    }
  });

  it('places every page in the page template with navigation and a title', () => {
    for (const page of site().pages) {
      const html = text(site().files.get(page.path));
      expect(html, page.path).toContain('<!-- squisq:content -->');
      expect(html, page.path).not.toContain('<!--docs:');
      expect(html, page.path).not.toContain('squisq-docs-root:');
      expect(html, page.path).not.toContain('@@squisq-docs-');
      expect(html, page.path).toMatch(/<title>[^<]+<\/title>/);
      expect(html, page.path).toContain('class="sq-tab"');
      // The home page belongs to no tab, so it has no sidebar.
      if (page.path !== 'index.html') {
        expect(html, page.path).toContain('aria-current="page"');
      }
    }
  });

  it('writes a search index covering every page', () => {
    const index = JSON.parse(text(site().files.get('_theme/search-index.json'))) as Array<{
      u: string;
      x: string;
    }>;
    expect(index.filter((entry) => entry.x.includes('@@')).map((entry) => entry.u)).toEqual([]);
    expect(index.map((entry) => entry.u).sort()).toEqual(
      site()
        .pages.map((page) => page.path)
        .sort(),
    );
  });
});

describe('a documentation site with awkward text', () => {
  /** A two-page site in the real page template. */
  function build(home: string, tab = 'Guide'): DocsSiteBuild {
    const nav = {
      title: 'Docs',
      home: 'index.md',
      tabs: [{ id: 'guide', label: tab, sections: [{ title: 'All', pages: ['guide/one.md'] }] }],
    };
    const texts: Record<string, string> = {
      'docs/_theme/nav.json': JSON.stringify(nav),
      'docs/_theme/page.html': nodeDocsSource(repoDir).readText('docs/_theme/page.html')!,
      'docs/index.md': home,
      'docs/guide/one.md': '# One\n',
      'docs/images/my pic.png': 'png',
    };
    const source: DocsFileSource = {
      readText: (file) => texts[file] ?? null,
      readBinary: (file) => (file in texts ? new TextEncoder().encode(texts[file]) : null),
      exists: (file) => file in texts,
      isDirectory: () => false,
      listFiles: (dir) => Object.keys(texts).filter((file) => file.startsWith(`${dir}/`)),
    };
    return buildDocsSite({ source });
  }

  it('keeps dollar signs in headings and tab labels', () => {
    const html = text(
      build('# Home\n\n## The "$" prefix\n\n## Using $$\n', 'The $$ tab').files.get('index.html'),
    );
    expect(html).toContain('>The &quot;$&quot; prefix</a></li>');
    expect(html).toContain('>Using $$</a></li>');
    expect(html).toContain('>The $$ tab</a>');
  });

  it('reports a malformed percent sequence and reads encoded file names', () => {
    const site = build(
      '# Home\n\n[growth](100%.md) ![bad](100%.png) ![x](images/my%20pic.png) [x](images/my%20pic.png)\n',
    );
    expect(site.problems.filter((item) => item.page === 'index.html')).toEqual([
      { page: 'index.html', message: 'broken link "100%.md"' },
      { page: 'index.html', message: 'missing image "100%.png"' },
    ]);
    expect(site.files.has('images/my pic.png')).toBe(true);
    const html = text(site.files.get('index.html'));
    expect(html).toContain('src="images/my%20pic.png"');
    expect(html).toContain('href="images/my%20pic.png"');
  });
});

describe('docs helpers', () => {
  it('slugs headings the way GitHub does', () => {
    expect(githubSlug('`@bendyline/squisq` (Core)')).toBe('bendylinesquisq-core');
    expect(githubSlug('Images & video')).toBe('images--video');
    const slugger = new Slugger();
    expect([slugger.slug('Hooks'), slugger.slug('Hooks'), slugger.slug('Hooks')]).toEqual([
      'hooks',
      'hooks-1',
      'hooks-2',
    ]);
  });

  it('links headings written with and without an id', () => {
    const anchor = (id: string) =>
      `<a class="sq-anchor" href="#${id}" aria-label="Link to this section">#</a>`;
    expect(
      decorateBody('<h2>One</h2><h3 id="mine">Two</h3><h2>Three</h2>', ['one', 'mine', 'three']),
    ).toBe(
      `<h2 id="one">One${anchor('one')}</h2><h3 id="mine">Two${anchor('mine')}</h3>` +
        `<h2 id="three">Three${anchor('three')}</h2>`,
    );
  });

  it('highlights code without changing its text', () => {
    const samples: Array<[string, string]> = [
      [
        'markdown',
        '---\ntitle: A & B\n---\n\n## Hi {[quote attribution="Ada <L>"]}\n\n```\n<x>\n```',
      ],
      [
        'markdown',
        '{[dataTable src=fees.csv filter=Region=West;Fee>=1000]}\n{[callout kind = "a" b title=it\'s "x]}\n~~~\ny\n~~~  \n',
      ],
      [
        'tsx',
        "import { DocPlayer } from '@bendyline/squisq-react';\n// a < b\n<DocPlayer doc={d} />",
      ],
      ['bash', 'npx squisq convert doc.md --formats docx,pdf # "quoted"'],
      ['json', '{ "a": [1, true, null], "b": "x<y" }'],
      ['html', '<!-- c --><slot name="title">Hi &amp; bye</slot>'],
    ];
    for (const [lang, code] of samples) {
      const highlighted = highlightEscapedCode(escapeHtml(code), lang);
      expect(highlighted, lang).toContain('<span class="hl-');
      const plain = highlighted.replace(/<[^>]+>/g, '');
      expect(plain, lang).toBe(escapeHtml(code));
    }
  });

  it('round-trips markdown through an editor link', () => {
    const markdown = '# Café ☕\n\n## Quote {[quote]}\n\n> “Hi” — 漢字';
    expect(decodeSharedMarkdown(encodeSharedMarkdown(markdown))).toBe(markdown);
    expect(decodeSharedMarkdown('#sample=1')).toBeNull();
    expect(decodeSharedMarkdown('#md=%%%')).toBeNull();
  });
});
