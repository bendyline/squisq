/**
 * A preview is a still: in a theme whose statistics count up, it shows the
 * number the count ends on, not the 0 it starts from.
 */

import { describe, expect, it } from 'vitest';
import { render, waitFor } from '@testing-library/react';
import { EditorProvider } from '../EditorContext';
import { BlockPreviewList } from '../BlockPreviewList';
import { BlockPreviewPanel } from '../BlockPreviewPanel';
import { InlinePreviewGutter } from '../InlinePreviewGutter';
import { DocPreviewSettings } from './DocPreviewSettings';

const STAT =
  '---\nsquisq-theme: bold\n---\n\n## Customers {[statHighlight stat="4,200" description="active customers"]}\n';

describe('statistics in previews', () => {
  it.each([
    ['the block panel', <BlockPreviewPanel key="panel" />],
    ['the block list', <BlockPreviewList key="list" />],
    ['the gutter beside the text', <InlinePreviewGutter key="gutter" />],
  ])('show their final number in %s', async (_name, preview) => {
    const { container } = render(
      <EditorProvider initialMarkdown={STAT} initialView="wysiwyg" articleId="test">
        <DocPreviewSettings>{preview}</DocPreviewSettings>
      </EditorProvider>,
    );
    await waitFor(() => expect(container.textContent).toContain('4,200'));
  });
});
