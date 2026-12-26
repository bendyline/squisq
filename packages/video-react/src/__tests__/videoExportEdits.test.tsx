/**
 * The export dialog and clips whose audio edits (noise removal, loudness)
 * could not be rendered: the export would use their original sound.
 */
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { act, fireEvent, render } from '@testing-library/react';
import { parseMediaFx } from '@bendyline/squisq/mediaEdit';
import type { MediaEditRenderManager } from '../mediaEdit/mediaEditRenderManager';
import type { VideoExportConfig } from '../hooks/useVideoExport';
import { exportResult, minimalDoc } from './videoExportFixtures';

const useVideoExportMock = vi.hoisted(() => vi.fn());
vi.mock('../hooks/useVideoExport', () => ({ useVideoExport: useVideoExportMock }));

import { VideoExportModal } from '../VideoExportModal';

const doc = minimalDoc({
  documentMedia: [
    {
      id: 'take',
      src: 'audio/take.webm',
      kind: 'audio',
      startAt: 0,
      anchor: 'document',
      edits: { fx: parseMediaFx('denoise:0.8')! },
    },
  ],
});

/** A manager whose one render has failed until `retry` is called. */
function managerWithFailedRender() {
  let failed = true;
  return {
    whenReady: vi.fn(async () => {}),
    retry: vi.fn(() => {
      failed = false;
    }),
    status: vi.fn(() => ({
      key: 'k',
      state: failed ? ('failed' as const) : ('ready' as const),
      ...(failed ? { error: 'decode failed' } : {}),
    })),
    processedAudio: vi.fn(),
  };
}

function renderModal(config: Partial<VideoExportConfig> = {}) {
  const manager = managerWithFailedRender();
  const view = render(
    <VideoExportModal
      doc={doc}
      mediaEditRenders={manager as unknown as MediaEditRenderManager}
      defaultConfig={config}
      onClose={() => {}}
    />,
  );
  const click = (name: string) =>
    act(async () => {
      fireEvent.click(view.getByRole('button', { name }));
    });
  return { ...view, manager, click };
}

describe('VideoExportModal with a failed audio edit', () => {
  let startExport: ReturnType<typeof vi.fn>;
  beforeEach(() => {
    const idle = exportResult({ state: 'idle' });
    startExport = vi.mocked(idle.startExport);
    useVideoExportMock.mockReturnValue(idle);
  });

  it('says which edit is missing before it exports the original sound', async () => {
    const { click, getByRole, queryByRole } = renderModal();
    await click('Export Video');
    expect(getByRole('alert').textContent).toMatch(/audio\/take\.webm.*decode failed/);
    expect(startExport).not.toHaveBeenCalled();

    await click('Export with original audio');
    expect(startExport).toHaveBeenCalledOnce();
    expect(queryByRole('alert')).toBeNull();
  });

  it('renders the edit again on request, then exports', async () => {
    const { click, manager } = renderModal();
    await click('Export Video');
    await click('Try again');
    expect(manager.retry).toHaveBeenCalledWith(doc.documentMedia![0]);
    expect(startExport).toHaveBeenCalledOnce();
  });

  it('does not ask when the export carries no sound', async () => {
    for (const config of [{ audioPolicy: 'omit' }, { outputFormat: 'gif' }] as const) {
      startExport.mockClear();
      const { click, unmount } = renderModal(config);
      await click('outputFormat' in config ? 'Export GIF' : 'Export Video');
      expect(startExport).toHaveBeenCalledOnce();
      unmount();
    }
  });
});
