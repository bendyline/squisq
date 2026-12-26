/**
 * Regression coverage for unsaved-take destruction in the recorder review
 * state.
 *
 * The bug: `togglesLocked` only covered `'recording' | 'requesting'`, so the
 * capture-source toggles stayed enabled in `'stopped'` (review) — while an
 * unsaved blob was sitting in the recorder. Flipping any toggle rewrote
 * `captureKey`, whose effect calls `recorder.cancel()` → `setBlob(null)`,
 * destroying the just-recorded take with no confirmation and no undo.
 *
 * The fix locks the toggles for as long as an unsaved take exists; the
 * already-present "Discard & re-record" button is the explicit way out.
 */
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { act, cleanup, fireEvent, render, screen } from '@testing-library/react';
import { MemoryContentContainer } from '@bendyline/squisq/storage';
import { RecorderModal } from '../recorder/RecorderModal';
import {
  FakeStream,
  FakeTrack,
  fakeDevice,
  fakeMediaProvider,
  stubRecorderGlobals,
} from './fakeMediaRecorder';

const mediaProvider = fakeMediaProvider();

/** Drive the modal from idle to the review state with a take in hand. */
async function recordATake() {
  await act(async () => {
    fireEvent.click(screen.getByRole('button', { name: 'Start preview' }));
  });
  await act(async () => {
    fireEvent.click(screen.getByRole('button', { name: 'Record' }));
  });
  await act(async () => {
    fireEvent.click(screen.getByRole('button', { name: 'Stop' }));
  });
}

const toggle = (name: string) => screen.getByRole('button', { name });

