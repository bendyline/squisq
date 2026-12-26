/**
 * "Show narration mode" in the Record media dialog.
 *
 * Structural coverage: without the `narration` prop the dialog is byte-for-
 * byte the classic recorder (no checkbox); with it, checking the box expands
 * the dialog, mounts the teleprompter stage on the right, remaps the source
 * toggles to the narration recorder, and saves the take through
 * `narration.recording` alone (`onSave`, and the host's markdown insertion
 * behind it, never fires for it).
 */
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { flushSync } from 'react-dom';
import { act, cleanup, fireEvent, render, screen } from '@testing-library/react';
import { parseMarkdown } from '@bendyline/squisq/markdown';
import { markdownToDoc } from '@bendyline/squisq/doc';
import { DEFAULT_THEME, type MediaProvider } from '@bendyline/squisq/schemas';
import { RecorderModal, type RecorderNarrationOptions } from '../recorder/RecorderModal';
import {
  FakeAudioContext,
  FakeMediaRecorder,
  FakeStream,
  fakeMediaProvider,
  stubRecorderGlobals,
} from './fakeMediaRecorder';

const mediaProvider = fakeMediaProvider();

const doc = markdownToDoc(parseMarkdown('# Section\n\nOne two three four five.\n'));

function narrationOptions(): RecorderNarrationOptions {
  return {
    doc,
    theme: DEFAULT_THEME,
    recording: {
      mediaProvider,
      container: null,
      markdownSource: '# Section\n\nOne two three four five.\n',
      setMarkdownSource: vi.fn(),
      bumpMediaRevision: vi.fn(),
    },
  };
}

const narrationCheckbox = () =>
  screen.queryByRole('checkbox', { name: 'Show narration mode' }) as HTMLInputElement | null;

const dialog = () => screen.getByRole('dialog');

