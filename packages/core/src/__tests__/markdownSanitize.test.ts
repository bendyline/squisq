import { describe, expect, it } from 'vitest';
import {
  fetchResourceBytes,
  isResourceUrlAllowed,
  LOCAL_ONLY_RESOURCE_POLICY,
  parseHtmlToNodes,
  sanitizeHtmlNodes,
  sanitizeUrl,
  stringifyHtmlNodes,
} from '../markdown/index';
import type { HtmlElement, HtmlNode } from '../markdown/index';

function elements(nodes: HtmlNode[]): HtmlElement[] {
  return nodes.filter((node): node is HtmlElement => node.type === 'htmlElement');
}

describe('markdown HTML sanitization', () => {
  it('allows safe link URLs and rejects executable schemes', () => {
    expect(sanitizeUrl('https://example.com', 'link')).toBe('https://example.com');
    expect(sanitizeUrl('/docs/page.html#intro', 'link')).toBe('/docs/page.html#intro');
    expect(sanitizeUrl('mailto:me@example.com', 'link')).toBe('mailto:me@example.com');
    expect(sanitizeUrl('tel:+15551234567', 'link')).toBe('tel:+15551234567');
    expect(sanitizeUrl('javascript:alert(1)', 'link')).toBeNull();
    expect(sanitizeUrl('java\nscript:alert(1)', 'link')).toBeNull();
    expect(sanitizeUrl('data:text/html,<script>alert(1)</script>', 'link')).toBeNull();
  });

  it('refuses the network path of a Windows share, however its slashes are written', () => {
    for (const kind of ['link', 'media'] as const) {
      for (const url of [
        '\\\\server\\share',
        '\\/server/share',
        '/\\server/share',
        '\\\t\\server\\share',
      ]) {
        expect(sanitizeUrl(url, kind)).toBeNull();
      }
      for (const url of ['//cdn.example/a.png', 'folder\\a.png', '\\a.png']) {
        expect(sanitizeUrl(url, kind)).toBe(url);
      }
    }
  });

  it('extraLinkSchemes allows host-app schemes but never executable ones', () => {
    expect(sanitizeUrl('workspace-nav:src%2Fa.ts', 'link')).toBeNull();
    expect(
      sanitizeUrl('workspace-nav:src%2Fa.ts', 'link', { extraLinkSchemes: ['workspace-nav'] }),
    ).toBe('workspace-nav:src%2Fa.ts');
    expect(
      sanitizeUrl('javascript:alert(1)', 'link', { extraLinkSchemes: ['javascript'] }),
    ).toBeNull();
    expect(sanitizeUrl('data:text/html,x', 'link', { extraLinkSchemes: ['data'] })).toBeNull();
    // media URLs ignore the option entirely
    expect(
      sanitizeUrl('workspace-nav:src%2Fa.ts', 'media', {
        extraLinkSchemes: ['workspace-nav'],
      }),
    ).toBeNull();
  });

  it('sanitizeHtmlNodes takes the same extra schemes for its links', () => {
    const clean = (href: string, extraLinkSchemes?: string[]) =>
      stringifyHtmlNodes(
        sanitizeHtmlNodes(parseHtmlToNodes(`<div><a href="${href}">a</a></div>`), {
          extraLinkSchemes,
        }),
      );
    expect(clean('workspace-nav:x')).toBe('<div><a>a</a></div>');
    expect(clean('workspace-nav:x', ['workspace-nav'])).toBe(
      '<div><a href="workspace-nav:x">a</a></div>',
    );
    expect(clean('javascript:alert(1)', ['javascript'])).toBe('<div><a>a</a></div>');
  });

  it('allows Squisq media URLs without allowing SVG or HTML data payloads', () => {
    expect(sanitizeUrl('blob:http://localhost/abc', 'media')).toBe('blob:http://localhost/abc');
    expect(sanitizeUrl('data:image/png;base64,AAA', 'media')).toBe('data:image/png;base64,AAA');
    expect(sanitizeUrl('data:audio/webm;base64,AAA', 'media')).toBe('data:audio/webm;base64,AAA');
    expect(sanitizeUrl('data:image/svg+xml;base64,AAA', 'media')).toBeNull();
    expect(sanitizeUrl('data:text/html,<script>alert(1)</script>', 'media')).toBeNull();
  });

  it('removes dangerous tags and event handler attributes', () => {
    const safe = sanitizeHtmlNodes(
      parseHtmlToNodes('<div onclick="alert(1)">ok<script>alert(1)</script></div>'),
    );
    const [div] = elements(safe);

    expect(div.tagName).toBe('div');
    expect(div.attributes.onclick).toBeUndefined();
    expect(div.children).toEqual([{ type: 'htmlText', value: 'ok' }]);
  });

  it('sanitizes link and image attributes inside raw HTML', () => {
    const safe = sanitizeHtmlNodes(
      parseHtmlToNodes(
        '<a href="javascript:alert(1)" target="_blank">bad</a><img src="x.jpg" onerror="alert(1)" width="300">',
      ),
    );
    const [link, image] = elements(safe);

    expect(link.tagName).toBe('a');
    expect(link.attributes.href).toBeUndefined();
    expect(link.attributes.target).toBe('_blank');
    expect(link.attributes.rel).toBe('noopener noreferrer');
    expect(image.tagName).toBe('img');
    expect(image.attributes.src).toBe('x.jpg');
    expect(image.attributes.onerror).toBeUndefined();
    expect(image.attributes.width).toBe('300');
  });

  it('keeps the words of a form, without the form and its controls', () => {
    const html =
      '<form action="https://evil.example" onsubmit="x()"><h2>Report</h2><label>Name <input name="n"></label><textarea>typed</textarea><button>Send</button><p>End<script>x()</script></p></form>';
    expect(stringifyHtmlNodes(sanitizeHtmlNodes(parseHtmlToNodes(html)))).toBe(
      '<h2>Report</h2>Name <p>End</p>',
    );
  });

  it('unwraps unknown harmless containers while keeping their safe children', () => {
    const safe = sanitizeHtmlNodes(parseHtmlToNodes('<custom><strong>kept</strong></custom>'));
    const [strong] = elements(safe);

    expect(strong.tagName).toBe('strong');
    expect(strong.children).toEqual([{ type: 'htmlText', value: 'kept' }]);
  });
});

