import { describe, expect, it } from 'vitest';
import type { Doc } from '@bendyline/squisq/schemas';
import {
  collectDocumentMediaReferences,
  resolveExportMediaResourcePolicy,
} from '../hooks/useVideoExport.js';

describe('video export media resource loading', () => {
  it('collects document references', () => {
    const doc = {
      blocks: [{ layers: [{ type: 'image', src: 'used.png' }] }],
      audioTrack: { segments: [{ src: './narration.mp3' }] },
    } as unknown as Doc;
    const references = collectDocumentMediaReferences(doc);
    expect(references).toContain('used.png');
    expect(references).toContain('narration.mp3');
  });

  it('allows a provider-backed recording larger than the old 64 MiB ceiling', () => {
    const recordingBytes = 384 * 1024 * 1024;

    expect(resolveExportMediaResourcePolicy(recordingBytes).maxBytes).toBe(recordingBytes);
  });

  it('preserves an explicit host resource limit', () => {
    expect(
      resolveExportMediaResourcePolicy(384 * 1024 * 1024, { maxBytes: 96 * 1024 }).maxBytes,
    ).toBe(96 * 1024);
  });
});
