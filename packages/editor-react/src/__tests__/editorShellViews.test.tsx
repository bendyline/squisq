/**
 * Which views and block tools `<EditorShell>` offers: a host's own views beside or
 * instead of squisq's, and an editor for documents that are only read as text.
 */
import { afterEach, describe, expect, it, vi } from 'vitest';
import { cleanup, fireEvent, render, screen, within } from '@testing-library/react';
import { useEditorContext, type ViewPreferences } from '../EditorContext';
import type { HostView } from '../hostViews';
import type { EditingTool } from '../toolbar/editingTools';
import './resizeObserverStub';

vi.mock('../RawEditor', () => ({ RawEditor: () => <div data-testid="source" /> }));
vi.mock('../WysiwygEditor', () => ({ WysiwygEditor: () => <div data-testid="write" /> }));
vi.mock('../PreviewPanel', () => ({ PreviewPanel: () => <div data-testid="built-in" /> }));

import { EditorShell, type EditorShellProps } from '../EditorShell';

afterEach(cleanup);

const MARKDOWN = '# One\n\nFirst block.\n\n## Two\n\nSecond block.\n';

function Proof() {
  return <p>Proof of {useEditorContext().markdownSource.length} characters</p>;
}
const PROOF: readonly HostView[] = [
  {
    key: 'proof',
    label: 'Proof sheets',
    shortLabel: 'Proof',
    icon: 'fa-solid fa-file-lines',
    summary: 'See the sheets as the press sets them.',
    render: () => <Proof />,
  },
];

const TOOLS: readonly EditingTool[] = ['bold', 'footnote', 'pageBreak', 'link'];

const show = (props: Partial<EditorShellProps> = {}) =>
  render(<EditorShell initialMarkdown={MARKDOWN} initialView="wysiwyg" {...props} />);
const viewButton = () => screen.getByRole('button', { name: /^View: / });
function openMenu(): HTMLElement {
  fireEvent.click(viewButton());
  return screen.getByRole('menu', { name: 'View' });
}
const names = (group: HTMLElement) =>
  within(group)
    .getAllByRole('menuitemradio')
    .map((item) => item.querySelector('.squisq-view-mode-menu-label')?.textContent);
const press = (digit: string) =>
  fireEvent.keyDown(screen.getByTestId('write'), {
    key: digit,
    code: `Digit${digit}`,
    ctrlKey: true,
    shiftKey: true,
  });

describe('<EditorShell> hostViews', () => {
  it('lists a host view after squisq’s and shows it in place of the editing surface', () => {
    show({ hostViews: PROOF });
    const use = within(openMenu()).getByRole('group', { name: 'Use' });
    expect(names(use)[0]).toBe('Slideshow');
    expect(names(use).pop()).toBe('Proof sheets');

    fireEvent.click(within(use).getByRole('menuitemradio', { name: 'Proof sheets' }));
    expect(screen.getByTestId('host-view').textContent).toBe(
      `Proof of ${MARKDOWN.length} characters`,
    );
    expect(screen.queryByTestId('built-in')).toBeNull();
    // The editor stays mounted behind it.
    expect(screen.getByTestId('write').closest('[hidden]')).not.toBeNull();
    expect(viewButton().getAttribute('aria-label')).toBe('View: Proof sheets');
  });

  it('leaves the host view when one of squisq’s is chosen', () => {
    show({ hostViews: PROOF });
    fireEvent.click(within(openMenu()).getByRole('menuitemradio', { name: 'Proof sheets' }));
    fireEvent.click(within(openMenu()).getByRole('menuitemradio', { name: 'Document' }));
    expect(screen.queryByTestId('host-view')).toBeNull();
    expect(screen.getByTestId('built-in')).toBeDefined();
    expect(viewButton().getAttribute('aria-label')).toBe('View: Document');
  });

  it('offers only the host’s when squisq’s are off, from the keyboard too', () => {
    show({ hostViews: PROOF, showPlayTab: false });
    const lone = within(openMenu()).getByRole('group', { name: 'Use' });
    expect(names(lone)).toEqual(['Proof sheets']);
    // Nothing else to come back to, so no mark says so.
    expect(within(lone).getByRole('menuitemradio').getAttribute('aria-checked')).toBe('false');
    press('3');
    expect(screen.getByTestId('host-view')).toBeDefined();
    press('1');
    expect(screen.queryByTestId('host-view')).toBeNull();
    expect(screen.getByTestId('write').closest('[hidden]')).toBeNull();
  });

  it('starts in the host’s view when asked to, and in Write when there is none', () => {
    const { unmount } = show({
      hostViews: PROOF,
      showPlayTab: false,
      initialView: 'preview',
    });
    expect(screen.getByTestId('host-view')).toBeDefined();
    // squisq's preview controls say nothing about a host's view.
    expect(screen.queryByRole('button', { name: 'Print' })).toBeNull();
    unmount();
    show({ showPlayTab: false, initialView: 'preview' });
    expect(viewButton().getAttribute('aria-label')).toBe('View: Write');
  });
});