describe('RecorderModal — Show narration mode', () => {
  beforeEach(() => {
    // A desktop browser: the recorder offers Screen only where it can capture one.
    Object.defineProperty(globalThis.navigator, 'mediaDevices', {
      configurable: true,
      value: { getUserMedia: vi.fn(), getDisplayMedia: vi.fn() },
    });
    vi.stubGlobal('URL', {
      ...URL,
      createObjectURL: vi.fn(() => 'blob:take'),
      revokeObjectURL: vi.fn(),
    });
  });

  afterEach(() => {
    cleanup();
    vi.unstubAllGlobals();
    vi.restoreAllMocks();
    window.localStorage.removeItem('squisq:teleprompter-prefs');
  });

  it('hides the checkbox and renders the classic dialog without the narration prop', () => {
    render(<RecorderModal mediaProvider={mediaProvider} onClose={vi.fn()} />);

    expect(narrationCheckbox()).toBeNull();
    expect(dialog().getAttribute('data-narration')).toBeNull();
    expect(screen.getByRole('button', { name: 'Start preview' })).toBeTruthy();
    expect(screen.getByLabelText(/Script/)).toBeTruthy();
  });

  it('offers a reading aid with the capture save path when narration.recording is null', async () => {
    render(
      <RecorderModal
        mediaProvider={mediaProvider}
        onClose={vi.fn()}
        narration={{ doc, theme: DEFAULT_THEME, recording: null }}
      />,
    );
    expect(narrationCheckbox()).toBeTruthy();
    await act(async () => fireEvent.click(narrationCheckbox()!));
    expect(screen.getByTestId('teleprompter-view')).toBeTruthy();
    expect(screen.getByRole('button', { name: 'Screen' })).toHaveProperty('disabled', false);
    expect(screen.getByRole('button', { name: 'Start preview' })).toBeTruthy();
    expect(screen.queryByLabelText(/Script/)).toBeNull();
  });

  it('checking the box expands the dialog and mounts the narration stage', async () => {
    render(
      <RecorderModal
        mediaProvider={mediaProvider}
        onClose={vi.fn()}
        narration={narrationOptions()}
      />,
    );

    await act(async () => {
      fireEvent.click(narrationCheckbox()!);
    });

    // Expanded layout marker + the teleprompter stage with its control rail.
    expect(dialog().getAttribute('data-narration')).toBe('true');
    expect(screen.getByTestId('teleprompter-controls')).toBeTruthy();
    expect(screen.getByText('Pop out')).toBeTruthy();
    expect(screen.getByLabelText('Countdown')).toBeTruthy();

    // The dialog's left column is the source of truth for starting: the
    // rail's record slot and Start/Pause transport button are suppressed
    // (Restart and Countdown stay), and the classic Start preview button
    // remains — it now arms the mic (and camera) for narration.
    expect(screen.queryByTestId('teleprompter-record')).toBeNull();
    expect(screen.queryByRole('button', { name: 'Start prompter' })).toBeNull();
    expect(screen.getByRole('button', { name: 'Restart prompter' })).toBeTruthy();
    expect(screen.getByRole('button', { name: 'Start preview' })).toBeTruthy();
    // Record appears only after the preview armed the mic.
    expect(screen.queryByRole('button', { name: 'Record' })).toBeNull();

    // No free-text script: the prompter reads the document.
    expect(screen.queryByLabelText(/Script/)).toBeNull();

    // Source toggles remap: mic pinned on, screen unavailable.
    const mic = screen.getByRole('button', { name: 'Microphone' });
    expect(mic.getAttribute('aria-pressed')).toBe('true');
    expect(mic.hasAttribute('disabled')).toBe(true);
    const screenToggle = screen.getByRole('button', { name: 'Screen' });
    expect(screenToggle.hasAttribute('disabled')).toBe(true);
    expect(screenToggle.getAttribute('title')).toMatch(/narration mode/);
  });

  it('the Camera toggle drives the narration recorder withCamera flag', async () => {
    render(
      <RecorderModal
        mediaProvider={mediaProvider}
        onClose={vi.fn()}
        narration={narrationOptions()}
      />,
    );
    await act(async () => {
      fireEvent.click(narrationCheckbox()!);
    });

    const camera = screen.getByRole('button', { name: 'Camera' });
    expect(camera.getAttribute('aria-pressed')).toBe('false');
    // No camera armed: the mic meter shows instead of a preview box.
    expect(screen.queryByText('Click Start preview to turn on your camera.')).toBeNull();
    expect(screen.getByText('Click Start preview to check your mic.')).toBeTruthy();

    await act(async () => {
      fireEvent.click(camera);
    });
    expect(camera.getAttribute('aria-pressed')).toBe('true');
    expect(screen.getByText('Click Start preview to turn on your camera.')).toBeTruthy();
  });

  it('unchecking restores the classic dialog with prior source selection', async () => {
    render(
      <RecorderModal
        mediaProvider={mediaProvider}
        initialMode="screen"
        onClose={vi.fn()}
        narration={narrationOptions()}
      />,
    );

    await act(async () => {
      fireEvent.click(narrationCheckbox()!);
    });
    expect(dialog().getAttribute('data-narration')).toBe('true');

    await act(async () => {
      fireEvent.click(narrationCheckbox()!);
    });
    expect(dialog().getAttribute('data-narration')).toBeNull();
    expect(screen.queryByTestId('teleprompter-controls')).toBeNull();
    expect(screen.getByRole('button', { name: 'Start preview' })).toBeTruthy();
    // The screen source picked before entering narration mode is intact.
    expect(screen.getByRole('button', { name: 'Screen' }).getAttribute('aria-pressed')).toBe(
      'true',
    );
  });

  it('stacks the prompter above the controls on a phone-sized window', async () => {
    vi.stubGlobal(
      'matchMedia',
      vi.fn((query: string) => ({
        matches: true,
        media: query,
        addEventListener: vi.fn(),
        removeEventListener: vi.fn(),
      })),
    );
    render(
      <RecorderModal
        mediaProvider={mediaProvider}
        onClose={vi.fn()}
        narration={narrationOptions()}
      />,
    );
    // The compact dialog already fits a phone; only the expanded one stacks.
    expect(dialog().getAttribute('data-stacked')).toBeNull();

    await act(async () => {
      fireEvent.click(narrationCheckbox()!);
    });

    expect(dialog().getAttribute('data-stacked')).toBe('true');
    const stage = screen.getByTestId('teleprompter-view').closest<HTMLElement>('[style*="order"]');
    expect(stage?.style.order).toBe('0');
    // Start preview, then Record and Stop, stay pinned in reach while reading.
    const actions = screen.getByRole('button', { name: 'Start preview' }).parentElement!;
    expect(actions.style.position).toBe('sticky');
    expect(actions.style.bottom).toBe('0px');
  });
});

