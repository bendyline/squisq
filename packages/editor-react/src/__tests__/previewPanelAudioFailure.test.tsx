import { render, renderHook, screen, waitFor } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { parseMarkdown } from '@bendyline/squisq/markdown';
import { MemoryContentContainer } from '@bendyline/squisq/storage';

const resolveAudioMapping = vi.hoisted(() =>
  vi.fn(async () => {
    throw new Error('timing.json is corrupt');
  }),
);

vi.mock('@bendyline/squisq/doc', async (importOriginal) => ({
  ...(await importOriginal<typeof import('@bendyline/squisq/doc')>()),
  resolveAudioMapping,
}));

import { markdownToDoc } from '@bendyline/squisq/doc';
import { EditorProvider } from '../EditorContext';
import { PreviewPanel } from '../PreviewPanel';
import { usePreviewProjection } from '../usePreviewProjection';
import { DocPreviewSettings } from './DocPreviewSettings';

afterEach(() => vi.restoreAllMocks());

describe('PreviewPanel optional audio mapping', () => {
  it('still previews data files, and logs the narration it could not read', async () => {
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => {});
    const sidecar = 'report_files/data/report.csv';
    const container = new MemoryContentContainer();
    await container.writeFile(
      sidecar,
      new TextEncoder().encode('Name,Value\nNorthland,100\n'),
      'text/csv',
    );
    const doc = markdownToDoc(
      parseMarkdown(`# Totals {[dataTable src=${sidecar}]}\n\n[report.csv](${sidecar})\n`),
    );
    const { result } = renderHook(() => usePreviewProjection(doc, '', container));
    await waitFor(() =>
      expect(JSON.stringify(result.current?.playerDoc.blocks)).toContain('Northland'),
    );
    expect(String(warn.mock.calls[0])).toContain('timing.json is corrupt');
  });

  it('keeps the synchronous preview when audio discovery rejects', async () => {
    const container = new MemoryContentContainer();
    render(
      <EditorProvider initialMarkdown={'# Preview\n\nBody'} initialView="preview">
        <DocPreviewSettings>
          <PreviewPanel workspaceContainer={container} />
        </DocPreviewSettings>
      </EditorProvider>,
    );
    await waitFor(() => expect(resolveAudioMapping).toHaveBeenCalled());
    await waitFor(() => {
      expect(screen.getByTestId('preview-panel').textContent).not.toContain('No content');
    });
  });
});
