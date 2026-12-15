import { describe, it, expect, vi } from 'vitest';
import { fireEvent, render, screen } from '@testing-library/react';
import type { EditorShellProps } from '../EditorShell';
import { HeaderFooterDialog } from '../headerFooter/HeaderFooterDialog';
import {
  applyHeaderFooterToSource,
  normalizeHeaderFooterValue,
  readHeaderFooterFromSource,
} from '../headerFooter/headerFooterSource';

// The dialog's editors are full EditorShells; a textarea stands in for each,
// with a toolbar button that, like the real toolbar's, names no type.
vi.mock('../EditorShell', () => ({
  EditorShell: (props: EditorShellProps) => (
    <>
      <textarea
        aria-label={props.ariaLabel}
        data-inline-only={String(props.showFormattingControls === 'inline')}
        defaultValue={props.initialMarkdown}
        onChange={(event) => props.onChange?.(event.target.value)}
      />
      <button aria-label={`${props.ariaLabel} bold`}>B</button>
    </>
  ),
}));

const SOURCE = '---\ntitle: Report\nsquisq-footer: "Page {[page]} of {[pages]}"\n---\n\n# Body\n';

describe('header/footer source helpers', () => {
  it('reads both values from the frontmatter', () => {
    expect(readHeaderFooterFromSource(SOURCE)).toEqual({
      header: '',
      footer: 'Page {[page]} of {[pages]}',
    });
    expect(readHeaderFooterFromSource('# No frontmatter\n')).toEqual({ header: '', footer: '' });
  });

  it('drops the blank line the editor writes between rows', () => {
    expect(normalizeHeaderFooterValue('Acme | Q3\n\nDraft\n')).toBe('Acme | Q3\nDraft');
  });

  it('writes both keys in one edit, quoting and removing as needed', () => {
    const next = applyHeaderFooterToSource(SOURCE, 'Acme | Q3', '');
    expect(next).toBe('---\ntitle: Report\nsquisq-header: Acme | Q3\n---\n\n# Body\n');
    const multi = applyHeaderFooterToSource('# Body\n', 'One\n\nTwo', '{[date]}');
    expect(multi).toBe(
      '---\nsquisq-header: |-\n  One\n  Two\nsquisq-footer: "{[date]}"\n---\n# Body\n',
    );
  });
});

describe('<HeaderFooterDialog>', () => {
  it('opens on the current values and saves an edit', async () => {
    const onSave = vi.fn();
    const onClose = vi.fn();
    render(<HeaderFooterDialog markdownSource={SOURCE} onSave={onSave} onClose={onClose} />);

    expect(screen.getByRole('dialog', { name: 'Header and footer' })).toBeTruthy();
    const header = (await screen.findByRole('textbox', { name: 'Header' })) as HTMLTextAreaElement;
    const footer = (await screen.findByRole('textbox', { name: 'Footer' })) as HTMLTextAreaElement;
    expect(header.value).toBe('');
    expect(footer.value).toBe('Page {[page]} of {[pages]}');

    fireEvent.change(header, { target: { value: '**Acme** | Q3' } });
    fireEvent.click(screen.getByRole('button', { name: 'Save' }));

    expect(onSave).toHaveBeenCalledOnce();
    expect(onSave.mock.calls[0][0]).toContain('squisq-header: "**Acme** | Q3"');
    // A value that only contains brackets is valid YAML unquoted.
    expect(onSave.mock.calls[0][0]).toContain('squisq-footer: Page {[page]} of {[pages]}');
    expect(onClose).toHaveBeenCalledOnce();
  });

  it('removes a key whose editor was cleared', async () => {
    const onSave = vi.fn();
    render(<HeaderFooterDialog markdownSource={SOURCE} onSave={onSave} onClose={() => {}} />);
    fireEvent.change(await screen.findByRole('textbox', { name: 'Footer' }), {
      target: { value: '' },
    });
    fireEvent.click(screen.getByRole('button', { name: 'Save' }));
    expect(onSave.mock.calls[0][0]).not.toContain('squisq-footer');
  });

  it('writes nothing when nothing changed, or on Cancel', async () => {
    const onSave = vi.fn();
    const onClose = vi.fn();
    const { unmount } = render(
      <HeaderFooterDialog markdownSource={SOURCE} onSave={onSave} onClose={onClose} />,
    );
    await screen.findByRole('textbox', { name: 'Footer' });
    fireEvent.click(screen.getByRole('button', { name: 'Save' }));
    expect(onSave).not.toHaveBeenCalled();
    unmount();

    render(<HeaderFooterDialog markdownSource={SOURCE} onSave={onSave} onClose={onClose} />);
    fireEvent.change(await screen.findByRole('textbox', { name: 'Header' }), {
      target: { value: 'X' },
    });
    fireEvent.click(screen.getByRole('button', { name: 'Cancel' }));
    expect(onSave).not.toHaveBeenCalled();
  });

  // The editors' toolbar buttons once submitted the dialog's form, saving and
  // closing it at the first click on Bold or Insert.
  it('keeps the dialog open when an editor toolbar button is pressed', async () => {
    const onSave = vi.fn();
    const onClose = vi.fn();
    render(<HeaderFooterDialog markdownSource={SOURCE} onSave={onSave} onClose={onClose} />);
    fireEvent.change(await screen.findByRole('textbox', { name: 'Header' }), {
      target: { value: 'Acme' },
    });
    fireEvent.click(screen.getByRole('button', { name: 'Header bold' }));
    expect(onSave).not.toHaveBeenCalled();
    expect(onClose).not.toHaveBeenCalled();
  });

  // A band is one line of inline Markdown: no headings, lists or block inserts.
  it('gives each editor the inline formatting toolbar', async () => {
    render(<HeaderFooterDialog markdownSource={SOURCE} onSave={() => {}} onClose={() => {}} />);
    for (const name of ['Header', 'Footer']) {
      const editor = await screen.findByRole('textbox', { name });
      expect(editor.getAttribute('data-inline-only')).toBe('true');
    }
  });

  it('previews the band with sample numbers', async () => {
    render(<HeaderFooterDialog markdownSource={SOURCE} onSave={() => {}} onClose={() => {}} />);
    const preview = await screen.findByLabelText('Footer preview');
    expect(preview.textContent).toBe('Page 3 of 12');
    expect(screen.getByText('No header')).toBeTruthy();
  });
});