describe('RecorderModal — reading-aid count-in', () => {
  beforeEach(() => {
    stubRecorderGlobals();
    vi.stubGlobal('AudioContext', FakeAudioContext);
    vi.useFakeTimers();
  });

  afterEach(() => {
    cleanup();
    vi.useRealTimers();
    vi.unstubAllGlobals();
    vi.restoreAllMocks();
    window.localStorage.removeItem('squisq:teleprompter-prefs');
  });

  const transport = () =>
    screen.getByTestId('teleprompter-controls').getAttribute('data-transport');

  async function click(name: string) {
    await act(async () => {
      fireEvent.click(screen.getByRole('button', { name }));
    });
  }

  async function advance(ms: number) {
    await act(async () => {
      await vi.advanceTimersByTimeAsync(ms);
    });
  }

  async function armReadingAid(onClose = vi.fn()) {
    render(
      <RecorderModal
        mediaProvider={mediaProvider}
        onClose={onClose}
        narration={{ doc, theme: DEFAULT_THEME, recording: null }}
      />,
    );
    await act(async () => fireEvent.click(narrationCheckbox()!));
    await click('Start preview');
  }

  it('starts capturing when the countdown ends, not when Record is clicked', async () => {
    const recorderStart = vi.spyOn(FakeMediaRecorder.prototype, 'start');
    await armReadingAid();
    await click('Record');
    expect(document.querySelector('.squisq-teleprompter-countdown-digit')?.textContent).toBe('3');
    expect(screen.queryByRole('button', { name: 'Record' })).toBeNull();

    await advance(2_900);
    expect(recorderStart).not.toHaveBeenCalled();

    await advance(100);
    expect(recorderStart).toHaveBeenCalledTimes(1);
    expect(document.querySelector('.squisq-teleprompter-countdown-digit')).toBeNull();
    expect(transport()).toBe('rolling');
  });

  it.each([
    ['counts down', 1_000, 'stopped'],
    ['rolls', 3_500, 'paused'],
  ])('Escape only pauses the prompter while it %s', async (_phase, elapsed, paused) => {
    const onClose = vi.fn();
    const confirm = vi.spyOn(window, 'confirm').mockReturnValue(true);
    await armReadingAid(onClose);
    await click('Record');
    await advance(elapsed);

    // A browser lets React render between the listeners of one key press.
    const renderNow = () => flushSync(() => {});
    document.addEventListener('keydown', renderNow, true);
    try {
      await act(async () => fireEvent.keyDown(dialog(), { key: 'Escape' }));
    } finally {
      document.removeEventListener('keydown', renderNow, true);
    }
    expect(transport()).toBe(paused);
    expect(confirm).not.toHaveBeenCalled();
    expect(onClose).not.toHaveBeenCalled();
  });

  it('Stop during the countdown cancels the take before anything is captured', async () => {
    const recorderStart = vi.spyOn(FakeMediaRecorder.prototype, 'start');
    await armReadingAid();
    await click('Record');
    await advance(1_000);

    await click('Stop');
    expect(screen.getByRole('button', { name: 'Record' })).toBeTruthy();
    await advance(5_000);
    expect(recorderStart).not.toHaveBeenCalled();
    expect(transport()).toBe('stopped');
  });
});