describe('HTML serialization after sanitizing', () => {
  const roundTrip = (html: string) => stringifyHtmlNodes(sanitizeHtmlNodes(parseHtmlToNodes(html)));

  it('keeps escaped markup as text — it never becomes an element on the way out', () => {
    // Parsing decodes `&lt;` to `<`; writing that text back verbatim would turn
    // a code fence's escaped `<img onerror>` into a live element after the
    // sanitizer had passed it as text.
    const out = roundTrip('<pre><code>&lt;img src=x onerror=alert(1)&gt;</code></pre>');
    expect(out).toBe('<pre><code>&lt;img src=x onerror=alert(1)&gt;</code></pre>');
    expect(parseHtmlToNodes(out)).toEqual([
      expect.objectContaining({
        tagName: 'pre',
        children: [
          expect.objectContaining({
            tagName: 'code',
            children: [{ type: 'htmlText', value: '<img src=x onerror=alert(1)>' }],
          }),
        ],
      }),
    ]);
  });

  it('round-trips entities in text', () => {
    expect(roundTrip('<p>a &amp; b &lt;c&gt;</p>')).toBe('<p>a &amp; b &lt;c&gt;</p>');
  });

  it('leaves raw-text element content unescaped', () => {
    expect(stringifyHtmlNodes(parseHtmlToNodes('<style>a > b { color: red }</style>'))).toBe(
      '<style>a > b { color: red }</style>',
    );
  });

  it('escapes the raw text it falls back to when HTML cannot be parsed', () => {
    expect(stringifyHtmlNodes([{ type: 'htmlText', value: '<script>x</script>' }])).toBe(
      '&lt;script&gt;x&lt;/script&gt;',
    );
  });
});

describe('document resource policy', () => {
  it('supports local-only and explicit remote-host policies', () => {
    expect(isResourceUrlAllowed('images/local.png', { allowRemote: false })).toBe(true);
    expect(isResourceUrlAllowed('https://example.com/a.png', { allowRemote: false })).toBe(false);
    expect(
      isResourceUrlAllowed('https://cdn.example.com/a.png', {
        allowedHosts: ['*.example.com'],
      }),
    ).toBe(true);
    expect(
      isResourceUrlAllowed('https://example.net/a.png', { allowedHosts: ['*.example.com'] }),
    ).toBe(false);
    expect(isResourceUrlAllowed('file:///etc/passwd')).toBe(false);
    expect(isResourceUrlAllowed('\\\\server\\share\\file')).toBe(false);
  });

  it('judges a URL by the host a browser would contact', () => {
    const page = 'https://host.app/doc';
    const remote = [
      '//evil.example/x.png',
      '/\\evil.example/x.png',
      '\\/evil.example/x.png',
      '\\\\evil.example/x.png',
      '///evil.example/x.png',
      '/\\/evil.example/x.png',
      '\\\\\\evil.example\\x.png',
      '/\t/evil.example/x.png',
      '/\n\\evil.example/x.png',
      '\t/\r\\evil.example/x.png',
      ' \n/\\evil.example/x.png',
      '\u0000/\\evil.example/x.png',
      '\u001f \\/evil.example/x.png',
      'https:/\\evil.example/x.png',
      'http:evil.example/x.png',
      'ht\ntps://evil.example/x.png',
    ];
    for (const url of remote) {
      const name = JSON.stringify(url);
      expect(new URL(url, page).hostname, name).toBe('evil.example');
      expect(isResourceUrlAllowed(url, LOCAL_ONLY_RESOURCE_POLICY), name).toBe(false);
      expect(isResourceUrlAllowed(url, { allowedHosts: ['good.example'] }), name).toBe(false);
    }

    const local = ['/images/a.png', 'images\\a.png', '\\images\\a.png', './a//b.png', '/./\\a.png'];
    for (const url of local) {
      expect(new URL(url, page).hostname, url).toBe('host.app');
      expect(isResourceUrlAllowed(url, LOCAL_ONLY_RESOURCE_POLICY), url).toBe(true);
    }

    expect(isResourceUrlAllowed('/\\good.example/x.png', { allowedHosts: ['good.example'] })).toBe(
      true,
    );
  });

  it('enforces actual streamed bytes even when Content-Length is absent', async () => {
    const fetchMock = async (): Promise<Response> =>
      new Response(new Uint8Array([1, 2, 3, 4]), {
        status: 200,
        headers: { 'content-type': 'image/png' },
      });

    await expect(
      fetchResourceBytes('https://example.com/a.png', {
        policy: { maxBytes: 3 },
        fetch: fetchMock as typeof fetch,
      }),
    ).rejects.toMatchObject({ code: 'RESOURCE_TOO_LARGE' });
  });
});