describe('<EditorShell> allowBlockTools', () => {
  it('leaves out the block views, previews, tags, layouts and the block count', () => {
    show({ allowBlockTools: false });
    const menu = openMenu();
    expect(names(within(menu).getByRole('group', { name: 'Edit' }))).toEqual(['Write', 'Source']);
    expect(within(menu).queryByRole('group', { name: 'Show block tags' })).toBeNull();
    expect(within(menu).queryByRole('menuitemcheckbox', { name: 'Block previews' })).toBeNull();
    expect(within(menu).getByRole('menuitemcheckbox', { name: 'Status bar' })).toBeDefined();
    expect(screen.queryByRole('button', { name: 'Custom layouts' })).toBeNull();
    expect(screen.getByRole('button', { name: 'Document settings' })).toBeDefined();
    expect(document.querySelector('.squisq-status-words')).not.toBeNull();
    expect(document.querySelector('.squisq-status-blocks')).toBeNull();
  });

  it('offers the named tools only, and footnotes and page breaks only when named', () => {
    const entries = () => {
      fireEvent.click(screen.getByRole('button', { name: 'Insert' }));
      return screen.getAllByRole('menuitem').map((item) => item.textContent);
    };
    const { unmount } = show();
    expect(screen.getByRole('button', { name: 'Inline code' })).toBeDefined();
    const all = entries();
    expect(all).toContain('Chart');
    expect(all).toContain('Code Snippet');
    expect(all).not.toContain('Footnote');
    expect(all).not.toContain('Page break');
    unmount();

    show({ editingTools: TOOLS });
    expect(screen.getByRole('button', { name: /^Bold/ })).toBeDefined();
    expect(screen.queryByRole('button', { name: 'Inline code' })).toBeNull();
    expect(screen.queryByRole('button', { name: 'Horizontal rule' })).toBeNull();
    expect(entries()).toEqual(['Link', 'Footnote', 'Page break']);
  });

  it('has no document actions at all once Document settings is off as well', () => {
    const { unmount } = show({ allowDocumentSettings: false });
    expect(screen.queryByRole('button', { name: 'Document settings' })).toBeNull();
    expect(screen.queryByRole('button', { name: 'Header and footer' })).toBeNull();
    expect(screen.getByRole('button', { name: 'Custom layouts' })).toBeDefined();
    unmount();
    show({ allowBlockTools: false, allowDocumentSettings: false });
    expect(document.querySelector('.squisq-toolbar-document-actions')).toBeNull();
  });

  it('says what the host has to say of the document in place of the counts', () => {
    show({ statusBarSlotDocument: <Proof /> });
    const bar = document.querySelector('.squisq-status-doc');
    expect(bar?.textContent).toBe(`Proof of ${MARKDOWN.length} characters`);
  });

  it('has no Panes column once the status bar toggle is off as well', () => {
    show({ allowBlockTools: false, allowStatusBarToggle: false });
    expect(openMenu().querySelector('[data-view-menu-column="panes"]')).toBeNull();
    expect(document.querySelector('.squisq-status-bar')).not.toBeNull();
  });

  it('keeps to whole text whatever a stored preference says, and hands the preference back', () => {
    const stored: ViewPreferences = {
      layoutMode: 'block',
      blockTagVisibility: 'always',
      inlinePreview: true,
    };
    const onViewPreferencesChange = vi.fn();
    let seen: unknown;
    function Probe() {
      const { layoutMode, blockTagVisibility, inlinePreviewVisible } = useEditorContext();
      seen = { layoutMode, blockTagVisibility, inlinePreviewVisible };
      return null;
    }
    show({
      allowBlockTools: false,
      viewPreferences: stored,
      onViewPreferencesChange,
      toolbarSlotRight: <Probe />,
    });
    expect(seen).toEqual({
      layoutMode: 'document',
      blockTagVisibility: 'none',
      inlinePreviewVisible: false,
    });
    fireEvent.click(within(openMenu()).getByRole('menuitemcheckbox', { name: 'Outline' }));
    expect(onViewPreferencesChange).toHaveBeenLastCalledWith(
      expect.objectContaining({ ...stored, outline: true }),
    );
  });
});