describe('RecorderModal — unsaved take is not silently destroyed', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    stubRecorderGlobals();
  });

  afterEach(() => {
    cleanup();
    vi.useRealTimers();
    vi.unstubAllGlobals();
    vi.restoreAllMocks();
    // `userAgentData` is set directly on the jsdom navigator by the system-audio
    // test (not via vi.stubGlobal), so unstubAllGlobals can't reach it.
    Reflect.deleteProperty(navigator, 'userAgentData');
  });

  it('shows a themed red dot on the ready-state Record button', async () => {
    render(<RecorderModal mediaProvider={mediaProvider} onClose={vi.fn()} />);

    await act(async () => {
      fireEvent.click(screen.getByRole('button', { name: 'Start preview' }));
    });

    const recordButton = screen.getByRole('button', { name: 'Record' });
    const dot = recordButton.querySelector('.squisq-recorder-record-dot');
    const center = dot?.querySelector('.squisq-recorder-record-dot-center');

    expect(dot).not.toBeNull();
    expect(dot?.getAttribute('aria-hidden')).toBe('true');
    expect((center as HTMLElement).style.background).toBe('var(--squisq-recorder-danger)');
  });

  it('applies advanced device, format, and processing settings to camera capture', async () => {
    const getUserMedia = vi.fn(async () => new FakeStream());
    Object.defineProperty(globalThis.navigator, 'mediaDevices', {
      configurable: true,
      value: {
        getUserMedia,
        getDisplayMedia: vi.fn(async () => new FakeStream([new FakeTrack('video')])),
        getSupportedConstraints: () => ({
          aspectRatio: true,
          autoGainControl: true,
          channelCount: true,
          deviceId: true,
          echoCancellation: true,
          frameRate: true,
          height: true,
          noiseSuppression: true,
          sampleRate: true,
          sampleSize: true,
          width: true,
        }),
        enumerateDevices: vi.fn(async () => [
          fakeDevice('mic-studio', 'audioinput', 'Studio microphone', 'desk-rig'),
          fakeDevice('camera-wide', 'videoinput', 'Wide camera', 'desk-rig'),
          // A second of each, so there is a device to pick between.
          fakeDevice('mic-laptop', 'audioinput', 'Laptop microphone', 'laptop'),
          fakeDevice('camera-laptop', 'videoinput', 'Laptop camera', 'laptop'),
        ]),
      },
    });

    render(<RecorderModal initialMode="camera" mediaProvider={mediaProvider} onClose={vi.fn()} />);
    fireEvent.click(screen.getByText('Advanced device settings'));

    // The inline picker and the advanced one both list it once devices load.
    await screen.findAllByRole('option', { name: 'Studio microphone' });
    fireEvent.change(screen.getByLabelText('Recording microphone'), {
      target: { value: 'mic-studio' },
    });
    fireEvent.change(screen.getByLabelText('Recording camera'), {
      target: { value: 'camera-wide' },
    });
    fireEvent.change(screen.getByLabelText('Sample rate (Hz)'), {
      target: { value: '48000' },
    });
    fireEvent.change(screen.getByLabelText('Echo cancellation'), {
      target: { value: 'false' },
    });
    fireEvent.change(screen.getByLabelText('Width (px)'), {
      target: { value: '1920' },
    });
    fireEvent.change(screen.getByLabelText('Height (px)'), {
      target: { value: '1080' },
    });
    fireEvent.change(screen.getByLabelText('Aspect ratio (width / height)'), {
      target: { value: String(16 / 9) },
    });
    fireEvent.change(screen.getByLabelText('Frame rate (fps)'), {
      target: { value: '30' },
    });

    await act(async () => {
      fireEvent.click(screen.getByRole('button', { name: 'Start preview' }));
    });

    expect(getUserMedia).toHaveBeenCalledWith({
      audio: expect.objectContaining({
        deviceId: { exact: 'mic-studio' },
        echoCancellation: false,
        sampleRate: { ideal: 48_000 },
      }),
      video: expect.objectContaining({
        deviceId: { exact: 'camera-wide' },
        width: { ideal: 1920 },
        height: { ideal: 1080 },
        aspectRatio: { ideal: 16 / 9 },
        frameRate: { ideal: 30 },
      }),
    });
  });

  it('keeps a failed save playable and downloadable without writing another asset', async () => {
    vi.mocked(navigator.mediaDevices.getUserMedia).mockResolvedValue(
      new FakeStream([new FakeTrack('video'), new FakeTrack('audio')]) as unknown as MediaStream,
    );
    const failingProvider = fakeMediaProvider();
    vi.mocked(failingProvider.addMedia).mockRejectedValue(
      new Error('Filesystem payload exceeds the limit'),
    );
    const onClose = vi.fn();
    render(
      <RecorderModal initialMode="camera" mediaProvider={failingProvider} onClose={onClose} />,
    );
    await recordATake();
    await act(async () => {
      fireEvent.click(screen.getByRole('button', { name: 'Save to document' }));
    });
    expect(screen.getByRole('alert').textContent).toContain('Download a copy before closing');
    const download = screen.getByRole('link', { name: 'Download recording' });
    expect(download.getAttribute('href')).toBe('blob:take');
    expect(download.getAttribute('download')).toMatch(/\.webm$/);
    expect(document.querySelector('video[src="blob:take"]')).not.toBeNull();
    expect(onClose).not.toHaveBeenCalled();
    expect(failingProvider.addMedia).toHaveBeenCalledTimes(1);
  });

  it('uses the file it already wrote when a save is tried again', async () => {
    const container = new MemoryContentContainer();
    const writeFile = vi
      .spyOn(container, 'writeFile')
      .mockRejectedValueOnce(new Error('Quota exceeded'));
    const onSave = vi.fn();
    const provider = fakeMediaProvider();
    render(
      <RecorderModal
        mediaProvider={provider}
        container={container}
        onClose={vi.fn()}
        onSave={onSave}
      />,
    );
    await recordATake();
    const save = () =>
      act(async () => {
        fireEvent.click(screen.getByRole('button', { name: 'Save to document' }));
      });
    await save();
    expect(onSave).not.toHaveBeenCalled();
    // The name the next attempt would choose for itself.
    fireEvent.change(screen.getByLabelText('Filename (optional)'), { target: { value: 'again' } });
    await save();

    expect(provider.addMedia).toHaveBeenCalledTimes(1);
    const [path] = vi.mocked(provider.addMedia).mock.calls[0];
    expect(onSave.mock.calls[0][0]).toMatchObject({
      relativePath: path,
      filename: path.replace('audio/', ''),
      hasTimingSidecar: true,
    });
    expect(writeFile.mock.lastCall?.[0]).toBe(`${path}.timing.json`);
  });

  it('uses the file it already wrote when the host failed to insert the take', async () => {
    const provider = fakeMediaProvider();
    const onSave = vi.fn().mockImplementationOnce(() => {
      throw new Error('No editor');
    });
    render(
      <RecorderModal
        initialMode="camera"
        mediaProvider={provider}
        onClose={vi.fn()}
        onSave={onSave}
      />,
    );
    await recordATake();
    for (let attempt = 0; attempt < 2; attempt++) {
      await act(async () => {
        fireEvent.click(screen.getByRole('button', { name: 'Save to document' }));
      });
    }
    expect(onSave).toHaveBeenCalledTimes(2);
    expect(provider.addMedia).toHaveBeenCalledTimes(1);
  });

  it('does not say that the microphone is ready before access is granted', async () => {
    let grant!: (stream: MediaStream) => void;
    vi.mocked(navigator.mediaDevices.getUserMedia).mockReturnValue(
      new Promise((resolve) => {
        grant = resolve;
      }),
    );
    render(<RecorderModal mediaProvider={mediaProvider} onClose={vi.fn()} />);
    await act(async () => {
      fireEvent.click(screen.getByRole('button', { name: 'Start preview' }));
    });
    expect(screen.queryByText('Microphone ready')).toBeNull();
    await act(async () => grant(new FakeStream() as unknown as MediaStream));
    expect(screen.getByText('Microphone ready')).toBeTruthy();
  });

  it('takes a small latency typed one key at a time', () => {
    render(<RecorderModal mediaProvider={mediaProvider} onClose={vi.fn()} />);
    fireEvent.click(screen.getByText('Advanced device settings'));
    const latency = screen.getByLabelText('Latency (seconds)') as HTMLInputElement;
    for (const value of ['0', '0.0', '0.02']) {
      fireEvent.change(latency, { target: { value } });
      expect(latency.value).toBe(value);
    }
    // A zero asks for nothing, so it does not stay in the field.
    fireEvent.change(latency, { target: { value: '0' } });
    fireEvent.blur(latency);
    expect(latency.value).toBe('');
  });

  it('requires confirmation to close an unsaved take and preserves downloads when cancelled', async () => {
    const onClose = vi.fn();
    const confirm = vi.spyOn(window, 'confirm').mockReturnValue(false);
    render(<RecorderModal mediaProvider={mediaProvider} onClose={onClose} />);
    await recordATake();
    fireEvent.click(screen.getByRole('button', { name: 'Close' }));
    expect(confirm).toHaveBeenCalledOnce();
    expect(onClose).not.toHaveBeenCalled();
    expect(screen.getByRole('link', { name: 'Download recording' })).toBeTruthy();
    confirm.mockReturnValue(true);
    fireEvent.click(screen.getByRole('button', { name: 'Close' }));
    expect(onClose).toHaveBeenCalledOnce();
  });

  it('does not ask to discard after a successful save', async () => {
    const confirm = vi.spyOn(window, 'confirm');
    const onClose = vi.fn();
    render(<RecorderModal initialMode="camera" mediaProvider={mediaProvider} onClose={onClose} />);
    await recordATake();
    await act(async () => {
      fireEvent.click(screen.getByRole('button', { name: 'Save to document' }));
    });
    expect(confirm).not.toHaveBeenCalled();
    expect(onClose).toHaveBeenCalledOnce();
  });

  it('offers both camera and screen recordings for download', async () => {
    render(
      <RecorderModal initialMode="screen+camera" mediaProvider={mediaProvider} onClose={vi.fn()} />,
    );
    fireEvent.change(screen.getByLabelText('Filename (optional)'), { target: { value: 'backup' } });
    await recordATake();
    expect(
      screen.getByRole('link', { name: 'Download screen recording' }).getAttribute('download'),
    ).toBe('backup-screen.webm');
    expect(
      screen.getByRole('link', { name: 'Download camera recording' }).getAttribute('download'),
    ).toBe('backup-camera.webm');
  });

  it('displays the default recording stop threshold before capture begins', () => {
    render(<RecorderModal mediaProvider={mediaProvider} onClose={vi.fn()} />);
    expect(screen.getByText(/Automatically stops at 900.0 MiB total/)).toBeTruthy();
  });

  it('locks the capture-source toggles while an unsaved take is in review', async () => {
    render(<RecorderModal mediaProvider={mediaProvider} onClose={vi.fn()} />);

    // Configuring is unrestricted before anything is captured.
    expect(toggle('Camera').hasAttribute('disabled')).toBe(false);

    await recordATake();

    // Review reached: the take is savable...
    expect(screen.getByRole('button', { name: 'Save to document' })).toBeTruthy();
    // ...so every source toggle is locked, with the reason surfaced.
    for (const name of ['Microphone', 'Camera', 'Screen']) {
      expect(toggle(name).hasAttribute('disabled')).toBe(true);
      expect(toggle(name).getAttribute('title')).toBe(
        'Save or discard this recording before changing sources',
      );
    }
  });

  it('shows elapsed and total time while reviewing a recorded video', async () => {
    vi.useFakeTimers();
    vi.setSystemTime(new Date('2026-07-21T12:00:00Z'));
    render(<RecorderModal initialMode="screen" mediaProvider={mediaProvider} onClose={vi.fn()} />);

    await act(async () => {
      fireEvent.click(screen.getByRole('button', { name: 'Start preview' }));
    });
    fireEvent.click(screen.getByRole('button', { name: 'Record' }));
    await act(async () => {
      vi.advanceTimersByTime(56_000);
    });
    await act(async () => {
      fireEvent.click(screen.getByRole('button', { name: 'Stop' }));
    });

    const timer = screen.getByRole('timer');
    expect(timer.textContent).toBe('0:00 / 0:56');
    expect(timer.getAttribute('aria-label')).toBe('Playback time: 0:00 of 0:56');

    const playback = document.querySelector('video[src="blob:take"]') as HTMLVideoElement;
    Object.defineProperty(playback, 'currentTime', { configurable: true, value: 12 });
    fireEvent.timeUpdate(playback);

    expect(timer.textContent).toBe('0:12 / 0:56');
  });

  it.each([
    { mode: 'mic' as const, tracks: ['audio'] as const, prefix: 'audio' },
    {
      mode: 'camera' as const,
      tracks: ['video', 'audio'] as const,
      prefix: 'camera-audio',
    },
    {
      mode: 'screen' as const,
      tracks: ['video', 'audio'] as const,
      prefix: 'screen-audio',
    },
  ])('names $mode saves from the tracks they contain', async ({ mode, tracks, prefix }) => {
    const captured = new FakeStream(tracks.map((kind) => new FakeTrack(kind)));
    if (mode === 'screen') {
      vi.mocked(navigator.mediaDevices.getDisplayMedia).mockResolvedValue(
        captured as unknown as MediaStream,
      );
    } else {
      vi.mocked(navigator.mediaDevices.getUserMedia).mockResolvedValue(
        captured as unknown as MediaStream,
      );
    }

    render(<RecorderModal initialMode={mode} mediaProvider={mediaProvider} onClose={vi.fn()} />);
    await recordATake();
    await act(async () => {
      fireEvent.click(screen.getByRole('button', { name: 'Save to document' }));
    });

    const firstSavedPath = vi.mocked(mediaProvider.addMedia).mock.calls[0]?.[0];
    expect(firstSavedPath).toMatch(
      new RegExp(`^(?:audio|video)/${prefix.replace('+', '\\+')}-\\d{8}-\\d{6}\\.webm$`),
    );
  });

  it('keeps the recorded take when a source toggle is clicked in review', async () => {
    render(<RecorderModal mediaProvider={mediaProvider} onClose={vi.fn()} />);
    await recordATake();

    // The click the old build honoured — cancel() → blob dropped.
    await act(async () => {
      fireEvent.click(toggle('Camera'));
    });

    // Still in review with the take intact: Save is the only way it leaves.
    expect(screen.queryByRole('button', { name: 'Save to document' })).not.toBeNull();
    expect(screen.queryByRole('button', { name: 'Discard & re-record' })).not.toBeNull();
  });

  it('unlocks the toggles once the take is explicitly discarded', async () => {
    render(<RecorderModal mediaProvider={mediaProvider} onClose={vi.fn()} />);
    await recordATake();

    await act(async () => {
      fireEvent.click(screen.getByRole('button', { name: 'Discard & re-record' }));
    });

    // Discarding is consent: reconfiguring is available again.
    for (const name of ['Microphone', 'Camera', 'Screen']) {
      expect(toggle(name).hasAttribute('disabled')).toBe(false);
    }
    expect(screen.queryByRole('button', { name: 'Save to document' })).toBeNull();
  });

  it('ends screen sharing on Stop and requests a fresh surface for re-recording', async () => {
    const firstTrack = new FakeTrack('video');
    const secondTrack = new FakeTrack('video');
    const getDisplayMedia = vi
      .fn()
      .mockResolvedValueOnce(new FakeStream([firstTrack]))
      .mockResolvedValueOnce(new FakeStream([secondTrack]));
    vi.mocked(navigator.mediaDevices.getDisplayMedia).mockImplementation(getDisplayMedia);

    render(<RecorderModal initialMode="screen" mediaProvider={mediaProvider} onClose={vi.fn()} />);
    await recordATake();

    expect(firstTrack.readyState).toBe('ended');
    expect(screen.getByRole('button', { name: 'Save to document' })).toBeTruthy();

    fireEvent.click(screen.getByRole('button', { name: 'Discard & re-record' }));
    expect(screen.getByRole('button', { name: 'Start preview' })).toBeTruthy();

    await act(async () => {
      fireEvent.click(screen.getByRole('button', { name: 'Start preview' }));
    });
    expect(getDisplayMedia).toHaveBeenCalledTimes(2);
    expect(secondTrack.readyState).toBe('live');
  });

  it('saves a screen+camera take as two video files with a camera companion', async () => {
    const onSave = vi.fn();
    render(
      <RecorderModal
        initialMode="screen+camera"
        mediaProvider={mediaProvider}
        onClose={vi.fn()}
        onSave={onSave}
      />,
    );

    // Both video sources start armed for the dual mode.
    expect(toggle('Camera').getAttribute('aria-pressed')).toBe('true');
    expect(toggle('Screen').getAttribute('aria-pressed')).toBe('true');

    await recordATake();

    await act(async () => {
      fireEvent.click(screen.getByRole('button', { name: 'Save to document' }));
    });

    // Two files: screen (video-only display stream → no audio suffix) + camera
    // (mic-bearing getUserMedia stream → -audio suffix), both under video/.
    const calls = vi.mocked(mediaProvider.addMedia).mock.calls;
    expect(calls).toHaveLength(2);
    expect(calls[0]?.[0]).toMatch(/^video\/screen-\d{8}-\d{6}\.webm$/);
    expect(calls[1]?.[0]).toMatch(/^video\/camera-audio-\d{8}-\d{6}\.webm$/);

    expect(onSave).toHaveBeenCalledTimes(1);
    const payload = onSave.mock.calls[0][0];
    expect(payload.source).toBe('screen+camera');
    expect(payload.relativePath).toMatch(/^video\/screen-/);
    expect(payload.camera?.relativePath).toMatch(/^video\/camera-audio-/);
  });

  it('suffixes a typed basename per file in a dual save', async () => {
    render(
      <RecorderModal
        initialMode="screen+camera"
        mediaProvider={mediaProvider}
        onClose={vi.fn()}
        onSave={vi.fn()}
      />,
    );
    fireEvent.change(screen.getByLabelText('Filename (optional)'), {
      target: { value: 'demo' },
    });
    await recordATake();
    await act(async () => {
      fireEvent.click(screen.getByRole('button', { name: 'Save to document' }));
    });

    const calls = vi.mocked(mediaProvider.addMedia).mock.calls;
    expect(calls[0]?.[0]).toBe('video/demo-screen.webm');
    expect(calls[1]?.[0]).toBe('video/demo-camera.webm');
  });

  it('enables the System audio pill whenever a source is armed (Chromium)', async () => {
    Object.defineProperty(navigator, 'userAgentData', {
      configurable: true,
      value: { brands: [{ brand: 'Chromium' }], mobile: false },
    });
    render(<RecorderModal initialMode="mic" mediaProvider={mediaProvider} onClose={vi.fn()} />);

    // Microphone is on → system audio has a companion to attach to (it no
    // longer requires Screen — without Screen it mixes into the mic/camera file).
    expect(toggle('System audio').hasAttribute('disabled')).toBe(false);

    // Turn Microphone off → nothing armed → disabled with a hint.
    await act(async () => {
      fireEvent.click(toggle('Microphone'));
    });
    expect(toggle('System audio').hasAttribute('disabled')).toBe(true);
    expect(toggle('System audio').getAttribute('title')).toBe(
      'Turn on Microphone, Camera, or Screen to add system audio',
    );

    // Arm any source (Screen here) → enabled again.
    await act(async () => {
      fireEvent.click(toggle('Screen'));
    });
    expect(toggle('System audio').hasAttribute('disabled')).toBe(false);
  });

  it('hides the System audio pill when the platform cannot capture it', () => {
    // jsdom's UA carries no Chromium token, so supportsSystemAudioCapture() is false.
    render(<RecorderModal initialMode="mic" mediaProvider={mediaProvider} onClose={vi.fn()} />);
    expect(screen.queryByRole('button', { name: 'System audio' })).toBeNull();
  });

  it('offers only the microphone and camera on a phone WebView', async () => {
    // A native app's WKWebView: no screen picker, even if getDisplayMedia exists.
    vi.spyOn(navigator, 'userAgent', 'get').mockReturnValue(
      'Mozilla/5.0 (iPhone; CPU iPhone OS 18_6 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Mobile/15E148',
    );
    render(<RecorderModal initialMode="camera" mediaProvider={mediaProvider} onClose={vi.fn()} />);

    const sources = screen.getByRole('group', { name: 'Capture sources' });
    expect(
      Array.from(sources.querySelectorAll('button')).map((button) => button.textContent),
    ).toEqual(['Microphone', 'Camera']);
    // The emptied screen group leaves no divider behind.
    expect(sources.querySelectorAll('[aria-hidden="true"]')).toHaveLength(0);
    expect(toggle('Microphone').getAttribute('aria-pressed')).toBe('true');
    expect(toggle('Camera').getAttribute('aria-pressed')).toBe('true');

    await act(async () => {
      fireEvent.click(screen.getByRole('button', { name: 'Start preview' }));
    });
    expect(navigator.mediaDevices.getDisplayMedia).not.toHaveBeenCalled();
    expect(navigator.mediaDevices.getUserMedia).toHaveBeenCalled();
  });

  it('starts a screen-only mode on the microphone where the screen is unavailable', () => {
    vi.spyOn(navigator, 'userAgent', 'get').mockReturnValue(
      'Mozilla/5.0 (Linux; Android 13; SM-G781U; wv) AppleWebKit/537.36 Version/4.0 Chrome/155.0.0.0 Mobile Safari/537.36',
    );
    render(<RecorderModal initialMode="screen" mediaProvider={mediaProvider} onClose={vi.fn()} />);

    expect(screen.queryByRole('button', { name: 'Screen' })).toBeNull();
    expect(toggle('Microphone').getAttribute('aria-pressed')).toBe('true');
    expect(toggle('Camera').getAttribute('aria-pressed')).toBe('false');
    expect(screen.getByRole('button', { name: 'Start preview' }).hasAttribute('disabled')).toBe(
      false,
    );
  });
});
