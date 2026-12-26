import { vi } from 'vitest';
import { renderHook } from '@testing-library/react';
import type { NarrationScript } from '@bendyline/squisq/narration';
import {
  useNarrationRecorder,
  type UseNarrationRecorderOptions,
} from '../teleprompter/recording/useNarrationRecorder';
import type { MicAnalysisHandle } from '../teleprompter/useMicAnalysis';
import { FakeStream } from './fakeMediaRecorder';

const script: NarrationScript = {
  sourceText: 'hello there',
  tokens: [],
  blocks: [],
  totalSyllables: 0,
  cumulativeSyllables: [0],
};

function micHandle(): MicAnalysisHandle {
  const stream = new FakeStream() as unknown as MediaStream;
  return {
    status: 'live',
    stream,
    error: null,
    start: vi.fn(async () => stream),
    stop: vi.fn(),
  } as unknown as MicAnalysisHandle;
}

/** The narration recorder over a live fake microphone. */
export function renderNarrationRecorder(overrides: Partial<UseNarrationRecorderOptions> = {}) {
  return renderHook(() =>
    useNarrationRecorder({
      mic: micHandle(),
      getScript: () => script,
      getWordPos: () => 0,
      getMicDeviceId: () => null,
      ...overrides,
    }),
  );
}
