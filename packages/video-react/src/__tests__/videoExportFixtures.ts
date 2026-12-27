import { vi } from 'vitest';
import type { Doc } from '@bendyline/squisq/schemas';
import type { VideoExportResult } from '../hooks/useVideoExport';

export function minimalDoc(overrides: Partial<Doc> = {}): Doc {
  return {
    articleId: 'export-test',
    duration: 5,
    blocks: [{ id: 'b1', startTime: 0, duration: 5, audioSegment: 0, layers: [] }],
    audio: { segments: [] },
    ...overrides,
  };
}

/** An MP4 export under way, unless `overrides` says otherwise. */
export function exportResult(overrides: Partial<VideoExportResult> = {}): VideoExportResult {
  return {
    state: 'encoding',
    progress: 40,
    phase: '',
    currentFrameTime: null,
    processingFps: null,
    duration: 5,
    outputFormat: 'mp4',
    backend: 'webcodecs',
    downloadUrl: null,
    outputBlob: null,
    fileSize: 0,
    audioIncluded: false,
    audioSkippedReason: null,
    error: null,
    elapsed: 2,
    estimatedRemaining: 0,
    startExport: vi.fn(async () => {}),
    cancel: vi.fn(),
    reset: vi.fn(),
    ...overrides,
  };
}

/** A finished export that has not been saved. */
export function completedExport(outputFormat: 'mp4' | 'gif' = 'mp4'): VideoExportResult {
  return exportResult({
    state: 'complete',
    progress: 100,
    outputFormat,
    downloadUrl: 'blob:export',
    outputBlob: new Blob(['video'], { type: `video/${outputFormat}` }),
    fileSize: 5,
  });
}
