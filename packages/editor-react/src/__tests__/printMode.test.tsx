import { useRef, type ComponentProps } from 'react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { MediaContext } from '@bendyline/squisq-react';
import { EditorProvider, useEditorContext } from '../EditorContext';
import { PreviewPanel } from '../PreviewPanel';
import { PreviewSettingsProvider, usePreviewSettings } from '../PreviewControls';
import {
  PresentationModeControl,
  PresentationModeProvider,
} from '../presentation/PresentationMode';
import {
  PrintModeControl,
  PrintModeProvider,
  PrintPreviewToolbar,
  usePrintMode,
} from '../print/PrintMode';

function ModeToolbar() {
  const printMode = usePrintMode();
  if (printMode.active) return <PrintPreviewToolbar />;
  return (
    <>
      <PresentationModeControl />
      <PrintModeControl />
    </>
  );
}

function ModeChooser() {
  const settings = usePreviewSettings();
  return (
    <>
      <button type="button" onClick={() => settings.setSelectedDisplayMode('page')}>
        Document mode
      </button>
      <button type="button" onClick={() => settings.setSelectedDisplayMode('linear')}>
        Page mode
      </button>
    </>
  );
}

function Harness() {
  const { doc } = useEditorContext();
  const rootRef = useRef<HTMLDivElement>(null);
  return (
    <div ref={rootRef} data-testid="shell">
      <PreviewSettingsProvider doc={doc}>
        <PresentationModeProvider rootRef={rootRef}>
          <PrintModeProvider rootRef={rootRef}>
            <ModeChooser />
            <ModeToolbar />
            <PreviewPanel />
          </PrintModeProvider>
        </PresentationModeProvider>
      </PreviewSettingsProvider>
    </div>
  );
}

function renderHarness(
  markdown = '# Print deck\n\nOpening copy.\n\n## Second slide\n\nMore copy.',
  host: Pick<ComponentProps<typeof EditorProvider>, 'fenceRenderers' | 'wikiLinks'> = {},
) {
  return render(
    <MediaContext.Provider value={null}>
      <EditorProvider initialMarkdown={markdown} initialView="preview" {...host}>
        <Harness />
      </EditorProvider>
    </MediaContext.Provider>,
  );
}

afterEach(() => {
  cleanup();
  document.body.classList.remove('squisq-printing');
  vi.restoreAllMocks();
});

