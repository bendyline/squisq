import { describe, expect, it, vi } from 'vitest';
import { act, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { EditorProvider, useEditorContext } from '../EditorContext';
import { OutlinePanel, OUTLINE_RESPONSIVE_WIDTH } from '../OutlinePanel';
import { mountWriteView } from './mountWriteView';
import './resizeObserverStub';

function renderOutline(markdown: string) {
  return render(
    <EditorProvider initialMarkdown={markdown} initialView="wysiwyg" articleId="test">
      <OutlinePanel />
    </EditorProvider>,
  );
}

function SourceProbe() {
  const { markdownSource } = useEditorContext();
  return <output data-testid="markdown-source">{markdownSource}</output>;
}

function BodyEditProbe() {
  const { markdownSource, setMarkdownSource, isParsing } = useEditorContext();
  return (
    <>
      <button
        type="button"
        onClick={() =>
          setMarkdownSource(markdownSource.replace('Alpha body.', 'Alpha body.\n\nMore body.'))
        }
      >
        Insert body lines
      </button>
      <output data-testid="parse-state">{String(isParsing)}</output>
      <SourceProbe />
    </>
  );
}

function renderOutlineWithSource(markdown: string, readOnly = false) {
  return render(
    <EditorProvider initialMarkdown={markdown} initialView="wysiwyg" articleId="test">
      <OutlinePanel readOnly={readOnly} />
      <SourceProbe />
    </EditorProvider>,
  );
}

function makeDataTransfer(): DataTransfer {
  const values = new Map<string, string>();
  return {
    effectAllowed: 'uninitialized',
    dropEffect: 'none',
    setData: vi.fn((type: string, value: string) => values.set(type, value)),
    getData: vi.fn((type: string) => values.get(type) ?? ''),
    get types() {
      return [...values.keys()];
    },
  } as unknown as DataTransfer;
}

describe('OutlinePanel', () => {
  it('renders the empty placeholder when the doc has no headings', async () => {
    renderOutline('Just a paragraph, no headings.\n');
    expect(await screen.findByText(/add a heading to populate the outline/i)).toBeTruthy();
  });

  it('uses the full responsive outline width when no fixed width is supplied', async () => {
    renderOutline('# A heading\n');
    const panel = await screen.findByTestId('outline-panel');

    expect(OUTLINE_RESPONSIVE_WIDTH).toBe('clamp(260px, 30vw, 460px)');
    expect(panel.style.width).toBe(`var(--squisq-outline-width, ${OUTLINE_RESPONSIVE_WIDTH})`);
    expect(panel.style.flex).toBe(`0 0 var(--squisq-outline-width, ${OUTLINE_RESPONSIVE_WIDTH})`);
  });

  it('renders one row per heading and nests by depth', async () => {
    const md = [
      '# Top Level',
      '',
      '## Subsection A',
      '',
      'Body.',
      '',
      '### Detail',
      '',
      'Body.',
      '',
      '## Subsection B',
      '',
      'Body.',
      '',
    ].join('\n');

    const { container } = renderOutline(md);
    await screen.findByTestId('outline-panel');

    const rows = container.querySelectorAll('.squisq-outline-row');
    expect(rows.length).toBe(4);

    // Depth modifier classes are applied per heading level.
    const depths = Array.from(rows).map((r) => {
      const match = r.className.match(/squisq-outline-row--depth-(\d)/);
      return match ? Number(match[1]) : null;
    });
    expect(depths).toEqual([1, 2, 3, 2]);

    // Heading text is reflected in row labels.
    const labels = Array.from(rows).map((r) => r.textContent?.trim());
    expect(labels).toContain('Top Level');
    expect(labels).toContain('Subsection A');
    expect(labels).toContain('Detail');
    expect(labels).toContain('Subsection B');
  });

  it('shows a template chip on annotated headings', async () => {
    const md = '# Welcome {[title]}\n\nIntro.\n';
    const { container } = renderOutline(md);
    await screen.findByTestId('outline-panel');
    const chip = container.querySelector('.squisq-outline-template-chip');
    expect(chip).not.toBeNull();
    expect(chip!.textContent).toContain('Title');
  });

  it('names a custom type of the document by its label', async () => {
    const templates =
      '{"team-card":{"lb":"Team profile","ly":[{"id":"t","ty":"text","po":{"x":"6%","y":"24%","wd":"42%"},"ct":{"tx":"{title}","sy":{"fz":76,"cl":"#000000"}}}]}}';
    const { container } = renderOutline(
      `---\nsquisq-custom-templates: ${templates}\n---\n\n# Us {[team-card]}\n\n## More {[teem-card]}\n`,
    );
    await screen.findByTestId('outline-panel');
    const chips = [...container.querySelectorAll('.squisq-outline-template-chip')];
    expect(chips.map((chip) => chip.textContent)).toEqual(['Team profile']);
  });

  it('keeps outline controls mounted across body-only parses and uses current heading lines', async () => {
    const source = '# Alpha\n\nAlpha body.\n\n# Bravo\n\nBravo body.\n';
    const { container } = render(
      <EditorProvider initialMarkdown={source} initialView="wysiwyg" articleId="test">
        <OutlinePanel />
        <BodyEditProbe />
      </EditorProvider>,
    );

    await screen.findByRole('button', { name: 'Alpha' });
    await waitFor(() => expect(screen.getByTestId('parse-state').textContent).toBe('false'));
    const originalHandle = container.querySelector('.squisq-outline-drag-handle');
    expect(originalHandle).not.toBeNull();

    fireEvent.click(screen.getByRole('button', { name: 'Insert body lines' }));
    await waitFor(() => {
      expect(screen.getByTestId('markdown-source').textContent).toContain('More body.');
      expect(screen.getByTestId('parse-state').textContent).toBe('false');
    });

    // Body edits — including inserted lines that shift later headings — do not
    // replace the memoized outline tree or transiently remove its drag handles.
    expect(container.querySelector('.squisq-outline-drag-handle')).toBe(originalHandle);

    // The visual snapshot is retained, but mutations still resolve the latest
    // parsed Block so Bravo's shifted source line is the one that gets changed.
    const demoteButtons = screen.getAllByRole('button', {
      name: /demote heading \(currently h1\)/i,
    });
    fireEvent.click(demoteButtons[1]);
    await waitFor(() => {
      expect(screen.getByTestId('markdown-source').textContent).toContain('## Bravo');
    });
  });

  it('drags a section after a sibling and rewrites the underlying markdown', async () => {
    const source = '# Alpha\n\nalpha\n\n# Bravo\n\nbravo\n';
    const expected = '# Bravo\n\nbravo\n\n# Alpha\n\nalpha\n';
    const { container } = renderOutlineWithSource(source);
    const alpha = await screen.findByRole('button', { name: 'Alpha' });
    const bravo = await screen.findByRole('button', { name: 'Bravo' });
    const bravoWrap = bravo.closest<HTMLElement>('.squisq-outline-row-wrap');
    expect(bravoWrap).not.toBeNull();
    vi.spyOn(bravoWrap!, 'getBoundingClientRect').mockReturnValue(new DOMRect(0, 0, 200, 20));
    const transfer = makeDataTransfer();

    fireEvent.dragStart(alpha, { dataTransfer: transfer });
    expect(transfer.effectAllowed).toBe('move');
    expect(transfer.setData).toHaveBeenCalledWith('text/plain', expect.any(String));

    fireEvent.dragOver(bravoWrap!, { dataTransfer: transfer, clientY: 18 });
    expect(transfer.dropEffect).toBe('move');
    expect(bravo.closest('.squisq-outline-item')?.classList).toContain(
      'squisq-outline-item--drop-after',
    );

    fireEvent.drop(bravoWrap!, { dataTransfer: transfer, clientY: 18 });
    expect(container.querySelector('.squisq-outline-item--drop-after')).toBeNull();

    await waitFor(() => {
      expect(screen.getByTestId('markdown-source').textContent).toBe(expected);
      const labels = Array.from(container.querySelectorAll('.squisq-outline-row-text')).map(
        (row) => row.textContent,
      );
      expect(labels).toEqual(['Bravo', 'Alpha']);
    });
  });

  it('goes to and highlights the right section when text precedes the first heading', async () => {
    const source = 'Intro text.\n\n# Alpha\n\na\n\n> # Quoted\n\n# Bravo\n\nb\n';
    const { editor } = await mountWriteView(source, { children: <OutlinePanel /> });
    const scrolledTo: (string | null)[] = [];
    // jsdom has no layout to scroll.
    Element.prototype.scrollIntoView = function scroll(this: Element) {
      scrolledTo.push(this.textContent);
    };
    for (const name of ['Alpha', 'Bravo', '(untitled)'])
      fireEvent.click(await screen.findByRole('button', { name }));
    expect(scrolledTo).toEqual(['Alpha', 'Bravo', 'Intro text.']);

    const activeRow = () =>
      document.querySelector('.squisq-outline-row--current')?.textContent?.trim() ?? null;
    editor.state.doc.descendants((node, pos) => {
      if (node.text === 'a') act(() => void editor.commands.setTextSelection(pos));
    });
    expect(activeRow()).toBe('Alpha');
  });

  it('disables outline mutations in read-only mode', async () => {
    const source = '# Alpha\n\nalpha\n\n# Bravo\n\nbravo\n';
    renderOutlineWithSource(source, true);
    const alpha = await screen.findByRole('button', { name: 'Alpha' });
    const bravo = await screen.findByRole('button', { name: 'Bravo' });
    const bravoWrap = bravo.closest<HTMLElement>('.squisq-outline-row-wrap');
    const transfer = makeDataTransfer();

    expect(alpha.getAttribute('draggable')).toBe('false');
    expect(
      screen
        .getAllByRole('button', { name: /demote heading \(currently h1\)/i })[0]
        .hasAttribute('disabled'),
    ).toBe(true);
    fireEvent.dragStart(alpha, { dataTransfer: transfer });
    fireEvent.drop(bravoWrap!, { dataTransfer: transfer, clientY: 100 });

    expect(screen.getByTestId('markdown-source').textContent).toBe(source);
  });
});
