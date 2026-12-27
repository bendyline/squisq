import { describe, expect, it, vi } from 'vitest';
import { fireEvent, render, screen, waitFor } from '@testing-library/react';
import type { MediaProvider } from '@bendyline/squisq/schemas';
import { resolveTheme } from '@bendyline/squisq/schemas';
import { MemoryContentContainer } from '@bendyline/squisq/storage';
import { PlainHtmlPreview } from '../PlainHtmlPreview';
import { fakeMediaProvider } from './fakeMediaRecorder';

function getIframeSrcDoc(): string {
  const iframe = screen.getByTestId('plain-html-preview') as HTMLIFrameElement;
  return iframe.srcdoc;
}

function resolvingTo(prefix: string): MediaProvider {
  return { ...fakeMediaProvider(), resolveUrl: vi.fn(async (ref: string) => prefix + ref) };
}

describe('PlainHtmlPreview', () => {
  it('renders the markdown into the iframe srcDoc', async () => {
    render(<PlainHtmlPreview markdown={'# Hello\n\nWorld'} />);
    await waitFor(() => expect(getIframeSrcDoc()).toContain('<!DOCTYPE html>'));
    const srcdoc = getIframeSrcDoc();
    expect(srcdoc).toContain('<h1>Hello</h1>');
    expect(srcdoc).toContain('<p>World</p>');
  });

  it('refuses scripts via sandbox attribute (allow-same-origin only)', () => {
    render(<PlainHtmlPreview markdown={'hi'} />);
    const iframe = screen.getByTestId('plain-html-preview') as HTMLIFrameElement;
    const sandbox = iframe.getAttribute('sandbox') ?? '';
    expect(sandbox).toContain('allow-same-origin');
    expect(sandbox).not.toContain('allow-scripts');
  });

  it('delegates iframe link clicks with the literal href', () => {
    const onLinkClick = vi.fn();
    render(<PlainHtmlPreview markdown={'[Guide](../guide.md#start)'} onLinkClick={onLinkClick} />);
    const iframe = screen.getByTestId('plain-html-preview') as HTMLIFrameElement;
    const anchor = iframe.contentDocument!.createElement('a');
    anchor.setAttribute('href', '../guide.md#start');
    anchor.textContent = 'Guide';
    iframe.contentDocument!.body.append(anchor);
    fireEvent.load(iframe);

    const event = new MouseEvent('click', { bubbles: true, cancelable: true });
    anchor.dispatchEvent(event);

    expect(onLinkClick).toHaveBeenCalledWith('../guide.md#start');
    expect(event.defaultPrevented).toBe(true);
  });

  it('allows native iframe navigation when the host returns false', () => {
    render(<PlainHtmlPreview markdown={'[Section](#section)'} onLinkClick={() => false} />);
    const iframe = screen.getByTestId('plain-html-preview') as HTMLIFrameElement;
    const anchor = iframe.contentDocument!.createElement('a');
    anchor.setAttribute('href', '#section');
    iframe.contentDocument!.body.append(anchor);
    fireEvent.load(iframe);

    const event = new MouseEvent('click', { bubbles: true, cancelable: true });
    anchor.dispatchEvent(event);

    expect(event.defaultPrevented).toBe(false);
  });

  it('adds host-delegated copy controls to fenced code only when enabled', async () => {
    const codeText = '$ node packages/tooling/dist/cli.mjs components';
    const onCopyCode = vi.fn(async () => undefined);
    render(
      <PlainHtmlPreview
        markdown={`\`\`\`shell\n${codeText}\n\`\`\``}
        showCodeCopyButton
        onCopyCode={onCopyCode}
      />,
    );
    const iframe = screen.getByTestId('plain-html-preview') as HTMLIFrameElement;
    const pre = iframe.contentDocument!.createElement('pre');
    pre.className = 'squisq-code-block';
    const code = iframe.contentDocument!.createElement('code');
    code.className = 'language-shell';
    code.textContent = codeText;
    pre.append(code);
    iframe.contentDocument!.body.append(pre);
    fireEvent.load(iframe);

    const button = iframe.contentDocument!.querySelector<HTMLButtonElement>(
      '.squisq-preview-code-copy',
    );
    expect(button).not.toBeNull();
    button!.click();

    await waitFor(() => expect(onCopyCode).toHaveBeenCalledWith(codeText, { language: 'shell' }));
    expect(button!.textContent).toBe('Copied');
  });

  it('does not add fenced-code copy controls by default', () => {
    render(<PlainHtmlPreview markdown={'```\necho hidden\n```'} />);
    const iframe = screen.getByTestId('plain-html-preview') as HTMLIFrameElement;
    const pre = iframe.contentDocument!.createElement('pre');
    pre.className = 'squisq-code-block';
    pre.append(iframe.contentDocument!.createElement('code'));
    iframe.contentDocument!.body.append(pre);
    fireEvent.load(iframe);

    expect(iframe.contentDocument!.querySelector('.squisq-preview-code-copy')).toBeNull();
  });

  it('globally scrolls the iframe with up and down arrows when enabled', () => {
    render(<PlainHtmlPreview markdown={'# Scroll me'} globalKeyboardShortcuts />);
    const iframe = screen.getByTestId('plain-html-preview') as HTMLIFrameElement;
    const scrollBy = vi.fn();
    Object.defineProperty(iframe.contentWindow, 'scrollBy', {
      configurable: true,
      value: scrollBy,
    });

    fireEvent.keyDown(document, { key: 'ArrowDown' });
    fireEvent.keyDown(document, { key: 'ArrowUp' });

    expect(scrollBy).toHaveBeenNthCalledWith(1, { top: 64, behavior: 'smooth' });
    expect(scrollBy).toHaveBeenNthCalledWith(2, { top: -64, behavior: 'smooth' });
  });

  it('applies pre-resolved images via the images prop', async () => {
    render(
      <PlainHtmlPreview
        markdown={'![a](a.jpg)'}
        images={new Map([['a.jpg', 'data:image/png;base64,AAA']])}
      />,
    );
    await waitFor(() => expect(getIframeSrcDoc()).toContain('src="data:image/png;base64,AAA"'));
  });

  it('resolves image URLs through the supplied mediaProvider', async () => {
    const provider = resolvingTo('blob:resolved/');
    render(<PlainHtmlPreview markdown={'![a](cat.jpg)'} mediaProvider={provider} />);
    await waitFor(() => {
      expect(getIframeSrcDoc()).toContain('src="blob:resolved/cat.jpg"');
    });
    expect(provider.resolveUrl).toHaveBeenCalledWith('cat.jpg');
  });

  it('does not resolve external URLs through the provider', async () => {
    const provider = resolvingTo('blob:should-not-fire/');
    render(
      <PlainHtmlPreview markdown={'![ext](https://example.com/x.jpg)'} mediaProvider={provider} />,
    );
    await waitFor(() => {
      expect(getIframeSrcDoc()).toContain('src="https://example.com/x.jpg"');
    });
    expect(provider.resolveUrl).not.toHaveBeenCalled();
  });

  it('applies the supplied theme to the iframe document', async () => {
    const theme = resolveTheme('warm-earth');
    render(<PlainHtmlPreview markdown={'# Hi'} theme={theme} />);
    await waitFor(() =>
      expect(getIframeSrcDoc()).toContain(`--plain-bg: ${theme.colors.background};`),
    );
    const srcdoc = getIframeSrcDoc();
    expect(srcdoc).toContain(`--plain-primary: ${theme.colors.primary};`);
    expect(srcdoc).toContain('--plain-body-font:');
  });

  it('does not add remote Google Fonts to the sandboxed preview', async () => {
    const theme = resolveTheme('documentary');
    render(<PlainHtmlPreview markdown={'# Hi'} theme={theme} />);
    await waitFor(() => expect(getIframeSrcDoc()).toContain('<!DOCTYPE html>'));
    expect(getIframeSrcDoc()).not.toContain('fonts.googleapis.com');
  });

  it('resolves raw HTML <img> tags too (resized image case)', async () => {
    const provider = resolvingTo('blob:r/');
    render(
      <PlainHtmlPreview
        markdown={'<img alt="resized" src="resized.png" width="194">'}
        mediaProvider={provider}
      />,
    );
    await waitFor(() => {
      expect(getIframeSrcDoc()).toContain('src="blob:r/resized.png"');
    });
  });

  it('shows what the export will: icons as SVG, block tags left out', async () => {
    render(
      <PlainHtmlPreview
        markdown={'## Notes\n\nRated {[fa-solid:star]} by readers {[statHighlight]}'}
      />,
    );
    await waitFor(() => expect(getIframeSrcDoc()).toContain('<svg class="squisq-icon"'), {
      timeout: 10_000,
    });
    expect(getIframeSrcDoc()).not.toContain('{[');
  });

  it('never goes back to a document older than the one on screen', async () => {
    const icon = '{[fa-solid:star]}';
    const { rerender } = render(<PlainHtmlPreview markdown={`Document A ${icon}`} />);
    await waitFor(() => expect(getIframeSrcDoc()).toContain('<svg class="squisq-icon"'), {
      timeout: 10_000,
    });
    rerender(<PlainHtmlPreview markdown="Document B" />);
    await waitFor(() => expect(getIframeSrcDoc()).toContain('Document B'));

    rerender(<PlainHtmlPreview markdown={`Document C ${icon}`} />);
    expect(getIframeSrcDoc()).toContain('Document C');
    await waitFor(() => expect(getIframeSrcDoc()).toContain('<svg class="squisq-icon"'));
    expect(getIframeSrcDoc()).toContain('Document C');
  });

  it("fills a data table from the workspace's data file", async () => {
    const container = new MemoryContentContainer();
    await container.writeFile(
      'data/q3.csv',
      Uint8Array.from('Region,Revenue\nNorth,120\n', (c) => c.charCodeAt(0)),
    );
    render(
      <PlainHtmlPreview
        markdown={'## Q3 {[dataTable src=data/q3.csv]}\n\n[q3.csv](data/q3.csv)'}
        container={container}
      />,
    );
    await waitFor(() => expect(getIframeSrcDoc()).toContain('<td>North</td><td>120</td>'), {
      timeout: 10_000,
    });
  });
});
