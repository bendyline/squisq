/**
 * useVideoExport preloads the media a document references from what its
 * MediaProvider lists, and hands the capture that map. A host can resolve
 * media it cannot list (a picture beside the document rather than in its
 * media folder, or a document opened on its own whose media is read from
 * disk), so the capture must also get the provider to ask for the rest.
 */
import { act, renderHook } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { Doc, MediaProvider } from '@bendyline/squisq/schemas';

const mocks = vi.hoisted(() => ({
  init: vi.fn(),
}));

vi.mock('../hooks/useFrameCapture.js', () => {
  const handle = {
    init: mocks.init,
    captureFrame: vi.fn(async () => ({ close: vi.fn() })),
    captureCanvasFrame: vi.fn(async () => ({})),
    setCoverVisible: vi.fn(async () => {}),
    destroy: vi.fn(),
  };
  return { useFrameCapture: () => handle };
});

vi.mock('../mainThreadEncoder.js', () => ({
  supportsWebCodecs: () => true,
  probeWebCodecsH264: async () => ({ profile: 'high' as const }),
  H264_PROBE_FLUSH_TIMEOUT_MS: 3_000,
  createEncoder: () => ({
    encodeFrame: vi.fn(async (frame: { close?: () => void }) => frame.close?.()),
    addAudioChunk: vi.fn(),
    finalize: async () => new Uint8Array([0, 0, 0, 1]).buffer,
    close: vi.fn(),
  }),
}));

vi.mock('../workerEncoder.js', () => ({ createWorkerEncoder: vi.fn() }));

import { useVideoExport } from '../hooks/useVideoExport.js';

const doc = {
  articleId: 'media-hook-test',
  duration: 0.1,
  blocks: [
    {
      id: 'b1',
      startTime: 0,
      duration: 0.1,
      audioSegment: 0,
      layers: [
        { id: 'listed', type: 'image', content: { src: 'notes_files/listed.png', alt: 'Listed' } },
        { id: 'beside', type: 'image', content: { src: 'shots/beside.png', alt: 'Beside' } },
      ],
    },
  ],
} as unknown as Doc;

beforeEach(() => {
  vi.clearAllMocks();
  vi.spyOn(URL, 'createObjectURL').mockReturnValue('blob:mp4-output');
  vi.spyOn(URL, 'revokeObjectURL').mockImplementation(() => {});
});

afterEach(() => {
  vi.restoreAllMocks();
});

describe('useVideoExport media preload', () => {
  it('preloads what the provider lists and gives the capture the provider for the rest', async () => {
    let preloaded: string[] = [];
    let captureProvider: unknown;
    mocks.init.mockImplementation(
      async (
        _doc: Doc,
        options: { images?: Map<string, ArrayBuffer>; mediaProvider?: MediaProvider },
      ) => {
        // The hook clears its map once the export ends; read it now.
        preloaded = [...(options.images?.keys() ?? [])];
        captureProvider = options.mediaProvider;
        return 0.1;
      },
    );
    const provider = {
      // Only the media folder is listed; `shots/beside.png` is not.
      listMedia: vi.fn(async () => [
        { name: 'notes_files/listed.png', mimeType: 'image/png', size: 1 },
        { name: 'notes_files/unused.png', mimeType: 'image/png', size: 1 },
      ]),
      resolveUrl: vi.fn(async (src: string) => `data:image/png;base64,${btoa(src)}`),
      addMedia: vi.fn(),
      removeMedia: vi.fn(),
      dispose: vi.fn(),
    } satisfies MediaProvider;

    const hook = renderHook(() => useVideoExport());
    await act(async () => {
      await hook.result.current.startExport(doc, {
        mediaProvider: provider,
        fps: 10,
        audioPolicy: 'omit',
      });
    });

    expect(hook.result.current.error).toBeNull();
    expect(preloaded).toEqual(['notes_files/listed.png']);
    expect(captureProvider).toBe(provider);
    expect(provider.dispose).not.toHaveBeenCalled();
  });
});
