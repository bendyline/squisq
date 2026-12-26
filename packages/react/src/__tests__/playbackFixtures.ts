import type { PlaybackActions, PlaybackState } from '../types';

export function makeState(overrides: Partial<PlaybackState> = {}): PlaybackState {
  return {
    isPlaying: false,
    currentTime: 0,
    totalDuration: 60,
    currentBlockIndex: 0,
    totalBlocks: 4,
    docProgress: 0,
    hasCaptions: false,
    captionsEnabled: false,
    captionMode: 'off',
    currentSegmentIndex: 0,
    currentSegmentName: null,
    currentBlock: null,
    ...overrides,
  };
}

export const noopActions: PlaybackActions = {
  toggle: () => {},
  restart: () => {},
  seekTo: () => {},
  setCaptionsEnabled: () => {},
  cycleCaptionMode: () => {},
};
