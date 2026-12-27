import { cleanup, render, waitFor } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';

import { writeCustomTemplatesToFrontmatter } from '@bendyline/squisq/doc';
import type { CustomTemplateDefinition } from '@bendyline/squisq/schemas';
import { DeckReviewApp } from '../deckReview/DeckReviewApp';
import { waitForImages, waitForMermaid } from '../reviewWaits';
import { measureFrame } from '../swatches/measure';

function page(html: string): HTMLElement {
  const root = document.createElement('div');
  root.innerHTML = html;
  return root;
}

async function outcome(wait: Promise<void>): Promise<string> {
  const still = new Promise<string>((resolve) => setTimeout(resolve, 300, 'waiting'));
  return Promise.race([wait.then(() => 'settled'), still]);
}

describe('the review harnesses', () => {
  afterEach(() => {
    cleanup();
    vi.unstubAllGlobals();
    window.history.replaceState(null, '', '/');
  });

  it('stop waiting for a Mermaid diagram once it has failed', async () => {
    const drawing = page('<g class="block-layer--mermaid"></g>');
    expect(await outcome(waitForMermaid(drawing, 1000))).toBe('waiting');
    const failed = page(
      '<g class="block-layer--mermaid"><div class="squisq-mermaid-render-error"></div></g>',
    );
    expect(await outcome(waitForMermaid(failed, 1000))).toBe('settled');
  });

  it('wait for SVG images and for maps that are still loading', async () => {
    const probes: Array<{ onload?: () => void; src?: string }> = [];
    vi.stubGlobal(
      'Image',
      class {
        onload?: () => void;
        constructor() {
          probes.push(this);
        }
        decode = () => Promise.resolve();
      },
    );
    const root = page(
      '<svg><g class="block-layer--map"><text>Loading map...</text></g>' +
        '<image href="cover.png"></image></svg>',
    );
    let done = false;
    const wait = waitForImages(root, 2000).then(() => (done = true));
    await vi.waitFor(() => expect(probes[0]?.src).toBe('cover.png'));
    root.querySelector('text')!.remove();
    await new Promise((resolve) => setTimeout(resolve, 100));
    expect(done).toBe(false);
    probes[0]!.onload!();
    await wait;
    expect(probes).toHaveLength(1);
  });

  it('count an SVG picture as something to look at', () => {
    const frame = page('<svg><g class="block-layer block-layer--svg"><image /></g></svg>');
    expect(measureFrame(frame, { width: 1920, height: 1080 }, []).issues).toEqual([]);
  });

  it('draw a deck’s custom templates', async () => {
    const hero: CustomTemplateDefinition = {
      name: 'hero',
      label: 'Hero',
      viewport: { width: 1920, height: 1080 },
      layers: [
        {
          type: 'text',
          id: 'hero-title',
          content: { text: '{title}', style: { fontSize: 96, color: '#0f172a' } },
          position: { x: '6%', y: '20%', width: '88%' },
        },
      ],
    };
    const markdown = [
      '---',
      `squisq-custom-templates: "${writeCustomTemplatesToFrontmatter([hero])}"`,
      '---',
      '',
      '## Hello {[hero slideLayout=authored]}',
      '',
      'A small editor.',
    ].join('\n');
    vi.stubGlobal('fetch', async (url: string) =>
      url.endsWith('.json') ? new Response('', { status: 404 }) : new Response(markdown),
    );
    // The capture that follows the first render is not under test.
    const ready = new Promise(() => undefined);
    Object.defineProperty(document, 'fonts', { value: { ready }, configurable: true });
    for (const mode of ['plain=1', 'plain=0']) {
      window.history.replaceState(null, '', `/?doc=deck.md&${mode}`);
      const { container, unmount } = render(<DeckReviewApp />);
      await waitFor(() => expect(container.querySelector('.block-layer')).toBeTruthy());
      expect(container.querySelector('[data-layer-id="hero-title"]'), mode).toBeTruthy();
      unmount();
    }
  });
});
