/**
 * Nothing in a read-only shell changes the document. Tiptap runs commands on
 * an editor that is not editable, so each control has to be left out.
 */
import { useEffect } from 'react';
import { DEFAULT_THEME, VIEWPORT_PRESETS } from '@bendyline/squisq/schemas';
import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { afterEach, describe, expect, it } from 'vitest';
import { EditorProvider, useEditorContext } from '../EditorContext';
import type { EditorContextValue } from '../EditorContext';
import { EditorShell } from '../EditorShell';
import { ActiveSlideProvider, useReportActiveSlide } from '../slideshow/ActiveSlide';
import { SlideBlockTypeControl } from '../slideshow/SlideBlockTypeControl';
import './resizeObserverStub';

afterEach(cleanup);

const live: { ctx: EditorContextValue | null } = { ctx: null };
function Probe() {
  live.ctx = useEditorContext();
  return null;
}

describe('<EditorShell readOnly> in the Write view', () => {
  async function mount(readOnly: boolean) {
    render(
      <EditorShell
        key={String(readOnly)}
        initialMarkdown={'Hello\n'}
        initialView="wysiwyg"
        readOnly={readOnly}
        toolbarSlotRight={<Probe />}
      />,
    );
    await waitFor(() => expect(live.ctx!.tiptapEditor).not.toBeNull());
  }

  it('has no formatting or insert buttons, and Ctrl+K opens nothing', async () => {
    const commands = ['Heading 1', 'Bullet list', /^Bold/, 'Insert'];
    await mount(false);
    for (const name of commands) {
      expect(screen.queryAllByRole('button', { name }).length, String(name)).toBeGreaterThan(0);
    }
    cleanup();

    await mount(true);
    for (const name of commands) {
      expect(screen.queryAllByRole('button', { name }), String(name)).toHaveLength(0);
    }
    fireEvent.keyDown(live.ctx!.tiptapEditor!.view.dom, { key: 'k', ctrlKey: true });
    expect(screen.queryByRole('dialog', { name: 'Insert link' })).toBeNull();
  });
});

describe('the slide type picker of a read-only document', () => {
  function FirstSlide() {
    const blockId = useEditorContext().doc?.blocks[0]?.id ?? null;
    const report = useReportActiveSlide();
    useEffect(
      () => report(blockId ? { blockId, isCover: false, generated: false } : null),
      [blockId, report],
    );
    return (
      <SlideBlockTypeControl
        compact={false}
        activeTheme={DEFAULT_THEME}
        activeViewport={VIEWPORT_PRESETS.landscape}
      />
    );
  }
  const picker = () => screen.getByRole('button', { name: /^Slide/ });

  it('shows the type but does not offer to change it', async () => {
    const control = (readOnly: boolean) => (
      <EditorProvider
        key={String(readOnly)}
        readOnly={readOnly}
        initialMarkdown={'## Slide\n\nBody\n'}
        initialView="preview"
      >
        <Probe />
        <ActiveSlideProvider>
          <FirstSlide />
        </ActiveSlideProvider>
      </EditorProvider>
    );
    render(control(false));
    await waitFor(() => expect(picker().getAttribute('aria-disabled')).toBeNull());
    const type = picker().textContent;
    cleanup();

    render(control(true));
    await waitFor(() => expect(picker().title).toBe('This document is read-only.'));
    expect(picker().getAttribute('aria-disabled')).toBe('true');
    expect(picker().textContent).toBe(type);
  });
});
