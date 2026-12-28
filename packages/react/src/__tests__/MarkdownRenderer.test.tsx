import { describe, it, expect, vi } from 'vitest';
import { fireEvent, render, waitFor } from '@testing-library/react';
import { MarkdownRenderer } from '../MarkdownRenderer';
import { MediaContext } from '../hooks/MediaContext';
import { alertAccent, THEMES, type MediaProvider } from '@bendyline/squisq/schemas';
import {
  parseMarkdown,
  type MarkdownBlockNode,
  type MarkdownInlineNode,
} from '@bendyline/squisq/markdown';

vi.mock('mermaid', () => ({
  default: {
    initialize: vi.fn(),
    render: vi.fn(async (id: string) => ({
      svg: `<svg id="${id}" viewBox="0 0 100 50"><text>Rendered graph</text></svg>`,
      diagramType: 'flowchart-v2',
    })),
  },
}));

function text(value: string): MarkdownInlineNode {
  return { type: 'text', value };
}

function paragraph(...children: MarkdownInlineNode[]): MarkdownBlockNode {
  return { type: 'paragraph', children };
}

function heading(
  depth: 1 | 2 | 3 | 4 | 5 | 6,
  ...children: MarkdownInlineNode[]
): MarkdownBlockNode {
  return { type: 'heading', depth, children };
}

function parseNodes(markdown: string): MarkdownBlockNode[] {
  return parseMarkdown(markdown).children;
}

function mediaProviderWith(name: string): MediaProvider {
  return {
    async addMedia(filename: string) {
      return filename;
    },
    async resolveUrl(path: string) {
      return path;
    },
    async listMedia() {
      return [{ name, mimeType: 'text/markdown', size: 42 }];
    },
    async removeMedia() {
      // no-op
    },
    dispose() {
      // no-op
    },
  };
}