describe('print preview mode', () => {
  it('replaces the presentation controls and lays out the complete slideshow at 1, 2, or 9 slides per page', async () => {
    const { container } = renderHarness();

    await waitFor(() => expect(screen.getByRole('button', { name: 'Print' })).toBeTruthy());
    fireEvent.click(screen.getByRole('button', { name: 'Print' }));

    const shell = screen.getByTestId('shell');
    await waitFor(() => expect(shell.dataset.printPreview).toBe('true'));
    expect(screen.queryByRole('button', { name: /^Present:/ })).toBeNull();
    expect(screen.getByLabelText('Print preview controls')).toBeTruthy();

    await waitFor(() => {
      expect(container.querySelectorAll('.squisq-print-slide-cell').length).toBeGreaterThan(1);
    });
    const slideCount = container.querySelectorAll('.squisq-print-slide-cell').length;
    expect(container.querySelectorAll('.squisq-print-sheet').length).toBe(slideCount);

    fireEvent.click(screen.getByRole('button', { name: '2 slides per page' }));
    expect(container.querySelectorAll('.squisq-print-sheet').length).toBe(
      Math.ceil(slideCount / 2),
    );

    fireEvent.click(screen.getByRole('button', { name: '9 slides per page' }));
    expect(container.querySelectorAll('.squisq-print-sheet').length).toBe(
      Math.ceil(slideCount / 9),
    );

    const print = vi.spyOn(window, 'print').mockImplementation(() => undefined);
    fireEvent.click(screen.getByRole('button', { name: 'Print' }));
    expect(print).toHaveBeenCalledOnce();
    expect(document.body.classList.contains('squisq-printing')).toBe(true);
    fireEvent(window, new Event('afterprint'));
    expect(document.body.classList.contains('squisq-printing')).toBe(false);

    fireEvent.click(screen.getByRole('button', { name: 'Close' }));
    expect(shell.hasAttribute('data-print-preview')).toBe(false);
    expect(screen.getByRole('button', { name: /^Present:/ })).toBeTruthy();
  });

  it('prints the isolated clean-HTML document when Document mode is active', async () => {
    renderHarness();
    fireEvent.click(screen.getByRole('button', { name: 'Document mode' }));
    fireEvent.click(screen.getByRole('button', { name: 'Print' }));

    const frame = await screen.findByTestId('plain-html-preview');
    await waitFor(() => {
      expect((frame as HTMLIFrameElement).srcdoc).toContain('Opening copy.');
    });
    const frameWindow = (frame as HTMLIFrameElement).contentWindow!;
    const print = vi.spyOn(frameWindow, 'print').mockImplementation(() => undefined);
    fireEvent.click(screen.getByRole('button', { name: 'Print' }));

    expect(print).toHaveBeenCalledOnce();
    expect(document.body.classList.contains('squisq-printing')).toBe(false);
  });

  async function openPrintPreview() {
    fireEvent.click(await screen.findByRole('button', { name: 'Print' }));
    await screen.findByLabelText('Print preview controls');
  }

  it('prints the cover in the appearance the document chose', async () => {
    const { container } = renderHarness(
      '---\ntitle: Harbor plan\nsquisq-cover-template: bigText\n---\n\n# Print deck\n\nCopy.',
    );
    await openPrintPreview();

    const cover = container.querySelector('.squisq-print-slide-cell');
    expect(cover?.textContent).toMatch(/harbor plan/i);
    expect(cover?.querySelector('[data-layer-id^="bigtext-"]')).not.toBeNull();
  });

  it('prints the dashboard on one sheet in Dashboard mode', async () => {
    const { container } = renderHarness(
      '---\ndisplay-mode: dashboard\nsquisq-dashboard-style: card\n---\n\n' +
        '# Harbor plan\n\nOpening copy.\n\n## Second section\n\nMore copy.',
    );
    await openPrintPreview();

    expect(container.querySelectorAll('.squisq-print-sheet')).toHaveLength(1);
    const dashboard = container.querySelector<HTMLElement>('.squisq-print-sheet .squisq-dashboard');
    expect(dashboard?.dataset.dashboardStyle).toBe('card');
    expect(dashboard?.querySelectorAll('.squisq-dashboard__cell').length).toBeGreaterThan(1);
  });

  it("prints the host's fence widgets and wiki links", async () => {
    renderHarness('# Plan\n\nSee [[Budget]].\n\n```gauge\n75\n```', {
      fenceRenderers: { gauge: ({ value }) => <output data-testid="gauge">{value}</output> },
      wikiLinks: { exists: async () => true, open: async () => undefined },
    });
    await openPrintPreview();
    fireEvent.click(screen.getByRole('button', { name: 'Page mode' }));
    expect((await screen.findByTestId('gauge')).textContent).toBe('75');

    fireEvent.click(screen.getByRole('button', { name: 'Document mode' }));
    const frame = await screen.findByTestId<HTMLIFrameElement>('plain-html-preview');
    await waitFor(() => expect(frame.srcdoc).toMatch(/<a [^>]*>Budget<\/a>/));
  });

  it.each(['2024', 'true'])(
    'shows and prints Document mode for a document titled %s',
    async (title) => {
      renderHarness(`---\ntitle: ${title}\n---\n\nOpening copy.`);
      const frameTitle = () =>
        /<title>(.*?)<\/title>/.exec(
          screen.queryByTestId<HTMLIFrameElement>('plain-html-preview')?.srcdoc ?? '',
        )?.[1];

      fireEvent.click(screen.getByRole('button', { name: 'Document mode' }));
      await waitFor(() => expect(frameTitle()).toBe(title));
      fireEvent.click(screen.getByRole('button', { name: 'Print' }));
      await screen.findByLabelText('Print preview controls');
      await waitFor(() => expect(frameTitle()).toBe(title));
    },
  );
});
