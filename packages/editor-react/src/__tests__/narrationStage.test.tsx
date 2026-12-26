/**
 * NarrationStage extraction regression: the component renders the full
 * prompter stage — surface, control rail, record slot, review bar — from a
 * NarrationStageHandle alone, and the host-facing knobs (`showSelfView`,
 * `showCameraToggleInRecordSlot`) suppress exactly the chrome the Record
 * media dialog replaces with its own.
 */
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { act, cleanup, render, renderHook, screen } from '@testing-library/react';
import { parseMarkdown } from '@bendyline/squisq/markdown';
import { markdownToDoc } from '@bendyline/squisq/doc';
import { buildNarrationScript } from '@bendyline/squisq/narration';
import { DEFAULT_THEME } from '@bendyline/squisq/schemas';
import { NarrationStage } from '../teleprompter/NarrationStage';
import { EditorProvider } from '../EditorContext';
import {
  useNarrationStage,
  type NarrationStageHandle,
  type TeleprompterRecordingDeps,
} from '../teleprompter/useNarrationStage';
import type { TeleprompterController } from '../teleprompter/useTeleprompter';
import type { FloatingWindowHandle } from '../teleprompter/useFloatingWindow';
import type {
  NarrationRecorderController,
  NarrationRecorderState,
  NarrationTake,
} from '../teleprompter/recording/useNarrationRecorder';
import { DEFAULT_TELEPROMPTER_PREFS } from '../teleprompter/types';
import { FakeAudioContext, fakeMediaProvider, stubRecorderGlobals } from './fakeMediaRecorder';

const doc = markdownToDoc(parseMarkdown('# Section\n\nOne two three four.\n'));
const script = buildNarrationScript(doc);

const recording: TeleprompterRecordingDeps = {
  mediaProvider: fakeMediaProvider(),
  container: null,
  markdownSource: '# Section\n\nOne two three four.\n',
  setMarkdownSource: vi.fn(),
  bumpMediaRevision: vi.fn(),
};

function stubController(): TeleprompterController {
  return {
    script,
    transport: 'stopped',
    countdownRemaining: null,
    wordPos: 0,
    micLevel: 0,
    voiceActive: false,
    mic: {
      status: 'idle',
      error: null,
      stream: null,
      sampleRate: null,
      devices: [],
      start: vi.fn(async () => null),
      stop: vi.fn(),
      subscribeHop: vi.fn(() => () => {}),
    },
    prefs: DEFAULT_TELEPROMPTER_PREFS,
    setPrefs: vi.fn(),
    play: vi.fn(),
    countIn: vi.fn(async () => true),
    pause: vi.fn(),
    restart: vi.fn(),
    nudge: vi.fn(),
    seekToToken: vi.fn(),
    subscribeTick: vi.fn(() => () => {}),
    handleKeyDown: vi.fn(),
  };
}

function stubFloat(): FloatingWindowHandle {
  return {
    tier: 'docked',
    isOpen: false,
    supportedTiers: ['popup'],
    portalTarget: null,
    canvasSink: null,
    open: vi.fn(async () => {}),
    close: vi.fn(),
  };
}

function stubRecorder(state: NarrationRecorderState): NarrationRecorderController {
  return {
    state,
    error: null,
    recordedBytes: 0,
    maxRecordingBytes: 90 * 1024 * 1024,
    limitReached: false,
    withCamera: false,
    setWithCamera: vi.fn(),
    cameraStream: null,
    take: null,
    start: vi.fn(async () => {}),
    stop: vi.fn(async () => {}),
    retake: vi.fn(),
    discard: vi.fn(),
    beginSave: vi.fn(),
    finishSave: vi.fn(),
  };
}

function stubTake(overrides: Partial<NarrationTake> = {}): NarrationTake {
  return {
    audioBlob: new Blob(['audio']),
    audioMime: 'audio/webm',
    audioExt: '.webm',
    cameraBlob: null,
    cameraMime: null,
    cameraExt: null,
    durationSec: 30,
    cameraOffsetSec: undefined,
    trace: { samples: [] },
    alignment: null,
    script,
    ...overrides,
  };
}

function stubHandle(overrides: Partial<NarrationStageHandle> = {}): NarrationStageHandle {
  return {
    controller: stubController(),
    float: stubFloat(),
    recorder: stubRecorder('idle'),
    recording,
    saveNotice: null,
    dismissSaveNotice: vi.fn(),
    handleSave: vi.fn(async () => {}),
    handleRetake: vi.fn(),
    handleDiscard: vi.fn(),
    reviewAudioUrl: null,
    handleReviewTimeUpdate: vi.fn(),
    ...overrides,
  };
}

beforeEach(() => {
  let nextUrl = 0;
  Object.defineProperty(URL, 'createObjectURL', {
    configurable: true,
    value: vi.fn(() => 'blob:narration-backup-' + nextUrl++),
  });
  Object.defineProperty(URL, 'revokeObjectURL', { configurable: true, value: vi.fn() });
});

afterEach(() => {
  cleanup();
  vi.restoreAllMocks();
});

