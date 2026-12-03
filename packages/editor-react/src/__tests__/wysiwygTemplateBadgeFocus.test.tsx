import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { EditorProvider } from '../EditorContext';
import { WysiwygEditor } from '../WysiwygEditor';

const originalElementsFromPoint = document.elementsFromPoint;
const originalElementFromPoint = document.elementFromPoint;

beforeEach(() => {
  Object.defineProperty(document, 'elementsFromPoint', {
    configurable: true,
    value: () => [],
  });
  Object.defineProperty(document, 'elementFromPoint', {
    configurable: true,
    value: () => null,
  });
});

afterEach(() => {
  cleanup();
  Object.defineProperty(document, 'elementsFromPoint', {
    configurable: true,
    value: originalElementsFromPoint,
  });
  Object.defineProperty(document, 'elementFromPoint', {
    configurable: true,
    value: originalElementFromPoint,
  });
});

function renderEditor() {
  render(
    <EditorProvider
      initialMarkdown={'# Heading {[title]}\n\nBody text.\n'}
      initialView="wysiwyg"
      blockTagVisibility="always"
    >
      <WysiwygEditor />
    </EditorProvider>,
  );
}

async function chooseQuote() {
  const search = await screen.findByRole('searchbox', { name: 'Search block types' });
  await waitFor(() => expect(document.activeElement).toBe(search));

  fireEvent.click(screen.getByRole('button', { name: /^Quote\b/ }));

  await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull());
}

describe('WysiwygEditor inline block-type picker focus', () => {
  it('restores document focus after choosing a block type with the pointer', async () => {
    renderEditor();

    const editor = await screen.findByTestId('wysiwyg-editor');
    const badge = await screen.findByTitle('Change block type');
    // The badge opens on click; its mousedown only preserves the selection.
    // A pointer click reports a non-zero click count.
    fireEvent.mouseDown(badge);
    fireEvent.click(badge, { detail: 1 });

    await chooseQuote();
    await waitFor(() => expect(document.activeElement).toBe(editor));
  });

  it('returns focus to the badge after choosing a block type from the keyboard', async () => {
    renderEditor();

    const badge = await screen.findByTitle('Change block type');
    // Enter or Space on a native button fires a click with detail 0.
    fireEvent.click(badge, { detail: 0 });

    await chooseQuote();
    // Choosing a block type re-renders the heading, so look the badge up again.
    await waitFor(() =>
      expect(document.activeElement).toBe(screen.getByTitle('Change block type')),
    );
  });
});
