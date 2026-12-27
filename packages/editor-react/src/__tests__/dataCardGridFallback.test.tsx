/**
 * The "always grid, card as fallback" contract: when the grid module fails
 * to load, the DataCardWidget degrades to the compact preview card instead
 * of an error or a blank rectangle. The grid import is mocked to fail for
 * this whole file — the widget's `import('@bendyline/squisq-grid-react')`
 * rejects, `loadGridModule` resolves null, and the preview path runs.
 */

import { render, screen, waitFor } from '@testing-library/react';
import { Editor } from '@tiptap/core';
import StarterKit from '@tiptap/starter-kit';
import { describe, expect, it, vi } from 'vitest';
import { parseMarkdown } from '@bendyline/squisq/markdown';
import { markdownDocToXlsx } from '@bendyline/squisq-formats/xlsx';
import { markdownToTiptap } from '../tiptapBridge';
import { LinkWithTitle } from '../WysiwygEditor';
import { HeadingWithTemplate } from '../TemplateAnnotation';
import { DATA_CARD_KEY, DataCardExtension } from '../dataCard/DataCardExtension';
import { DataCardWidget } from '../dataCard/DataCardWidget';
import { fakeMediaProvider } from './fakeMediaRecorder';
import { trackEditor } from './testEditors';

vi.mock('@bendyline/squisq-grid-react', () => {
  throw new Error('grid module unavailable');
});

const HREF = 'report_files/data/q3.csv';
const CSV = 'Item,Qty\nwidget,2\ngadget,5\n';

function toDataUrl(text: string): string {
  return `data:text/csv;base64,${Buffer.from(text, 'utf8').toString('base64')}`;
}

const makeProvider = (href = HREF) =>
  fakeMediaProvider({
    resolveUrl: async (path) => (path === href ? toDataUrl(CSV) : path),
    listMedia: async () => [{ name: href, mimeType: 'text/csv', size: CSV.length }],
  });

function makeEditor(markdown: string): Editor {
  return trackEditor(
    new Editor({
      extensions: [
        StarterKit.configure({ heading: false }),
        HeadingWithTemplate,
        LinkWithTitle.configure({ openOnClick: false, autolink: false }),
        DataCardExtension.configure({ mediaProvider: () => null, mediaRevision: () => 0 }),
      ],
      content: markdownToTiptap(markdown),
    }),
  );
}

describe('DataCardWidget grid fallback', () => {
  it('renders the compact preview card when the grid module fails to load', async () => {
    const markdown = [`## Q3 {[dataTable src=${HREF}]}`, '', `[q3.csv](${HREF})`].join('\n');
    const editor = makeEditor(markdown);
    const blockId = DATA_CARD_KEY.getState(editor.state)?.entries[0]?.id;
    expect(blockId).toBeDefined();

    const provider = makeProvider();
    render(
      <DataCardWidget
        editor={editor}
        blockId={blockId!}
        getMediaProvider={() => provider}
        getMediaRevision={() => 0}
      />,
    );

    // Identity strip renders immediately …
    expect(screen.getByText('q3.csv')).toBeTruthy();
    // … and the fallback preview table appears once bytes resolve.
    await waitFor(() => {
      expect(screen.getByText('widget')).toBeTruthy();
    });
    expect(screen.getByText('gadget')).toBeTruthy();
    // No grid mounted anywhere.
    expect(document.querySelector('.squisq-data-card-grid')).toBeNull();
  });

  it('previews the sheet, cell and header row that the heading names', async () => {
    const workbook = await markdownDocToXlsx(
      parseMarkdown(
        [
          '# Big\n\n| K | V |\n| --- | --- |\n| big1 | 1 |\n| big2 | 2 |\n| big3 | 3 |',
          '# Rates\n\n| Name | Pct |\n| --- | --- |\n| low | 5 |',
        ].join('\n\n'),
      ),
    );
    const href = 'report_files/data/book.xlsx';
    const editor = makeEditor(
      `## Rates {[dataTable src=${href} sheet=Rates headerRow=false]}\n\n[book.xlsx](${href})`,
    );
    const provider = fakeMediaProvider({
      resolveUrl: async () =>
        `data:application/octet-stream;base64,${Buffer.from(workbook).toString('base64')}`,
      listMedia: async () => [
        { name: href, mimeType: 'application/octet-stream', size: workbook.byteLength },
      ],
    });
    const { container } = render(
      <DataCardWidget
        editor={editor}
        blockId={DATA_CARD_KEY.getState(editor.state)!.entries[0]!.id}
        getMediaProvider={() => provider}
        getMediaRevision={() => 0}
      />,
    );
    await waitFor(() => expect(container.querySelector('tbody')).not.toBeNull());
    const cells = [...container.querySelectorAll('tbody td')].map((cell) => cell.textContent);
    expect(cells).toEqual(['Name', 'Pct', 'low', '5']);
  });

  it('shows a percent-encoded file name the way the person named it', async () => {
    const href = 'report_files/data/q3%20final.csv';
    const markdown = [`## Q3 {[dataTable src=${href}]}`, '', `[q3 final.csv](${href})`].join('\n');
    const editor = makeEditor(markdown);
    const blockId = DATA_CARD_KEY.getState(editor.state)?.entries[0]?.id;
    expect(blockId).toBeDefined();

    const provider = makeProvider(href);
    render(
      <DataCardWidget
        editor={editor}
        blockId={blockId!}
        getMediaProvider={() => provider}
        getMediaRevision={() => 0}
      />,
    );

    const name = document.querySelector('.squisq-data-card-name');
    expect(name?.textContent).toBe('q3 final.csv');
    expect(name?.getAttribute('title')).toBe('report_files/data/q3 final.csv');
    // The encoded href still addresses the bytes.
    await waitFor(() => {
      expect(screen.getByText('widget')).toBeTruthy();
    });
  });
});