describe('NarrationStage', () => {
  it('renders the surface, full control rail, and record slot from the handle', () => {
    render(<NarrationStage stage={stubHandle()} theme={DEFAULT_THEME} />);

    expect(document.querySelectorAll('[data-token-idx]').length).toBe(script.tokens.length);
    expect(screen.getByTestId('teleprompter-controls')).toBeTruthy();
    expect(screen.getByRole('button', { name: 'Start prompter' })).toBeTruthy();
    expect(screen.getByRole('button', { name: 'Restart prompter' })).toBeTruthy();
    expect(screen.getByText('Voice pace')).toBeTruthy();
    expect(screen.getByText('Mirror')).toBeTruthy();
    expect(screen.getByText('Pop out')).toBeTruthy();
    // Record slot (recording deps present, idle state) with its camera toggle.
    expect(screen.getByTestId('teleprompter-record')).toBeTruthy();
    expect(screen.getByText('Camera')).toBeTruthy();
  });

  it('hides the record slot entirely without recording deps', () => {
    render(<NarrationStage stage={stubHandle({ recording: null })} theme={DEFAULT_THEME} />);
    expect(screen.queryByTestId('teleprompter-record')).toBeNull();
  });

  it('showCameraToggleInRecordSlot={false} hides the slot camera checkbox only', () => {
    render(
      <NarrationStage
        stage={stubHandle()}
        theme={DEFAULT_THEME}
        showCameraToggleInRecordSlot={false}
      />,
    );
    expect(screen.getByTestId('teleprompter-record')).toBeTruthy();
    expect(screen.queryByText('Camera')).toBeNull();
  });

  it('showRecordSlot/showTransportPlay={false} strip only the dialog-owned controls', () => {
    render(
      <NarrationStage
        stage={stubHandle()}
        theme={DEFAULT_THEME}
        showRecordSlot={false}
        showTransportPlay={false}
      />,
    );
    expect(screen.queryByTestId('teleprompter-record')).toBeNull();
    expect(screen.queryByRole('button', { name: 'Start prompter' })).toBeNull();
    // Restart, Countdown, and the rest of the rail survive.
    expect(screen.getByRole('button', { name: 'Restart prompter' })).toBeTruthy();
    expect(screen.getByLabelText('Countdown')).toBeTruthy();
    expect(screen.getByText('Voice pace')).toBeTruthy();
  });

  it('showSelfView={false} suppresses the camera corner overlay', () => {
    const stream = { getTracks: () => [] } as unknown as MediaStream;
    const withStream = stubHandle();
    withStream.recorder = { ...stubRecorder('recording'), cameraStream: stream };

    const { rerender } = render(
      <NarrationStage stage={withStream} theme={DEFAULT_THEME} showSelfView={false} />,
    );
    expect(screen.queryByTestId('teleprompter-selfview')).toBeNull();

    rerender(<NarrationStage stage={withStream} theme={DEFAULT_THEME} />);
    expect(screen.getByTestId('teleprompter-selfview')).toBeTruthy();
  });

  it('honors the host allowNarratePopOut flag and keeps Bring back for an open float', () => {
    const twoTiers = stubHandle({
      float: { ...stubFloat(), supportedTiers: ['video-pip', 'popup'] },
    });
    const { rerender } = render(
      <EditorProvider initialMarkdown="# Section">
        <NarrationStage stage={twoTiers} theme={DEFAULT_THEME} />
      </EditorProvider>,
    );
    expect(screen.getByText('Pop out')).toBeTruthy();
    expect(screen.getByTestId('teleprompter-float-tier')).toBeTruthy();

    rerender(
      <EditorProvider initialMarkdown="# Section" allowNarratePopOut={false}>
        <NarrationStage stage={twoTiers} theme={DEFAULT_THEME} />
      </EditorProvider>,
    );
    expect(screen.queryByText('Pop out')).toBeNull();
    expect(screen.queryByTestId('teleprompter-float-tier')).toBeNull();

    const open = stubHandle({ float: { ...stubFloat(), isOpen: true, tier: 'popup' } });
    rerender(
      <EditorProvider initialMarkdown="# Section" allowNarratePopOut={false}>
        <NarrationStage stage={open} theme={DEFAULT_THEME} />
      </EditorProvider>,
    );
    expect(screen.getByText('Bring back')).toBeTruthy();
  });

  it('says when the prompter window could not be opened', () => {
    const stage = stubHandle({ float: { ...stubFloat(), openFailed: true } });
    render(<NarrationStage stage={stage} theme={DEFAULT_THEME} />);
    expect(screen.getByRole('alert').textContent).toContain('Allow pop-ups and try again');
  });

  it('renders the review bar with save/retake/discard from the handle', () => {
    const handle = stubHandle();
    handle.recorder = {
      ...stubRecorder('review'),
      take: stubTake({ durationSec: 4.2 }),
    };
    render(<NarrationStage stage={handle} theme={DEFAULT_THEME} />);

    expect(screen.getByTestId('teleprompter-review')).toBeTruthy();
    expect(screen.getByRole('button', { name: 'Save narration' })).toBeTruthy();
    expect(
      screen.getByRole('link', { name: 'Download audio backup' }).getAttribute('download'),
    ).toBe('narration.webm');
    expect(
      screen.getByRole('link', { name: 'Download timing backup' }).getAttribute('download'),
    ).toBe('narration.webm.timing.json');
    expect(screen.getByRole('button', { name: 'Retake' })).toBeTruthy();
    expect(screen.getByRole('button', { name: 'Discard' })).toBeTruthy();
  });

  it('retains complete download links after a save failure and releases them on unmount', () => {
    const handle = stubHandle();
    handle.recorder = {
      ...stubRecorder('review'),
      error: new Error('Filesystem payload exceeds the limit'),
      limitReached: true,
      take: stubTake({
        cameraBlob: new Blob(['camera']),
        cameraMime: 'video/webm',
        cameraExt: '.webm',
        cameraOffsetSec: 0.2,
      }),
    };
    const { unmount } = render(<NarrationStage stage={handle} theme={DEFAULT_THEME} />);
    expect(screen.getByRole('alert').textContent).toContain('Download a backup before leaving');
    expect(screen.getByText(/Recording stopped at the 90.0 MiB size limit/)).toBeTruthy();
    const camera = screen.getByRole('link', { name: 'Download camera backup' });
    expect(camera.getAttribute('download')).toBe('narration-camera.webm');
    expect(URL.createObjectURL).toHaveBeenCalledWith(handle.recorder.take?.cameraBlob);
    expect(URL.revokeObjectURL).not.toHaveBeenCalled();
    unmount();
    expect(URL.revokeObjectURL).toHaveBeenCalledTimes(3);
  });

  it('showReviewActions={false} keeps the take info but drops the buttons', () => {
    const handle = stubHandle();
    handle.recorder = {
      ...stubRecorder('review'),
      take: stubTake({ durationSec: 4.2 }),
    };
    render(<NarrationStage stage={handle} theme={DEFAULT_THEME} showReviewActions={false} />);

    expect(screen.getByRole('link', { name: 'Download audio backup' })).toBeTruthy();
    expect(screen.getByRole('link', { name: 'Download timing backup' })).toBeTruthy();
    // The bar (take info + prompter-scrubbing playback) survives for hosts
    // that render Save/Retake in their own action row.
    expect(screen.getByTestId('teleprompter-review')).toBeTruthy();
    expect(screen.getByText(/Take: 4\.2s/)).toBeTruthy();
    expect(screen.queryByRole('button', { name: 'Save narration' })).toBeNull();
    expect(screen.queryByRole('button', { name: 'Retake' })).toBeNull();
    expect(screen.queryByRole('button', { name: 'Discard' })).toBeNull();
  });
});

