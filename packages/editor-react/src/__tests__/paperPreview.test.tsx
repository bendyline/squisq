/** A document with page setup is shown, and printed, on its real pages. */
import { useRef } from 'react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { act, cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import type { PaperLayout } from '@bendyline/squisq-formats/layout';
import { EditorProvider, useEditorContext } from '../EditorContext';
import { PaperPreview } from '../paper/PaperPreview';
import type { PaperPreviewOptions } from '../paper/paperPages';
import { printedSheets } from '../paper/printedSheets';
import { PresentationModeProvider } from '../presentation/PresentationMode';
import { PreviewPanel } from '../PreviewPanel';
import { PreviewSettingsProvider, usePreviewSettings } from '../PreviewControls';
import { PrintModeProvider, usePrintMode } from '../print/PrintMode';

const PAGED = `---
squisq-page-setup:
  size: a5
  footer: '{[page]}'
---

# Contents

::toc

::page-break

# Scope

See [the site](https://example.com) and :ref{to=terms show=page}.

::::section{size=letter pages=lower-roman start=3}
# Terms

Last words.
::::
`;

const sheets = (): HTMLElement[] => screen.queryAllByRole('group', { name: /^Page / });

async function shown(markdown: string, more: Partial<Parameters<typeof PaperPreview>[0]> = {}) {
  const view = render(<PaperPreview markdown={markdown} {...more} />);
  await waitFor(() => expect(sheets().length).toBeGreaterThan(0));
  return view;
}

afterEach(() => {
  cleanup();
  document.body.classList.remove('squisq-printing');
  vi.restoreAllMocks();
});

describe('PaperPreview', () => {
  it('draws each page in its own size, with its own number', async () => {
    await shown(PAGED);
    expect(sheets().map((sheet) => sheet.getAttribute('aria-label'))).toEqual([
      'Page 1',
      'Page 2',
      'Page iii',
    ]);
    expect(sheets().map((sheet) => sheet.getAttribute('viewBox'))).toEqual([
      '0 0 419.55 595.3',
      '0 0 419.55 595.3',
      '0 0 612 792',
    ]);
  });

  it('announces headings as headings and hides what only leads the eye', async () => {
    await shown(PAGED);
    expect(
      screen.getAllByRole('heading', { level: 1 }).map((heading) => heading.textContent),
    ).toEqual(['Contents', 'Scope', 'Terms']);
    const [contents] = sheets();
    const dots = [...contents!.querySelectorAll('text[aria-hidden]')];
    expect(dots.length).toBeGreaterThan(0);
    expect(dots.every((text) => /^\.+$/.test(text.textContent ?? ''))).toBe(true);
  });

  it('follows links inside the document itself, and hands others to the host', async () => {
    const onLinkClick = vi.fn(() => true);
    await shown(PAGED, { onLinkClick });
    const root = screen.getByTestId('paper-preview');
    root.scrollTo = vi.fn();
    fireEvent.click(root.querySelector('a[href="#terms"]')!);
    expect(root.scrollTo).toHaveBeenCalledWith(expect.objectContaining({ behavior: 'smooth' }));
    expect(onLinkClick).not.toHaveBeenCalled();

    const outside = root.querySelector('a[href="https://example.com"]')!;
    expect(fireEvent.click(outside)).toBe(false);
    expect(onLinkClick).toHaveBeenCalledWith('https://example.com');
  });

  it('lists what the author should check', async () => {
    await shown(`${PAGED}\nSee :ref{to=nowhere}.\n`);
    expect(screen.getByText('One thing to check')).toBeTruthy();
    expect(screen.getByText(/leads to "nowhere"/)).toBeTruthy();
  });

  it('keeps the pages it has until an edit is set', async () => {
    const onPages = vi.fn<(layout: PaperLayout) => void>();
    const { rerender } = await shown(PAGED, { onPages });
    rerender(<PaperPreview markdown={`${PAGED}\nMore.\n`} onPages={onPages} />);
    expect(sheets()).toHaveLength(3);
    await waitFor(() => expect(onPages).toHaveBeenCalledTimes(2));
    expect(sheets()).toHaveLength(4);
  });
});

describe('the sheets a printer is asked for', () => {
  it('has a rule for each size of paper', () => {
    const page = { width: 612, height: 792 };
    const rules = printedSheets({
      pages: [page, page, { width: 419.55, height: 595.3 }] as PaperLayout['pages'],
    });
    expect(rules.match(/@page/g)).toHaveLength(2);
    expect(rules).toContain('@page sheet-612x792 { size: 612pt 792pt; margin: 0; }');
    expect(rules).toContain("[data-sheet='419_55x595_3'] { page: sheet-419_55x595_3; }");
  });
});

// ── In the editor ────────────────────────────────────────────────────────

function Controls() {
  const { setSelectedDisplayMode } = usePreviewSettings();
  const { open, print } = usePrintMode();
  return (
    <>
      <button onClick={() => setSelectedDisplayMode('page')}>Document</button>
      <button onClick={() => void open()}>Open print</button>
      <button onClick={print}>Print now</button>
    </>
  );
}

function Shell({ paperPreview }: { paperPreview?: PaperPreviewOptions }) {
  const { doc } = useEditorContext();
  const rootRef = useRef<HTMLDivElement>(null);
  return (
    <div ref={rootRef}>
      <PreviewSettingsProvider doc={doc}>
        <PresentationModeProvider rootRef={rootRef}>
          <PrintModeProvider rootRef={rootRef}>
            <Controls />
            <PreviewPanel paperPreview={paperPreview} />
          </PrintModeProvider>
        </PresentationModeProvider>
      </PreviewSettingsProvider>
    </div>
  );
}

async function openDocument(markdown: string, paperPreview?: PaperPreviewOptions) {
  render(
    <EditorProvider initialMarkdown={markdown} initialView="preview">
      <Shell paperPreview={paperPreview} />
    </EditorProvider>,
  );
  await act(async () => fireEvent.click(screen.getByText('Document')));
}

describe('the Document view', () => {
  it('shows pages for a document that has page setup, and prints them', async () => {
    await openDocument(PAGED);
    await waitFor(() => expect(sheets()).toHaveLength(3));
    expect(screen.queryByTestId('plain-html-preview')).toBeNull();

    const print = vi.spyOn(window, 'print').mockImplementation(() => undefined);
    await act(async () => fireEvent.click(screen.getByText('Open print')));
    await waitFor(() => expect(sheets()).toHaveLength(3));
    await waitFor(() =>
      expect(document.querySelector('style')?.textContent ?? '').toContain('@page sheet-612x792'),
    );
    fireEvent.click(screen.getByText('Print now'));
    expect(print).toHaveBeenCalledTimes(1);
    expect(document.body.classList.contains('squisq-printing')).toBe(true);
  });

  it('shows any other document as it always did', async () => {
    await openDocument('# Plain\n\nText.\n');
    await waitFor(() => expect(screen.getByTestId('plain-html-preview')).toBeTruthy());
    expect(screen.queryByTestId('paper-preview')).toBeNull();
  });

  it('shows pages for every document when the host gives its exports paper settings', async () => {
    await openDocument('# Plain\n\nText.\n', { paper: { page: { width: 300, height: 400 } } });
    await waitFor(() => expect(sheets()).toHaveLength(1));
    expect(sheets()[0]!.getAttribute('viewBox')).toBe('0 0 300 400');
  });
});