describe('MarkdownRenderer', () => {
  it('renders superscript and subscript as real sup/sub elements', () => {
    const { container } = render(
      <MarkdownRenderer nodes={parseNodes('Fresh<sup>1</sup> and H<sub>2</sub>O')} />,
    );
    // Before the parser folded the tag pair, this produced an EMPTY
    // `<sup></sup>` with the "1" stranded beside it as plain text.
    expect(container.querySelector('sup')?.textContent).toBe('1');
    expect(container.querySelector('sub')?.textContent).toBe('2');
    expect(container.textContent).toContain('Fresh');
  });

  it('renders null for empty nodes', () => {
    const { container } = render(<MarkdownRenderer nodes={[]} />);
    expect(container.innerHTML).toBe('');
  });

  it('renders a paragraph', () => {
    const { container } = render(<MarkdownRenderer nodes={[paragraph(text('Hello world'))]} />);
    const p = container.querySelector('p.squisq-md-p');
    expect(p).toBeTruthy();
    expect(p?.textContent).toBe('Hello world');
  });

  it('renders headings at correct depth', () => {
    const nodes: MarkdownBlockNode[] = [
      heading(1, text('Title')),
      heading(2, text('Subtitle')),
      heading(3, text('Section')),
    ];
    const { container } = render(<MarkdownRenderer nodes={nodes} />);
    expect(container.querySelector('h1')?.textContent).toBe('Title');
    expect(container.querySelector('h2')?.textContent).toBe('Subtitle');
    expect(container.querySelector('h3')?.textContent).toBe('Section');
  });

  it('renders emphasis and strong inline', () => {
    const nodes: MarkdownBlockNode[] = [
      paragraph(text('normal '), { type: 'emphasis', children: [text('italic')] }, text(' and '), {
        type: 'strong',
        children: [text('bold')],
      }),
    ];
    const { container } = render(<MarkdownRenderer nodes={nodes} />);
    expect(container.querySelector('em')?.textContent).toBe('italic');
    expect(container.querySelector('strong')?.textContent).toBe('bold');
  });

  it('renders inline code', () => {
    const nodes: MarkdownBlockNode[] = [
      paragraph(text('run '), { type: 'inlineCode', value: 'npm install' }),
    ];
    const { container } = render(<MarkdownRenderer nodes={nodes} />);
    const code = container.querySelector('code.squisq-md-inline-code');
    expect(code?.textContent).toBe('npm install');
  });

  it('renders inline icons as FontAwesome elements', () => {
    const { container } = render(<MarkdownRenderer nodes={parseNodes('Open {[github]} repo')} />);
    const icon = container.querySelector('i.fa-brands.fa-github');

    expect(icon).toBeTruthy();
    expect(icon?.getAttribute('data-icon')).toBe('github');
    expect(icon?.getAttribute('aria-hidden')).toBe('true');
    expect(container.textContent).toBe('Open  repo');
    expect(container.innerHTML).not.toContain('{[github]}');
  });

  it('renders a link with target _blank', () => {
    const nodes: MarkdownBlockNode[] = [
      paragraph({
        type: 'link',
        url: 'https://example.com',
        title: 'Example',
        children: [text('click')],
      }),
    ];
    const { container } = render(<MarkdownRenderer nodes={nodes} />);
    const a = container.querySelector('a.squisq-md-link') as HTMLAnchorElement;
    expect(a).toBeTruthy();
    expect(a.href).toContain('example.com');
    expect(a.target).toBe('_blank');
    expect(a.textContent).toBe('click');
  });

  it('renders a link to an accessory-bin file as an inert attachment preview', async () => {
    const { container } = render(
      <MediaContext.Provider value={mediaProviderWith('attachments/brief.md')}>
        <MarkdownRenderer nodes={parseNodes('[Project brief](attachments/brief.md)')} />
      </MediaContext.Provider>,
    );

    await waitFor(() => expect(container.querySelector('.squisq-md-attachment')).toBeTruthy());
    const attachment = container.querySelector('.squisq-md-attachment');
    expect(attachment?.textContent).toBe('Project brief');
    expect(attachment?.getAttribute('data-attachment-path')).toBe('attachments/brief.md');
    expect(container.querySelector('a')).toBeNull();
  });

  it('renders unsafe links as inert text by default', () => {
    const { container } = render(
      <MarkdownRenderer nodes={parseNodes('[x](javascript:alert(1))')} />,
    );
    expect(container.querySelector('a.squisq-md-link')).toBeNull();
    expect(container.querySelector('.squisq-md-link--blocked')?.textContent).toBe('x');
    expect(container.innerHTML).not.toContain('javascript:');
  });

  it('linkSchemes allows a host scheme as a real anchor, never executable ones', () => {
    const nodes = parseNodes('[a](workspace-nav:src%2Fa.ts) [b](javascript:alert(1))');
    const blocked = render(<MarkdownRenderer nodes={nodes} />);
    expect(blocked.container.querySelector('a.squisq-md-link')).toBeNull();

    const allowed = render(<MarkdownRenderer nodes={nodes} linkSchemes={['workspace-nav']} />);
    const a = allowed.container.querySelector('a.squisq-md-link') as HTMLAnchorElement;
    expect(a?.getAttribute('href')).toBe('workspace-nav:src%2Fa.ts');
    // javascript: stays blocked even when a host lists it
    const evil = render(
      <MarkdownRenderer
        nodes={parseNodes('[b](javascript:alert(1))')}
        linkSchemes={['javascript']}
      />,
    );
    expect(evil.container.querySelector('a.squisq-md-link')).toBeNull();
  });

  it.each(['<div><a href="URL">a</a></div>', 'Text <a href="URL">a</a>.'])(
    'linkSchemes covers links written as HTML: %s',
    (html) => {
      const href = (url: string, linkSchemes?: string[]) =>
        render(
          <MarkdownRenderer
            nodes={parseNodes(html.replace('URL', url))}
            linkSchemes={linkSchemes}
          />,
        )
          .container.querySelector('a')
          ?.getAttribute('href') ?? null;
      expect(href('workspace-nav:x')).toBeNull();
      expect(href('workspace-nav:x', ['workspace-nav'])).toBe('workspace-nav:x');
      expect(href('javascript:alert(1)', ['javascript'])).toBeNull();
    },
  );

  it.each(['video', 'audio'])('keeps the muted and loop attributes of <%s>', (tag) => {
    const player = (attrs: string) =>
      render(
        <MarkdownRenderer nodes={parseNodes(`<${tag} src="a.webm" controls${attrs}></${tag}>`)} />,
      ).container.querySelector<HTMLMediaElement>(tag);
    expect(player(' muted loop')).toMatchObject({ muted: true, loop: true });
    expect(player('')).toMatchObject({ muted: false, loop: false });
  });

  it('renders an image', () => {
    const nodes: MarkdownBlockNode[] = [
      paragraph({
        type: 'image',
        url: '/cat.jpg',
        alt: 'A cat',
      }),
    ];
    const { container } = render(<MarkdownRenderer nodes={nodes} />);
    const img = container.querySelector('img.squisq-md-image') as HTMLImageElement;
    expect(img).toBeTruthy();
    expect(img.alt).toBe('A cat');
  });

  it('draws an image resized in the editor at the size it was given', () => {
    const { container } = render(
      <MarkdownRenderer
        nodes={parseNodes('<img alt="Shot" src="/shot.png" width="246" height="280">')}
      />,
    );
    const img = container.querySelector('img.squisq-md-image') as HTMLImageElement;
    expect(img.alt).toBe('Shot');
    expect(img.getAttribute('width')).toBe('246');
    expect(img.getAttribute('height')).toBe('280');
  });

  it('plays a video or a recording referenced with image syntax', async () => {
    const provider: MediaProvider = {
      ...mediaProviderWith('clips/plane.mp4'),
      async resolveUrl(path: string) {
        return `blob:resolved/${path}`;
      },
    };
    const { container } = render(
      <MediaContext.Provider value={provider}>
        <MarkdownRenderer
          nodes={parseNodes(
            'Watch: ![Planing a board](clips/plane.mp4)\n\nListen: ![A brass bell ringing](sounds/bell.mp3)\n\n![A recorded note](audio/note.webm) ![A photo](photo.png)',
          )}
        />
      </MediaContext.Provider>,
    );
    await waitFor(() =>
      expect(container.querySelector('video')?.getAttribute('src')).toBe(
        'blob:resolved/clips/plane.mp4',
      ),
    );
    const video = container.querySelector('.squisq-inline-video-player video') as HTMLVideoElement;
    expect(video.getAttribute('aria-label')).toBe('Planing a board');
    expect(video.controls).toBe(true);
    const audios = [...container.querySelectorAll('.squisq-inline-audio-player audio')];
    expect(audios.map((a) => a.getAttribute('aria-label'))).toEqual([
      'A brass bell ringing',
      'A recorded note',
    ]);
    await waitFor(() =>
      expect(audios[0]?.getAttribute('src')).toBe('blob:resolved/sounds/bell.mp3'),
    );
    // An ordinary picture is still a picture, and no media reference became one.
    const imgs = [...container.querySelectorAll('img.squisq-md-image')];
    expect(imgs.map((i) => i.getAttribute('alt'))).toEqual(['A photo']);
  });

  it('resolves a picture written as HTML through the MediaProvider', async () => {
    const provider: MediaProvider = {
      ...mediaProviderWith('images/logo.png'),
      async resolveUrl(path: string) {
        return `blob:resolved/${path}`;
      },
    };
    const { container } = render(
      <MediaContext.Provider value={provider}>
        <MarkdownRenderer
          nodes={parseNodes(
            '<div align="center"><img class="logo" src="images/logo.png" alt="Logo" width="120"></div>',
          )}
        />
      </MediaContext.Provider>,
    );
    const img = container.querySelector('img');
    await waitFor(() => expect(img?.getAttribute('src')).toBe('blob:resolved/images/logo.png'));
    expect(img?.className).toBe('logo');
    expect(img?.alt).toBe('Logo');
    expect(img?.getAttribute('width')).toBe('120');
  });

  it('drops a media reference whose URL is unsafe', () => {
    const { container } = render(
      <MarkdownRenderer nodes={parseNodes('![x](javascript:alert(1)//clip.mp4)')} />,
    );
    expect(container.querySelector('video, audio, img')).toBeNull();
    expect(container.innerHTML).not.toContain('javascript:');
  });

  it('renders an unordered list', () => {
    const nodes: MarkdownBlockNode[] = [
      {
        type: 'list',
        ordered: false,
        children: [
          { type: 'listItem', children: [paragraph(text('Item A'))] },
          { type: 'listItem', children: [paragraph(text('Item B'))] },
        ],
      },
    ];
    const { container } = render(<MarkdownRenderer nodes={nodes} />);
    const ul = container.querySelector('ul.squisq-md-ul');
    expect(ul).toBeTruthy();
    const items = ul?.querySelectorAll('li');
    expect(items?.length).toBe(2);
    expect(items?.[0]?.textContent).toBe('Item A');
  });

  it('renders an ordered list with start number', () => {
    const nodes: MarkdownBlockNode[] = [
      {
        type: 'list',
        ordered: true,
        start: 3,
        children: [{ type: 'listItem', children: [paragraph(text('Third'))] }],
      },
    ];
    const { container } = render(<MarkdownRenderer nodes={nodes} />);
    const ol = container.querySelector('ol.squisq-md-ol') as HTMLOListElement;
    expect(ol).toBeTruthy();
    expect(ol.start).toBe(3);
  });

  it('renders a task list item with checkbox', () => {
    const nodes: MarkdownBlockNode[] = [
      {
        type: 'list',
        ordered: false,
        children: [
          { type: 'listItem', checked: true, children: [paragraph(text('Done'))] },
          { type: 'listItem', checked: false, children: [paragraph(text('Todo'))] },
        ],
      },
    ];
    const { container } = render(<MarkdownRenderer nodes={nodes} />);
    const checkboxes = container.querySelectorAll('input[type="checkbox"]');
    expect(checkboxes.length).toBe(2);
    expect((checkboxes[0] as HTMLInputElement).checked).toBe(true);
    expect((checkboxes[1] as HTMLInputElement).checked).toBe(false);
    expect(checkboxes[0].getAttribute('aria-label')).toBe('Done');
  });

  it('renders a code block', () => {
    const nodes: MarkdownBlockNode[] = [
      { type: 'code', lang: 'typescript', value: 'const x = 1;' },
    ];
    const { container } = render(<MarkdownRenderer nodes={nodes} />);
    const pre = container.querySelector('pre.squisq-md-code-block');
    expect(pre).toBeTruthy();
    const code = pre?.querySelector('code.language-typescript');
    expect(code?.textContent).toBe('const x = 1;');
  });

  it('keeps fenced-code copy controls off by default', () => {
    const nodes: MarkdownBlockNode[] = [
      { type: 'code', value: '$ node packages/tooling/dist/cli.mjs components' },
    ];
    const { queryByRole } = render(<MarkdownRenderer nodes={nodes} />);
    expect(queryByRole('button', { name: 'Copy code to clipboard' })).toBeNull();
  });

  it('delegates exact fenced code and language to the host clipboard adapter', async () => {
    const code = '$ node packages/tooling/dist/cli.mjs components';
    const onCopyCode = vi.fn(async () => undefined);
    const { getByRole } = render(
      <MarkdownRenderer
        nodes={[{ type: 'code', lang: 'shell', value: code }]}
        showCodeCopyButton
        onCopyCode={onCopyCode}
      />,
    );

    const button = getByRole('button', { name: 'Copy code to clipboard' });
    fireEvent.click(button);

    await waitFor(() => expect(onCopyCode).toHaveBeenCalledWith(code, { language: 'shell' }));
    expect(button.textContent).toBe('Copied');
  });

  it('uses the browser Clipboard API when the host does not supply an adapter', async () => {
    const previousClipboard = Object.getOwnPropertyDescriptor(navigator, 'clipboard');
    const writeText = vi.fn(async () => undefined);
    Object.defineProperty(navigator, 'clipboard', {
      configurable: true,
      value: { writeText },
    });
    try {
      const { getByRole } = render(
        <MarkdownRenderer nodes={[{ type: 'code', value: 'echo browser' }]} showCodeCopyButton />,
      );
      fireEvent.click(getByRole('button', { name: 'Copy code to clipboard' }));
      await waitFor(() => expect(writeText).toHaveBeenCalledWith('echo browser'));
    } finally {
      if (previousClipboard) {
        Object.defineProperty(navigator, 'clipboard', previousClipboard);
      } else {
        Reflect.deleteProperty(navigator, 'clipboard');
      }
    }
  });

  it('renders Mermaid fences as diagrams instead of source markup', async () => {
    const nodes = parseNodes('```mermaid\nflowchart LR\n  a --> b\n```');
    const { container } = render(<MarkdownRenderer nodes={nodes} showCodeCopyButton />);

    await waitFor(() => {
      expect(container.querySelector('.squisq-mermaid-render-svg svg')).not.toBeNull();
    });
    expect(container.querySelector('pre.squisq-md-code-block')).toBeNull();
    expect(container.querySelector('.squisq-md-code-copy')).toBeNull();
    expect(container.textContent).toContain('Rendered graph');
    expect(container.textContent).not.toContain('flowchart LR');
  });

  it('renders a blockquote', () => {
    const nodes: MarkdownBlockNode[] = [
      { type: 'blockquote', children: [paragraph(text('Quoted text'))] },
    ];
    const { container } = render(<MarkdownRenderer nodes={nodes} />);
    const bq = container.querySelector('blockquote.squisq-md-blockquote');
    expect(bq).toBeTruthy();
    expect(bq?.textContent).toBe('Quoted text');
  });

  it('renders a thematic break', () => {
    const nodes: MarkdownBlockNode[] = [
      paragraph(text('Before')),
      { type: 'thematicBreak' },
      paragraph(text('After')),
    ];
    const { container } = render(<MarkdownRenderer nodes={nodes} />);
    expect(container.querySelector('hr.squisq-md-hr')).toBeTruthy();
  });

  it('renders a table', () => {
    const nodes: MarkdownBlockNode[] = [
      {
        type: 'table',
        align: ['left', 'right'],
        children: [
          {
            type: 'tableRow',
            children: [
              { type: 'tableCell', isHeader: true, children: [text('Name')] },
              { type: 'tableCell', isHeader: true, children: [text('Value')] },
            ],
          },
          {
            type: 'tableRow',
            children: [
              { type: 'tableCell', children: [text('A')] },
              { type: 'tableCell', children: [text('1')] },
            ],
          },
        ],
      },
    ];
    const { container } = render(<MarkdownRenderer nodes={nodes} />);
    const table = container.querySelector('table.squisq-md-table');
    expect(table).toBeTruthy();
    expect(table?.querySelectorAll('th').length).toBe(2);
    expect(table?.querySelectorAll('td').length).toBe(2);
  });

  it('renders strikethrough', () => {
    const nodes: MarkdownBlockNode[] = [paragraph({ type: 'delete', children: [text('removed')] })];
    const { container } = render(<MarkdownRenderer nodes={nodes} />);
    const del = container.querySelector('del.squisq-md-del');
    expect(del?.textContent).toBe('removed');
  });

  it('renders a hard break', () => {
    const nodes: MarkdownBlockNode[] = [paragraph(text('line1'), { type: 'break' }, text('line2'))];
    const { container } = render(<MarkdownRenderer nodes={nodes} />);
    expect(container.querySelector('br')).toBeTruthy();
  });

  it('applies custom className', () => {
    const { container } = render(
      <MarkdownRenderer nodes={[paragraph(text('test'))]} className="custom" />,
    );
    expect(container.querySelector('.squisq-md.custom')).toBeTruthy();
  });

  it('sanitizes raw HTML by default', () => {
    const nodes = parseNodes(
      '<div><img src="x.jpg" onerror="alert(1)"><script>alert(1)</script><span onclick="alert(1)">ok</span></div>',
    );
    const { container } = render(<MarkdownRenderer nodes={nodes} />);

    expect(container.querySelector('script')).toBeNull();
    expect(container.querySelector('img')?.getAttribute('src')).toBe('./x.jpg');
    expect(container.querySelector('img')?.getAttribute('onerror')).toBeNull();
    expect(container.querySelector('span')?.getAttribute('onclick')).toBeNull();
    expect(container.textContent).toContain('ok');
    expect(container.textContent).not.toContain('alert(1)');
  });

  it('puts the Markdown between two HTML tags inside the element', () => {
    const source =
      '<details>\n<summary>More</summary>\n\nSome **bold** text.\n\n> quoted\n\nhttps://youtu.be/dQw4w9WgXcQ\n\n</details>\n\nAfter.';
    const { container } = render(<MarkdownRenderer nodes={parseNodes(source)} />);
    const details = container.querySelector('details')!;
    expect(details.querySelector('strong')?.textContent).toBe('bold');
    expect(details.querySelector('blockquote')?.textContent).toBe('quoted');
    expect(details.querySelector('iframe')).not.toBeNull();
    expect(details.textContent).not.toContain('After.');
    expect(container.textContent).not.toContain('\uFFFC');

    const quoted = source.replace(/^/gm, '> ');
    const inQuote = render(<MarkdownRenderer nodes={parseNodes(quoted)} />);
    expect(inQuote.container.querySelector('details strong')).not.toBeNull();

    const stripped = render(<MarkdownRenderer nodes={parseNodes(source)} htmlPolicy="strip" />);
    expect(stripped.container.querySelector('strong')?.textContent).toBe('bold');
  });

  it('strips raw HTML when requested', () => {
    const { container } = render(
      <MarkdownRenderer nodes={parseNodes('<div><span>hidden</span></div>')} htmlPolicy="strip" />,
    );
    expect(container.textContent).not.toContain('hidden');
    expect(container.querySelector('span')).toBeNull();
  });

  it('preserves trusted HTML structure without executable attributes', () => {
    const { container } = render(
      <MarkdownRenderer
        nodes={parseNodes('<div><span class="trusted" onclick="alert(1)">ok</span></div>')}
        htmlPolicy="trusted"
      />,
    );
    const span = container.querySelector('span.trusted');
    expect(span?.getAttribute('onclick')).toBeNull();
  });

  it('blocks executable URLs under the trusted policy', () => {
    // The class keeps the <img> raw HTML, so the walker's URL policy applies.
    const { container } = render(
      <MarkdownRenderer
        nodes={parseNodes(
          '<a href="javascript:alert(1)">bad</a><img class="x" src="javascript:x">',
        )}
        htmlPolicy="trusted"
      />,
    );
    expect(container.querySelector('a')?.getAttribute('href')).toBeNull();
    expect(container.querySelector('img')?.getAttribute('src')).toBeNull();
    // A plain <img> reads as an image node, which the media policy drops
    // just as it drops ![x](javascript:x).
    const plain = render(
      <MarkdownRenderer nodes={parseNodes('<img src="javascript:x">')} htmlPolicy="trusted" />,
    );
    expect(plain.container.querySelector('img')).toBeNull();
  });

  // Host-affecting tags (style/script/…) must never reach the document.
  // A bare <style> applies page-wide (CSS isn't scoped outside shadow DOM
  // / iframes), so an embedded game's <style> in a chat message used to
  // restyle the whole app chrome. Guard it across every policy.
  it('drops a raw <style> by default so it cannot leak onto the host', () => {
    const { container } = render(
      <MarkdownRenderer
        nodes={parseNodes('<div><style>body{font-family:monospace}</style><p>hi</p></div>')}
      />,
    );
    expect(container.querySelector('style')).toBeNull();
    expect(container.textContent).toContain('hi');
    expect(container.textContent).not.toContain('font-family');
  });

  it('drops <style>/<script> even under the trusted policy, keeping safe content', () => {
    const { container } = render(
      <MarkdownRenderer
        nodes={parseNodes(
          '<div class="game"><style>body{font-family:monospace}</style><script>alert(1)</script><p>play</p></div>',
        )}
        htmlPolicy="trusted"
      />,
    );
    expect(container.querySelector('style')).toBeNull();
    expect(container.querySelector('script')).toBeNull();
    expect(container.querySelector('div.game')).toBeTruthy();
    expect(container.textContent).toContain('play');
    expect(container.textContent).not.toContain('font-family');
  });

  // A raw-HTML anchor reconstructed with `target=_blank` and no `rel` hands the
  // destination a live `window.opener` back to this page — reverse tabnabbing,
  // in markup that ships inside customer-exported standalone HTML. Markdown
  // links hardcode `rel="noopener noreferrer"`; raw HTML must not opt out.
  describe('raw-HTML anchor targets', () => {
    const anchor = (html: string): HTMLAnchorElement | null => {
      const { container } = render(
        <MarkdownRenderer nodes={parseNodes(html)} htmlPolicy="trusted" />,
      );
      const a = container.querySelector('a');
      expect(a?.textContent).toBe('x');
      return a;
    };

    it('forces noopener on target=_blank authored without rel', () => {
      const a = anchor('<a href="https://evil.example.test" target="_blank">x</a>');
      expect(a?.getAttribute('target')).toBe('_blank');
      expect(a?.getAttribute('rel')?.split(/\s+/)).toContain('noopener');
    });

    it('preserves an authored rel while adding noopener', () => {
      const a = anchor('<a href="https://example.test" target="_blank" rel="nofollow">x</a>');
      const rel = a?.getAttribute('rel')?.split(/\s+/) ?? [];
      expect(rel).toContain('nofollow');
      expect(rel).toContain('noopener');
    });

    it('does not duplicate an already-correct rel', () => {
      const a = anchor(
        '<a href="https://example.test" target="_blank" rel="noopener noreferrer">x</a>',
      );
      expect(a?.getAttribute('rel')).toBe('noopener noreferrer');
    });

    it('overrides an explicit opener token', () => {
      const a = anchor('<a href="https://evil.example.test" target="_blank" rel="opener">x</a>');
      const rel = a?.getAttribute('rel')?.split(/\s+/) ?? [];
      expect(rel).toContain('noopener');
      expect(rel).not.toContain('opener');
    });

    it('forces noopener on a named target, which also opens a new context', () => {
      const a = anchor('<a href="https://evil.example.test" target="win1">x</a>');
      expect(a?.getAttribute('rel')?.split(/\s+/)).toContain('noopener');
    });

    it('leaves a same-context target alone', () => {
      const a = anchor('<a href="https://example.test" target="_self">x</a>');
      expect(a?.getAttribute('rel')).toBeNull();
    });

    it('leaves an anchor with no target alone', () => {
      const a = anchor('<a href="https://example.test">x</a>');
      expect(a?.getAttribute('rel')).toBeNull();
    });
  });

  it('shows HTML that was parsed with parseHtml: false, under the same policy', () => {
    const { children } = parseMarkdown(
      '<div><style>body{font-family:monospace}</style><p>play</p></div>\n\nPress <kbd>Ctrl</kbd>.',
      { parseHtml: false },
    );
    const { container } = render(<MarkdownRenderer nodes={children} htmlPolicy="trusted" />);
    expect(container.querySelector('style')).toBeNull();
    expect(container.querySelector('.squisq-md-html-block p')?.textContent).toBe('play');
    expect(container.querySelector('kbd')?.textContent).toBe('Ctrl');
    expect(container.textContent).toBe('playPress Ctrl.');
  });

  it.each([
    [
      'elements round their text',
      'Press <kbd>Ctrl</kbd>, <a href="https://example.test">read **more**</a>',
      'Press <span><kbd>Ctrl</kbd></span>, <span><a href="https://example.test">read <strong>more</strong></a></span>',
    ],
    ['nested elements', '<u>a <mark>b</mark></u>', '<span><u>a <mark>b</mark></u></span>'],
    [
      'a summary as the label of its details',
      'a <details><summary>b</summary>c</details>',
      'a <span><details><summary>b</summary>c</details></span>',
    ],
    ['the words of a tag that is not allowed', 'a <font>b</font> c', 'a <span>b</span> c'],
    [
      'what stands in a tag that is not allowed',
      'a <font>b<br>c</font> d',
      'a <span>b<br>c</span> d',
    ],
    ['a script as inert words', 'a <script>b()</script> c', 'a <span>b()</span> c'],
    ['a tag that is never closed', 'a <b>b', 'a <span><b></b></span>b'],
    [
      'tags closed out of order',
      '<b>a<i>b</b>c</i>',
      '<span><b>a<i></i>b</b></span>c<span></span>',
    ],
    [
      'a link in a link as links in a row',
      '<a id="b">c [d](#e)</a>',
      '<span><a id="b"></a></span>c <a href="#e" target="_blank" rel="noopener noreferrer">d</a><span></span>',
    ],
  ])('draws inline HTML: %s', (_name, markdown, html) => {
    const { container } = render(<MarkdownRenderer nodes={parseNodes(markdown)} />);
    expect(container.querySelector('p')?.innerHTML.replace(/ class="[^"]*"/g, '')).toBe(html);
  });

  it('draws the words of a trusted text field, which takes no elements', () => {
    const { container } = render(
      <MarkdownRenderer
        nodes={parseNodes('a <textarea>b *c* d</textarea> e')}
        htmlPolicy="trusted"
      />,
    );
    expect(container.querySelector('textarea')).not.toBeNull();
    expect(container.textContent).toBe('a b c d e');
  });

  it('draws thousands of nested inline tags without running out of stack', () => {
    const { container } = render(
      <MarkdownRenderer
        nodes={parseNodes(`a ${'<b>'.repeat(3000)}deep${'</b>'.repeat(3000)} z`)}
      />,
    );
    expect(container.textContent).toBe('a deep z');
    expect(container.querySelector('b b b')).not.toBeNull();
  });

  it.each([
    ['video', '<video controls><source src="clips/a.mp4" type="video/mp4"></video>'],
    ['video', '<video controls>\n<source src="clips/a.mp4" type="video/mp4">\n</video>'],
    ['video', '<div><video controls><source src="clips/a.mp4"></video></div>'],
    ['video', '<video src="clips/a.mp4" controls></video>'],
    ['audio', '<audio controls><source src="clips/a.mp4"></audio>'],
    ['audio', '<audio src="clips/a.mp4" controls></audio>'],
  ])('plays a raw <%s> from the path a picture would use: %j', (tag, markdown) => {
    const { container } = render(<MarkdownRenderer nodes={parseNodes(markdown)} />);
    const players = container.querySelectorAll<HTMLMediaElement>(tag);
    expect(players).toHaveLength(1);
    expect(players[0]!.getAttribute('src')).toBe('./clips/a.mp4');
    expect(players[0]!.controls).toBe(true);
    expect(container.querySelector('source')).toBeNull();
  });

  it('never plays an unsafe nested source', () => {
    const { container } = render(
      <MarkdownRenderer
        nodes={parseNodes('<video controls><source src="javascript:alert(1)"></video>')}
        htmlPolicy="trusted"
      />,
    );
    expect(container.querySelector('video')).toBeNull();
    expect(container.innerHTML).not.toContain('javascript:');
  });

  it('keeps the spans, numbering and alignment of raw tables and lists', () => {
    const { container } = render(
      <MarkdownRenderer
        nodes={parseNodes(
          '<table><tr><td colspan="2" align="center">Total</td><th rowspan="3" scope="col">H</th></tr></table>\n\n<ol start="5" type="a"><li>x</li><li value="9">y</li></ol>\n\n<div start="3">z</div>',
        )}
      />,
    );
    const cell = container.querySelector('td')!;
    expect([cell.colSpan, cell.align]).toEqual([2, 'center']);
    const header = container.querySelector('th')!;
    expect([header.rowSpan, header.scope]).toEqual([3, 'col']);
    const list = container.querySelector('ol')!;
    expect([list.start, list.type]).toEqual([5, 'a']);
    expect(container.querySelectorAll('li')[1]!.value).toBe(9);
    expect(container.querySelector('div[start]')).toBeNull();
  });

  it('gives a heading the id its attribute block sets', () => {
    const { container } = render(
      <MarkdownRenderer nodes={parseNodes('## Set up {#setup}\n\n## Other')} />,
    );
    expect([...container.querySelectorAll('h2')].map((h) => h.id)).toEqual(['setup', '']);
  });

  it('renders an alert with its title, icon and body instead of a quotation', () => {
    const { container } = render(
      <MarkdownRenderer
        nodes={parseNodes('> [!WARNING] Before you start\n> Back up **first**.\n\n> Just a quote.')}
        theme={THEMES.standard}
      />,
    );
    const alert = container.querySelector<HTMLElement>('.squisq-md-alert-warning')!;
    expect(alert.getAttribute('role')).toBe('note');
    expect(alert.querySelector('.squisq-md-alert-title')?.textContent).toBe('Before you start');
    expect(alert.querySelector('svg')?.getAttribute('aria-hidden')).toBe('true');
    expect(alert.querySelector('strong')?.textContent).toBe('first');
    expect(alert.style.getPropertyValue('--squisq-alert-color')).toBe(
      alertAccent(THEMES.standard, 'warning'),
    );
    expect(container.textContent).not.toContain('[!');
    expect(container.querySelectorAll('blockquote')).toHaveLength(1);
  });

  it('renders a note directive as the same alert, and other directives as before', () => {
    const { container } = render(
      <MarkdownRenderer nodes={parseNodes(':::tip\nUse it.\n:::\n\n:::aside\nText.\n:::')} />,
    );
    expect(container.querySelector('.squisq-md-alert-tip')?.textContent).toBe('TipUse it.');
    expect(container.querySelector('.squisq-md-directive-aside')?.textContent).toBe('Text.');
  });

  it('draws links and pictures by reference as what they stand for', () => {
    const { container } = render(
      <MarkdownRenderer
        nodes={parseNodes(
          'See [this][a], ![a lamp][b] and [that][none].\n\n[a]: https://a.example "A"\n[b]: lamp.png\n',
        )}
      />,
    );
    const link = container.querySelector('a')!;
    expect([link.getAttribute('href'), link.title, link.textContent]).toEqual([
      'https://a.example',
      'A',
      'this',
    ]);
    expect(container.querySelector('img')?.getAttribute('alt')).toBe('a lamp');
    expect(container.textContent).toContain('and [that][none].');
  });

  it('hands every link that is followed to the host', () => {
    const onLinkClick = vi.fn((_href: string, event: { preventDefault(): void }) =>
      event.preventDefault(),
    );
    const { container } = render(
      <MarkdownRenderer
        nodes={parseNodes(
          'A [**bold** link](https://a.example/x) and <a href="/y">another</a>, not this.',
        )}
        onLinkClick={onLinkClick}
      />,
    );
    // `fireEvent` returns false for an event whose default was prevented.
    expect(fireEvent.click(container.querySelector('strong')!)).toBe(false);
    const [, other] = container.querySelectorAll('a');
    const middle = new MouseEvent('auxclick', { bubbles: true, cancelable: true, button: 1 });
    expect(fireEvent(other!, middle)).toBe(false);
    const right = new MouseEvent('auxclick', { bubbles: true, cancelable: true, button: 2 });
    expect(fireEvent(other!, right)).toBe(true);
    expect(fireEvent.click(container.querySelector('p')!)).toBe(true);
    expect(onLinkClick.mock.calls.map(([href]) => href)).toEqual(['https://a.example/x', '/y']);
  });

  it('shows videos as links when the host wants no players', () => {
    const { container } = render(
      <MarkdownRenderer
        videoEmbeds="link"
        nodes={parseNodes(
          '[A film](https://www.youtube.com/watch?v=dQw4w9WgXcQ)\n\n' +
            '<iframe src="https://www.youtube.com/embed/dQw4w9WgXcQ" title="Another"></iframe>\n',
        )}
      />,
    );
    expect(container.querySelector('iframe')).toBeNull();
    expect([...container.querySelectorAll('p > a')].map((a) => a.textContent)).toEqual([
      'A film',
      'Another',
    ]);
    expect(container.querySelectorAll('a')[1]?.getAttribute('href')).toContain(
      'youtube.com/watch?v=dQw4w9WgXcQ',
    );
  });
});