describe('useNarrationStage — leaving while a take is being saved', () => {
  beforeEach(() => {
    stubRecorderGlobals();
    vi.stubGlobal('AudioContext', FakeAudioContext);
    window.localStorage.setItem(
      'squisq:teleprompter-prefs',
      JSON.stringify({ countdownSec: 0, voiceTracking: false }),
    );
  });

  afterEach(() => {
    vi.unstubAllGlobals();
    window.localStorage.removeItem('squisq:teleprompter-prefs');
  });

  /** Record a take, start saving it, and leave before the audio is written. */
  async function leaveDuringSave(deps: Partial<TeleprompterRecordingDeps>) {
    let finishWrite!: () => void;
    const written = new Promise<void>((resolve) => {
      finishWrite = resolve;
    });
    const provider = {
      ...fakeMediaProvider(),
      addMedia: vi.fn(async (name: string) => {
        await written;
        return name;
      }),
    };
    const setMarkdownSource = vi.fn();
    const { result, unmount } = renderHook(() =>
      useNarrationStage({
        doc,
        recording: { ...recording, mediaProvider: provider, setMarkdownSource, ...deps },
      }),
    );
    await act(async () => result.current.recorder.start());
    await act(async () => result.current.recorder.stop());
    expect(result.current.recorder.state).toBe('review');
    let saving!: Promise<void>;
    await act(async () => {
      saving = result.current.handleSave();
    });
    unmount();
    finishWrite();
    await saving;
    return { provider, setMarkdownSource };
  }

  it('adds the narration to the document as it is when the save finishes', async () => {
    const { setMarkdownSource } = await leaveDuringSave({
      getMarkdownSource: () => '# Section\n\nTyped while saving.\n',
    });
    expect(setMarkdownSource).toHaveBeenCalledTimes(1);
    expect(setMarkdownSource.mock.calls[0][0]).toMatch(
      /^\{\[audio src=\S+ anchor=document\]\}\n\n# Section\n\nTyped while saving\.\n$/,
    );
  });

  it('keeps the files and leaves the document alone when it cannot read the current text', async () => {
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => {});
    const { provider, setMarkdownSource } = await leaveDuringSave({});
    expect(setMarkdownSource).not.toHaveBeenCalled();
    expect(provider.removeMedia).not.toHaveBeenCalled();
    expect(warn.mock.calls.flat().join('\n')).toContain('audio/narration-');
  });
});