describe('RecorderModal — narration camera preview', () => {
  beforeEach(() => {
    stubRecorderGlobals();
    vi.stubGlobal('AudioContext', FakeAudioContext);
  });

  afterEach(() => {
    cleanup();
    vi.unstubAllGlobals();
    vi.restoreAllMocks();
    window.localStorage.removeItem('squisq:teleprompter-prefs');
  });

  it('says that the camera could not be opened', async () => {
    const { getUserMedia } = navigator.mediaDevices;
    vi.mocked(getUserMedia).mockImplementation(async (constraints) => {
      if (constraints?.video) throw new DOMException('Permission denied', 'NotAllowedError');
      return new FakeStream() as unknown as MediaStream;
    });
    render(
      <RecorderModal
        mediaProvider={mediaProvider}
        onClose={vi.fn()}
        narration={narrationOptions()}
      />,
    );
    await act(async () => fireEvent.click(narrationCheckbox()!));
    const camera = screen.getByRole('button', { name: 'Camera' });
    await act(async () => fireEvent.click(camera));
    await act(async () => fireEvent.click(screen.getByRole('button', { name: 'Start preview' })));

    expect(screen.getByTestId('recorder-narration-error').textContent).toMatch(
      /^Access to the camera was blocked/,
    );
    expect(screen.queryByText('Camera starting…')).toBeNull();

    await act(async () => fireEvent.click(camera));
    expect(screen.queryByTestId('recorder-narration-error')).toBeNull();
  });
});

describe('RecorderModal — saving a narration take', () => {
  beforeEach(() => {
    stubRecorderGlobals();
    vi.stubGlobal('AudioContext', FakeAudioContext);
    window.localStorage.setItem(
      'squisq:teleprompter-prefs',
      JSON.stringify({ countdownSec: 0, voiceTracking: false }),
    );
  });

  afterEach(() => {
    cleanup();
    vi.unstubAllGlobals();
    vi.restoreAllMocks();
    window.localStorage.removeItem('squisq:teleprompter-prefs');
  });

  it('stays open until a running save has finished', async () => {
    let finishWrite!: () => void;
    const written = new Promise<void>((resolve) => {
      finishWrite = resolve;
    });
    const options = narrationOptions();
    const provider: MediaProvider = {
      ...mediaProvider,
      addMedia: vi.fn(async (name: string) => {
        await written;
        return name;
      }),
      removeMedia: vi.fn(async () => undefined),
    };
    const recording = { ...options.recording!, mediaProvider: provider };
    const onClose = vi.fn();
    const onSave = vi.fn();
    const confirm = vi.spyOn(window, 'confirm').mockReturnValue(true);
    render(
      <RecorderModal
        mediaProvider={provider}
        onClose={onClose}
        onSave={onSave}
        narration={{ ...options, recording }}
      />,
    );
    const click = (name: string) =>
      act(async () => {
        fireEvent.click(screen.getByRole('button', { name }));
      });
    await act(async () => fireEvent.click(narrationCheckbox()!));
    await click('Start preview');
    await click('Record');
    await click('Stop');
    await click('Save to document');

    const close = screen.getByRole('button', { name: 'Close' }) as HTMLButtonElement;
    expect(close.disabled).toBe(true);
    await act(async () => fireEvent.keyDown(dialog(), { key: 'Escape' }));
    expect(confirm).not.toHaveBeenCalled();
    expect(onClose).not.toHaveBeenCalled();

    await act(async () => finishWrite());
    expect(provider.removeMedia).not.toHaveBeenCalled();
    expect(recording.setMarkdownSource).toHaveBeenCalledTimes(1);
    expect(onSave).not.toHaveBeenCalled();
    expect(close.disabled).toBe(false);
  });
});
