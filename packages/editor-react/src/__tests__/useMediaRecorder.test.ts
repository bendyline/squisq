import { createElement, useState } from 'react';
import { act, render, renderHook } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import {
  useMediaRecorder,
  type RecorderSource,
  type UseMediaRecorderOptions,
  type UseMediaRecorderResult,
} from '../recorder/hooks/useMediaRecorder.js';

/**
 * Lifecycle test for the recorder hook with stubbed browser APIs.
 * Drives request → start → stop and verifies the surface contract:
 * state transitions, blob production, and cleanup on cancel.
 */

class FakeMediaStreamTrack {
  readyState: 'live' | 'ended' = 'live';
  kind: 'audio' | 'video';
  onended: (() => void) | null = null;
  stop = vi.fn(() => {
    this.readyState = 'ended';
  });
  constructor(kind: 'audio' | 'video') {
    this.kind = kind;
  }
  /** Simulate the browser ending the track (e.g. the "Stop sharing" button). */
  end(): void {
    this.readyState = 'ended';
    this.onended?.();
  }
}

class FakeMediaStream {
  tracks: FakeMediaStreamTrack[];
  constructor(tracks: FakeMediaStreamTrack[] = []) {
    this.tracks = tracks;
  }
  get active() {
    return this.tracks.some((t) => t.readyState === 'live');
  }
  getTracks() {
    return this.tracks;
  }
  getAudioTracks() {
    return this.tracks.filter((t) => t.kind === 'audio');
  }
  getVideoTracks() {
    return this.tracks.filter((t) => t.kind === 'video');
  }
  addTrack(track: FakeMediaStreamTrack) {
    this.tracks.push(track);
  }
}

/** Every track wired into the system-audio mixer this test. */
let mixedTracks: FakeMediaStreamTrack[] = [];

/** Minimal AudioContext for the system-audio mixer path. */
class FakeAudioContext {
  createMediaStreamDestination() {
    return { stream: new FakeMediaStream([new FakeMediaStreamTrack('audio')]) };
  }
  createMediaStreamSource(stream: FakeMediaStream) {
    mixedTracks.push(...stream.getAudioTracks());
    return { connect: () => {} };
  }
  close() {
    return Promise.resolve();
  }
}

let lastStream: FakeMediaStream | null = null;
/** Every FakeMediaRecorder constructed this test, in order (0 = primary lane). */
let recorders: FakeMediaRecorder[] = [];
let recorderConstructionOptions: Array<Record<string, unknown>> = [];

class FakeMediaRecorder {
  state: 'recording' | 'inactive' = 'inactive';
  mimeType: string;
  stream: FakeMediaStream;
  ondataavailable: ((event: { data: Blob }) => void) | null = null;
  onstart: (() => void) | null = null;
  onstop: (() => void) | null = null;
  onerror: ((event: unknown) => void) | null = null;
  constructor(stream: FakeMediaStream, options?: { mimeType?: string }) {
    this.stream = stream;
    this.mimeType = options?.mimeType ?? 'audio/webm';
    recorders.push(this);
    recorderConstructionOptions.push({ ...(options ?? {}) });
  }
  static isTypeSupported(mime: string): boolean {
    return mime.startsWith('audio/webm') || mime.startsWith('video/webm');
  }
  start() {
    this.state = 'recording';
    this.onstart?.();
  }
  stop() {
    if (this.state === 'inactive') return;
    this.state = 'inactive';
    // Emit a fake data chunk then resolve.
    this.ondataavailable?.({ data: new Blob(['hello'], { type: this.mimeType }) });
    this.onstop?.();
  }
}

const originalMediaRecorder = (globalThis as { MediaRecorder?: unknown }).MediaRecorder;
const originalMediaStream = (globalThis as { MediaStream?: unknown }).MediaStream;
const originalAudioContext = (globalThis as { AudioContext?: unknown }).AudioContext;
const originalNavigator = globalThis.navigator;

function restore(name: 'MediaRecorder' | 'MediaStream' | 'AudioContext', original: unknown) {
  if (original === undefined) {
    delete (globalThis as Record<string, unknown>)[name];
  } else {
    (globalThis as Record<string, unknown>)[name] = original;
  }
}

/** `afterEach` puts the real navigator back. */
function stubMediaDevices(mediaDevices: Partial<Record<keyof MediaDevices, unknown>>) {
  Object.defineProperty(globalThis, 'navigator', { configurable: true, value: { mediaDevices } });
}

beforeEach(() => {
  recorders = [];
  mixedTracks = [];
  recorderConstructionOptions = [];
  (globalThis as { MediaRecorder?: unknown }).MediaRecorder = FakeMediaRecorder;
  (globalThis as { MediaStream?: unknown }).MediaStream = FakeMediaStream;
  (globalThis as { AudioContext?: unknown }).AudioContext = FakeAudioContext;
  const fakeStream = new FakeMediaStream([new FakeMediaStreamTrack('audio')]);
  lastStream = fakeStream;
  stubMediaDevices({
    getUserMedia: vi.fn().mockResolvedValue(fakeStream),
    getDisplayMedia: vi
      .fn()
      .mockResolvedValue(new FakeMediaStream([new FakeMediaStreamTrack('video')])),
  });
});

afterEach(() => {
  restore('MediaRecorder', originalMediaRecorder);
  restore('MediaStream', originalMediaStream);
  restore('AudioContext', originalAudioContext);
  Object.defineProperty(globalThis, 'navigator', {
    value: originalNavigator,
    configurable: true,
  });
});

describe('useMediaRecorder lifecycle', () => {
  it('walks idle → ready → recording → stopped and produces a blob', async () => {
    const { result } = renderHook(() => useMediaRecorder({ source: 'mic' }));

    expect(result.current.state).toBe('idle');

    await act(async () => {
      await result.current.request();
    });
    expect(result.current.state).toBe('ready');
    expect(result.current.stream).not.toBeNull();
    expect(result.current.mimeType).toMatch(/^audio\/webm/);
    expect(result.current.extension).toBe('.webm');
    expect(result.current.directory).toBe('audio');

    act(() => {
      result.current.start();
    });
    expect(result.current.state).toBe('recording');
    expect(recorders[0].state).toBe('recording');

    let blob: Blob | null = null;
    await act(async () => {
      blob = await result.current.stop();
    });
    expect(result.current.state).toBe('stopped');
    expect(blob).toBeInstanceOf(Blob);
    expect(result.current.blob).toBeInstanceOf(Blob);
  });

  it('keeps the screen awake from the preview until the take stops', async () => {
    const release = vi.fn(async () => undefined);
    const request = vi.fn(async () => ({ release, addEventListener: vi.fn() }));
    Object.defineProperty(globalThis, 'navigator', {
      value: { ...globalThis.navigator, wakeLock: { request } },
      configurable: true,
    });
    const { result } = renderHook(() => useMediaRecorder({ source: 'camera' }));
    expect(request).not.toHaveBeenCalled();

    await act(async () => {
      await result.current.request();
    });
    expect(request).toHaveBeenCalledTimes(1);
    expect(request).toHaveBeenCalledWith('screen');

    act(() => result.current.start());
    await act(async () => {
      await result.current.stop();
    });
    expect(result.current.state).toBe('stopped');
    expect(request).toHaveBeenCalledTimes(1);
    expect(release).toHaveBeenCalledTimes(1);
  });

  it('stop() releases capture tracks and reset() requires a fresh preview request', async () => {
    const { result } = renderHook(() => useMediaRecorder({ source: 'mic' }));

    await act(async () => {
      await result.current.request();
    });
    act(() => {
      result.current.start();
    });
    await act(async () => {
      await result.current.stop();
    });
    expect(result.current.state).toBe('stopped');
    expect(result.current.stream).not.toBeNull();
    expect(result.current.stream?.active).toBe(false);
    expect(lastStream?.getTracks().every((track) => track.stop.mock.calls.length > 0)).toBe(true);

    act(() => {
      result.current.reset();
    });

    expect(result.current.state).toBe('idle');
    expect(result.current.blob).toBeNull();
    expect(result.current.stream).toBeNull();
  });

  it('defaults to the mic source when called with no options', async () => {
    const { result } = renderHook(() => useMediaRecorder());

    expect(result.current.state).toBe('idle');

    await act(async () => {
      await result.current.request();
    });

    // Mic path: audio-only capture via getUserMedia, lands in `audio/`.
    expect(result.current.state).toBe('ready');
    expect(result.current.mimeType).toMatch(/^audio\/webm/);
    expect(result.current.directory).toBe('audio');
    const getUserMedia = navigator.mediaDevices.getUserMedia as ReturnType<typeof vi.fn>;
    expect(getUserMedia).toHaveBeenCalled();
  });

  it('camera includes the mic by default', async () => {
    const { result } = renderHook(() => useMediaRecorder({ source: 'camera' }));
    await act(async () => {
      await result.current.request();
    });
    const getUserMedia = navigator.mediaDevices.getUserMedia as ReturnType<typeof vi.fn>;
    expect(getUserMedia).toHaveBeenCalledWith(
      expect.objectContaining({ video: true, audio: true }),
    );
  });

  it('camera omits the mic when includeMicrophone is false', async () => {
    const { result } = renderHook(() =>
      useMediaRecorder({ source: 'camera', includeMicrophone: false }),
    );
    await act(async () => {
      await result.current.request();
    });
    const getUserMedia = navigator.mediaDevices.getUserMedia as ReturnType<typeof vi.fn>;
    expect(getUserMedia).toHaveBeenCalledWith(
      expect.objectContaining({ video: true, audio: false }),
    );
  });

  it('passes all MediaRecorder encoding hints through to the browser', async () => {
    const { result } = renderHook(() =>
      useMediaRecorder({
        source: 'camera',
        bitsPerSecond: 4_000_000,
        audioBitsPerSecond: 192_000,
        videoBitsPerSecond: 3_800_000,
        audioBitrateMode: 'constant',
        videoKeyFrameIntervalCount: 60,
      }),
    );
    await act(async () => {
      await result.current.request();
    });

    expect(recorderConstructionOptions[0]).toMatchObject({
      bitsPerSecond: 4_000_000,
      audioBitsPerSecond: 192_000,
      videoBitsPerSecond: 3_800_000,
      audioBitrateMode: 'constant',
      videoKeyFrameIntervalCount: 60,
    });
  });

  it('cancel() tears down state and stops the stream tracks', async () => {
    const { result } = renderHook(() => useMediaRecorder({ source: 'mic' }));

    await act(async () => {
      await result.current.request();
    });
    const stream = result.current.stream as unknown as FakeMediaStream;
    expect(stream).not.toBeNull();
    const tracks = stream.getTracks();

    act(() => {
      result.current.cancel();
    });

    expect(result.current.state).toBe('idle');
    expect(result.current.stream).toBeNull();
    expect(tracks.every((t) => t.stop.mock.calls.length > 0)).toBe(true);
  });

  it('stops the display-capture track after a screen take is finalized', async () => {
    const displayTrack = new FakeMediaStreamTrack('video');
    const displayStream = new FakeMediaStream([displayTrack]);
    const getDisplayMedia = vi.fn().mockResolvedValue(displayStream);
    stubMediaDevices({ getDisplayMedia, getUserMedia: vi.fn() });
    const { result } = renderHook(() => useMediaRecorder({ source: 'screen' }));

    await act(async () => result.current.request());
    act(() => result.current.start());
    await act(async () => result.current.stop());

    expect(result.current.state).toBe('stopped');
    expect(result.current.blob).toBeInstanceOf(Blob);
    expect(displayTrack.stop).toHaveBeenCalled();
    expect(displayStream.active).toBe(false);
    // The inactive stream stays available so save-time filename metadata can
    // still distinguish screen/video/audio tracks without keeping them live.
    expect(result.current.stream).toBe(displayStream as unknown as MediaStream);
  });

  it('deduplicates concurrent permission requests', async () => {
    let resolve!: (stream: FakeMediaStream) => void;
    const pending = new Promise<FakeMediaStream>((res) => {
      resolve = res;
    });
    const getUserMedia = vi.fn().mockReturnValue(pending);
    stubMediaDevices({ getUserMedia });
    const stream = new FakeMediaStream([new FakeMediaStreamTrack('audio')]);
    const { result } = renderHook(() => useMediaRecorder({ source: 'mic' }));
    let first!: Promise<void>;
    let second!: Promise<void>;
    act(() => {
      first = result.current.request();
      second = result.current.request();
    });
    expect(getUserMedia).toHaveBeenCalledTimes(1);
    resolve(stream);
    await act(async () => Promise.all([first, second]));
    expect(result.current.state).toBe('ready');
  });

  it('releases an acquired stream when recorder construction fails', async () => {
    class ThrowingRecorder {
      static isTypeSupported() {
        return true;
      }
      constructor() {
        throw new Error('construction failed');
      }
    }
    (globalThis as { MediaRecorder?: unknown }).MediaRecorder = ThrowingRecorder;
    const { result } = renderHook(() => useMediaRecorder({ source: 'mic' }));
    await act(async () => {
      await expect(result.current.request()).rejects.toThrow('construction failed');
    });
    expect(lastStream?.getTracks().every((track) => track.stop.mock.calls.length > 0)).toBe(true);
  });

  it('ignores a late onstop event after cancel', async () => {
    const { result } = renderHook(() => useMediaRecorder({ source: 'mic' }));
    await act(async () => result.current.request());
    act(() => result.current.start());
    const lateOnStop = recorders[0].onstop;
    act(() => result.current.cancel());
    act(() => lateOnStop?.());
    expect(result.current.state).toBe('idle');
    expect(result.current.blob).toBeNull();
  });

  it('returns the same in-flight stop promise to repeated callers', async () => {
    const { result } = renderHook(() => useMediaRecorder({ source: 'mic' }));
    await act(async () => result.current.request());
    act(() => result.current.start());
    const recorder = recorders[0];
    const complete = recorder.onstop!;
    recorder.stop = vi.fn(() => {
      recorder.state = 'inactive';
    });
    let first!: Promise<Blob | null>;
    let second!: Promise<Blob | null>;
    act(() => {
      first = result.current.stop();
      second = result.current.stop();
    });
    expect(second).toBe(first);
    act(() => complete());
    await first;
    expect(result.current.state).toBe('stopped');
  });

  it('leaves the camera lane null for a single-stream source', async () => {
    stubMediaDevices({
      getUserMedia: vi
        .fn()
        .mockResolvedValue(
          new FakeMediaStream([
            new FakeMediaStreamTrack('video'),
            new FakeMediaStreamTrack('audio'),
          ]),
        ),
      getDisplayMedia: vi.fn(),
    });
    const { result } = renderHook(() => useMediaRecorder({ source: 'camera' }));
    await act(async () => {
      await result.current.request();
    });
    expect(result.current.camera).toBeNull();
    expect(result.current.cameraOffsetSec).toBeNull();
    expect(recorders).toHaveLength(1);
  });
});

/** Wire the navigator so screen (getDisplayMedia) and camera (getUserMedia)
 * resolve to specific streams for the dual `'screen+camera'` path. */
function stubDualStreams(screen: FakeMediaStream, camera: FakeMediaStream) {
  const getDisplayMedia = vi.fn().mockResolvedValue(screen);
  const getUserMedia = vi.fn().mockResolvedValue(camera);
  stubMediaDevices({ getUserMedia, getDisplayMedia });
  return { getDisplayMedia, getUserMedia };
}

describe('useMediaRecorder — screen + camera (dual lane)', () => {
  it('acquires the screen before the camera and exposes a camera lane', async () => {
    const screen = new FakeMediaStream([new FakeMediaStreamTrack('video')]);
    const camera = new FakeMediaStream([
      new FakeMediaStreamTrack('video'),
      new FakeMediaStreamTrack('audio'),
    ]);
    const { getDisplayMedia, getUserMedia } = stubDualStreams(screen, camera);

    const { result } = renderHook(() => useMediaRecorder({ source: 'screen+camera' }));
    await act(async () => {
      await result.current.request();
    });

    expect(result.current.state).toBe('ready');
    expect(result.current.directory).toBe('video');
    expect(result.current.stream).toBe(screen as unknown as MediaStream);
    expect(result.current.camera?.stream).toBe(camera as unknown as MediaStream);
    expect(recorders).toHaveLength(2);
    // Screen must be requested first (it consumes the click's transient activation).
    expect(getDisplayMedia.mock.invocationCallOrder[0]).toBeLessThan(
      getUserMedia.mock.invocationCallOrder[0],
    );
  });

  it('applies independent display and camera constraints to the two lanes', async () => {
    const screen = new FakeMediaStream([new FakeMediaStreamTrack('video')]);
    const camera = new FakeMediaStream([new FakeMediaStreamTrack('video')]);
    const { getDisplayMedia, getUserMedia } = stubDualStreams(screen, camera);
    const cameraConstraints = {
      deviceId: { exact: 'camera-2' },
      aspectRatio: { exact: 4 / 3 },
    };
    const screenConstraints = {
      displaySurface: { ideal: 'window' },
      frameRate: { ideal: 60 },
    };
    const screenAudioConstraints = {
      suppressLocalAudioPlayback: true,
    } as MediaTrackConstraints;

    const { result } = renderHook(() =>
      useMediaRecorder({
        source: 'screen+camera',
        videoConstraints: cameraConstraints,
        screenVideoConstraints: screenConstraints,
        screenAudioConstraints,
        systemAudio: true,
      }),
    );
    await act(async () => {
      await result.current.request();
    });

    expect(getDisplayMedia).toHaveBeenCalledWith(
      expect.objectContaining({
        video: screenConstraints,
        audio: screenAudioConstraints,
      }),
    );
    expect(getUserMedia).toHaveBeenCalledWith(
      expect.objectContaining({ video: cameraConstraints }),
    );
  });

  it('errors and releases the screen when the camera is denied', async () => {
    const screenTrack = new FakeMediaStreamTrack('video');
    const screen = new FakeMediaStream([screenTrack]);
    const getDisplayMedia = vi.fn().mockResolvedValue(screen);
    const getUserMedia = vi.fn().mockRejectedValue(new DOMException('denied', 'NotAllowedError'));
    stubMediaDevices({ getUserMedia, getDisplayMedia });

    const { result } = renderHook(() => useMediaRecorder({ source: 'screen+camera' }));
    await act(async () => {
      // getUserMedia rejects with a DOMException; the hook normalizes it, so
      // assert the rejection propagates rather than pinning its message.
      await expect(result.current.request()).rejects.toThrow();
    });

    expect(result.current.state).toBe('error');
    expect(result.current.camera).toBeNull();
    // The screen capture acquired first must be released, not left stranded.
    expect(screenTrack.stop).toHaveBeenCalled();
  });

  it('starts both lanes and resolves stop only after both flush, with a measured offset', async () => {
    const screen = new FakeMediaStream([new FakeMediaStreamTrack('video')]);
    const camera = new FakeMediaStream([
      new FakeMediaStreamTrack('video'),
      new FakeMediaStreamTrack('audio'),
    ]);
    stubDualStreams(screen, camera);

    const { result } = renderHook(() => useMediaRecorder({ source: 'screen+camera' }));
    await act(async () => {
      await result.current.request();
    });
    act(() => {
      result.current.start();
    });
    expect(recorders[0].state).toBe('recording');
    expect(recorders[1].state).toBe('recording');
    const clock = vi.spyOn(performance, 'now').mockReturnValue(1000);
    recorders[0].onstart?.();
    clock.mockReturnValue(1250);
    recorders[1].onstart?.();
    clock.mockRestore();

    let blob: Blob | null = null;
    await act(async () => {
      blob = await result.current.stop();
    });
    expect(result.current.state).toBe('stopped');
    expect(blob).toBeInstanceOf(Blob);
    expect(result.current.blob).toBeInstanceOf(Blob);
    expect(result.current.camera?.blob).toBeInstanceOf(Blob);
    // The camera started a quarter of a second after the screen.
    expect(result.current.cameraOffsetSec).toBe(0.25);
    expect(screen.active).toBe(false);
    expect(camera.active).toBe(false);
  });

  it('cancel() stops the tracks of both the screen and camera streams', async () => {
    const screenTrack = new FakeMediaStreamTrack('video');
    const camVideo = new FakeMediaStreamTrack('video');
    const camAudio = new FakeMediaStreamTrack('audio');
    stubDualStreams(new FakeMediaStream([screenTrack]), new FakeMediaStream([camVideo, camAudio]));

    const { result } = renderHook(() => useMediaRecorder({ source: 'screen+camera' }));
    await act(async () => {
      await result.current.request();
    });
    act(() => {
      result.current.cancel();
    });

    expect(result.current.state).toBe('idle');
    expect(result.current.camera).toBeNull();
    expect(screenTrack.stop).toHaveBeenCalled();
    expect(camVideo.stop).toHaveBeenCalled();
    expect(camAudio.stop).toHaveBeenCalled();
  });

  it('auto-stops the whole take when the screen share ends mid-recording', async () => {
    const screenTrack = new FakeMediaStreamTrack('video');
    stubDualStreams(
      new FakeMediaStream([screenTrack]),
      new FakeMediaStream([new FakeMediaStreamTrack('video')]),
    );

    const { result } = renderHook(() => useMediaRecorder({ source: 'screen+camera' }));
    await act(async () => {
      await result.current.request();
    });
    act(() => {
      result.current.start();
    });
    expect(result.current.state).toBe('recording');

    await act(async () => {
      screenTrack.end(); // browser "Stop sharing"
    });

    expect(result.current.state).toBe('stopped');
    expect(result.current.blob).toBeInstanceOf(Blob);
    expect(result.current.camera?.blob).toBeInstanceOf(Blob);
  });

  it('cancels the take (releasing the camera) when the screen share ends before recording', async () => {
    const screenTrack = new FakeMediaStreamTrack('video');
    const camVideo = new FakeMediaStreamTrack('video');
    stubDualStreams(new FakeMediaStream([screenTrack]), new FakeMediaStream([camVideo]));

    const { result } = renderHook(() => useMediaRecorder({ source: 'screen+camera' }));
    await act(async () => {
      await result.current.request();
    });
    expect(result.current.state).toBe('ready');

    await act(async () => {
      screenTrack.end();
    });

    expect(result.current.state).toBe('idle');
    expect(camVideo.stop).toHaveBeenCalled();
  });
});

describe('useMediaRecorder — system audio mixed into mic / camera', () => {
  it('mixes system audio into a mic recording; the display video is discarded', async () => {
    const micTrack = new FakeMediaStreamTrack('audio');
    const sysAudio = new FakeMediaStreamTrack('audio');
    const sysVideo = new FakeMediaStreamTrack('video');
    const getUserMedia = vi.fn().mockResolvedValue(new FakeMediaStream([micTrack]));
    const getDisplayMedia = vi.fn().mockResolvedValue(new FakeMediaStream([sysVideo, sysAudio]));
    stubMediaDevices({ getUserMedia, getDisplayMedia });

    const { result } = renderHook(() => useMediaRecorder({ source: 'mic', systemAudio: true }));
    await act(async () => {
      await result.current.request();
    });

    expect(result.current.state).toBe('ready');
    expect(result.current.directory).toBe('audio');
    // System audio comes from a display capture, taken BEFORE the mic so it
    // still holds the click's transient activation.
    expect(getDisplayMedia).toHaveBeenCalled();
    expect(getDisplayMedia.mock.invocationCallOrder[0]).toBeLessThan(
      getUserMedia.mock.invocationCallOrder[0],
    );
    // Only the audio is kept — the shared surface's video is discarded.
    expect(sysVideo.stop).toHaveBeenCalled();

    act(() => result.current.start());
    await act(async () => result.current.stop());
    // The system-audio track alone is enough to keep Chromium's sharing
    // indicator active, so finishing the take must dispose it too.
    expect(sysAudio.stop).toHaveBeenCalled();
  });

  it('mixes system audio into a camera recording', async () => {
    const camVideo = new FakeMediaStreamTrack('video');
    const camAudio = new FakeMediaStreamTrack('audio');
    const sysAudio = new FakeMediaStreamTrack('audio');
    const sysVideo = new FakeMediaStreamTrack('video');
    const getUserMedia = vi.fn().mockResolvedValue(new FakeMediaStream([camVideo, camAudio]));
    const getDisplayMedia = vi.fn().mockResolvedValue(new FakeMediaStream([sysVideo, sysAudio]));
    stubMediaDevices({ getUserMedia, getDisplayMedia });

    const { result } = renderHook(() => useMediaRecorder({ source: 'camera', systemAudio: true }));
    await act(async () => {
      await result.current.request();
    });

    expect(result.current.state).toBe('ready');
    expect(result.current.directory).toBe('video');
    expect(getDisplayMedia).toHaveBeenCalled();
    expect(sysVideo.stop).toHaveBeenCalled();
    // The recorder gets the camera's picture and one track mixed from both sounds.
    const recorded = recorders[0].stream;
    expect(recorded.getVideoTracks()).toEqual([camVideo]);
    expect(recorded.getAudioTracks()).toHaveLength(1);
    expect(recorded.getAudioTracks()[0]).not.toBe(camAudio);
    expect(mixedTracks).toHaveLength(2);
    expect(mixedTracks[0]).toBe(camAudio);
    expect(mixedTracks[1]).toBe(sysAudio);
  });

  it('errors when the system-audio picker is denied, without acquiring the camera', async () => {
    const getDisplayMedia = vi
      .fn()
      .mockRejectedValue(new DOMException('denied', 'NotAllowedError'));
    const getUserMedia = vi
      .fn()
      .mockResolvedValue(new FakeMediaStream([new FakeMediaStreamTrack('video')]));
    stubMediaDevices({ getUserMedia, getDisplayMedia });

    const { result } = renderHook(() => useMediaRecorder({ source: 'camera', systemAudio: true }));
    await act(async () => {
      await expect(result.current.request()).rejects.toThrow();
    });

    expect(result.current.state).toBe('error');
    // System audio is taken first — a denied picker means the camera is never
    // acquired (no stranded camera indicator).
    expect(getUserMedia).not.toHaveBeenCalled();
  });

  it('releases the captured system audio when the camera is then denied', async () => {
    const sysAudio = new FakeMediaStreamTrack('audio');
    const sysVideo = new FakeMediaStreamTrack('video');
    const getDisplayMedia = vi.fn().mockResolvedValue(new FakeMediaStream([sysVideo, sysAudio]));
    const getUserMedia = vi.fn().mockRejectedValue(new DOMException('denied', 'NotAllowedError'));
    stubMediaDevices({ getUserMedia, getDisplayMedia });

    const { result } = renderHook(() => useMediaRecorder({ source: 'camera', systemAudio: true }));
    await act(async () => {
      await expect(result.current.request()).rejects.toThrow();
    });

    expect(result.current.state).toBe('error');
    expect(sysAudio.stop).toHaveBeenCalled(); // not left live
    expect(sysVideo.stop).toHaveBeenCalled();
  });

  it('records without system audio when the user shares no audio track', async () => {
    const camVideo = new FakeMediaStreamTrack('video');
    const sysVideo = new FakeMediaStreamTrack('video'); // user didn't tick "share audio"
    const getUserMedia = vi.fn().mockResolvedValue(new FakeMediaStream([camVideo]));
    const getDisplayMedia = vi.fn().mockResolvedValue(new FakeMediaStream([sysVideo]));
    stubMediaDevices({ getUserMedia, getDisplayMedia });

    const { result } = renderHook(() => useMediaRecorder({ source: 'camera', systemAudio: true }));
    await act(async () => {
      await result.current.request();
    });

    // The take still proceeds — just without system audio.
    expect(result.current.state).toBe('ready');
    expect(sysVideo.stop).toHaveBeenCalled();
  });
});

/** The browser ends a recorder on its own: final data, then `stop`, with no call to stop(). */
function endByItself(recorder: FakeMediaRecorder, error?: DOMException) {
  recorder.state = 'inactive';
  if (error) recorder.onerror?.({ error });
  recorder.ondataavailable?.({ data: new Blob(['kept'], { type: recorder.mimeType }) });
  recorder.onstop?.();
}

describe('useMediaRecorder — closing the dialog that captures', () => {
  /** The dialog cancels and goes away in one update, as RecorderModal's close does. */
  function openDialog(source: RecorderSource) {
    let recorder!: UseMediaRecorderResult;
    let close!: () => void;
    function Dialog() {
      recorder = useMediaRecorder({ source });
      return null;
    }
    function Host() {
      const [open, setOpen] = useState(true);
      close = () => {
        recorder.cancel();
        setOpen(false);
      };
      return open ? createElement(Dialog) : null;
    }
    render(createElement(Host));
    return { recorder: () => recorder, close: () => act(() => close()) };
  }

  /** Every capture the browser grants, in order. */
  function stubGrants(getUserMedia?: () => Promise<FakeMediaStream>) {
    const granted: FakeMediaStreamTrack[] = [];
    const grant = async (...kinds: ('audio' | 'video')[]) => {
      const tracks = kinds.map((kind) => new FakeMediaStreamTrack(kind));
      granted.push(...tracks);
      return new FakeMediaStream(tracks);
    };
    stubMediaDevices({
      getUserMedia:
        getUserMedia ??
        (({ video }: MediaStreamConstraints) => (video ? grant('video', 'audio') : grant('audio'))),
      getDisplayMedia: () => grant('video', 'audio'),
    });
    return granted;
  }

  const live = (tracks: FakeMediaStreamTrack[]) => tracks.filter((t) => t.readyState === 'live');

  it.each(
    (['mic', 'camera', 'screen', 'screen+mic', 'screen+camera'] as const).flatMap((source) => [
      [source, 'previewing'] as const,
      [source, 'recording'] as const,
    ]),
  )('releases every %s capture while %s', async (source, phase) => {
    const granted = stubGrants();
    const dialog = openDialog(source);
    await act(async () => dialog.recorder().request());
    if (phase === 'recording') {
      act(() => dialog.recorder().start());
      act(() => recorders[0].ondataavailable?.({ data: new Blob(['chunk']) }));
    }
    expect(live(granted).length).toBeGreaterThan(0);

    dialog.close();
    expect(live(granted)).toEqual([]);
  });

  it.each(['screen+mic', 'screen+camera'] as const)(
    'releases the shared screen of a %s take while the other permission is still asked for',
    async (source) => {
      let answer!: (stream: FakeMediaStream) => void;
      const granted = stubGrants(() => new Promise((resolve) => (answer = resolve)));
      const dialog = openDialog(source);
      await act(async () => {
        void dialog.recorder().request();
      });
      expect(live(granted)).toHaveLength(2);

      dialog.close();
      expect(live(granted)).toEqual([]);

      const late = new FakeMediaStreamTrack('audio');
      await act(async () => answer(new FakeMediaStream([late])));
      expect(late.readyState).toBe('ended');
    },
  );
});

describe('useMediaRecorder — a take the browser ends by itself', () => {
  async function record(source: 'mic' | 'camera' | 'screen+camera') {
    const { result } = renderHook(() => useMediaRecorder({ source }));
    await act(async () => result.current.request());
    act(() => result.current.start());
    return result;
  }

  it.each(['mic', 'camera'] as const)(
    'finishes the %s take when the device disappears',
    async (source) => {
      const result = await record(source);
      await act(async () => endByItself(recorders[0]));

      expect(result.current.state).toBe('stopped');
      expect(result.current.blob?.size).toBe(4);
      await expect(result.current.stop()).resolves.toBe(result.current.blob);
    },
  );

  it('ends the take when its only track ends while the recorder keeps running', async () => {
    const result = await record('mic');
    await act(async () => lastStream!.tracks[0].end());

    expect(result.current.state).toBe('stopped');
    expect(result.current.blob?.size).toBe(5);
  });

  it('keeps what was recorded before a recorder error, and still reports the error', async () => {
    const result = await record('mic');
    const failure = new DOMException('Encoder failed', 'UnknownError');
    await act(async () => endByItself(recorders[0], failure));

    expect(result.current.state).toBe('stopped');
    expect(result.current.blob?.size).toBe(4);
    expect(result.current.error).not.toBeNull();
  });

  it('ends in the error state when the recorder fails before recording anything', async () => {
    const result = await record('mic');
    vi.useFakeTimers();
    try {
      // WebKit sends no `stop` event after a failed start.
      recorders[0].state = 'inactive';
      act(() => {
        recorders[0].onerror?.({ error: new DOMException('Encoder failed', 'UnknownError') });
      });
      act(() => vi.advanceTimersByTime(5000));
    } finally {
      vi.useRealTimers();
    }
    expect(result.current.state).toBe('error');
    expect(result.current.blob).toBeNull();
  });

  it('keeps recording the screen, and keeps the camera part, when the camera disappears', async () => {
    const result = await record('screen+camera');
    await act(async () => endByItself(recorders[1]));
    expect(result.current.state).toBe('recording');

    await act(async () => result.current.stop());
    expect(result.current.state).toBe('stopped');
    expect(result.current.blob?.size).toBe(5);
    expect(result.current.camera?.blob?.size).toBe(4);
  });

  it('keeps both files of a screen and camera take when the screen recorder fails', async () => {
    const result = await record('screen+camera');
    await act(async () => endByItself(recorders[0], new DOMException('failed', 'UnknownError')));

    expect(result.current.state).toBe('stopped');
    expect(result.current.blob?.size).toBe(4);
    expect(result.current.camera?.blob?.size).toBe(5);
  });

  it('names the format the browser chose when none of the known ones is supported', async () => {
    const isTypeSupported = vi.spyOn(FakeMediaRecorder, 'isTypeSupported').mockReturnValue(false);
    try {
      const result = await record('mic');
      await act(async () => result.current.stop());
      expect(result.current.mimeType).toBe('audio/webm');
    } finally {
      isTypeSupported.mockRestore();
    }
  });
});

describe('useMediaRecorder — starting over', () => {
  it('drops a take that is reset while its recorder is still stopping', async () => {
    const { result } = renderHook(() => useMediaRecorder({ source: 'mic' }));
    await act(async () => result.current.request());
    act(() => result.current.start());
    const [recorder] = recorders;
    // A browser delivers the last chunk and the stop event later.
    recorder.stop = () => {
      recorder.state = 'inactive';
    };
    let taken: Promise<Blob | null> | undefined;
    act(() => {
      taken = result.current.stop();
      result.current.reset();
    });
    await act(async () => {
      recorder.ondataavailable?.({ data: new Blob(['tail']) });
      recorder.onstop?.();
    });

    await expect(taken).resolves.toBeNull();
    expect(result.current.state).toBe('idle');
    expect(result.current.blob).toBeNull();
    expect(lastStream!.active).toBe(false);
  });

  it('forgets the camera of a finished take when the next one has a single source', async () => {
    const { result, rerender } = renderHook(useMediaRecorder, {
      initialProps: { source: 'screen+camera' } as UseMediaRecorderOptions,
    });
    await act(async () => result.current.request());
    act(() => result.current.start());
    await act(async () => void (await result.current.stop()));
    expect(result.current.camera?.blob).toBeTruthy();

    rerender({ source: 'mic' });
    await act(async () => result.current.request());
    expect(result.current.camera).toBeNull();
    recorders[1].start = () => {
      throw new DOMException('No live tracks', 'NotSupportedError');
    };
    act(() => result.current.start());
    expect(result.current.state).toBe('recording');
  });
});

describe('useMediaRecorder recording size limits', () => {
  it('stops at the byte threshold and retains the complete final encoder flush', async () => {
    const { result } = renderHook(() => useMediaRecorder({ maxRecordingBytes: 8 }));
    await act(async () => {
      await result.current.request();
    });
    act(() => result.current.start());
    await act(async () => {
      recorders[0].ondataavailable?.({ data: new Blob(['12345678']) });
    });
    expect(result.current.state).toBe('stopped');
    expect(result.current.limitReached).toBe(true);
    // The threshold chunk PLUS the five-byte final flush ('hello').
    expect(result.current.blob?.size).toBe(13);
    expect(result.current.recordedBytes).toBe(13);
    expect(lastStream!.active).toBe(false);
    act(() => result.current.reset());
    expect(result.current.recordedBytes).toBe(0);
    expect(result.current.limitReached).toBe(false);
  });

  it('counts both lanes and stops them together without discarding either final chunk', async () => {
    const { result } = renderHook(() =>
      useMediaRecorder({ source: 'screen+camera', maxRecordingBytes: 8 }),
    );
    await act(async () => {
      await result.current.request();
    });
    act(() => result.current.start());
    act(() => recorders[0].ondataavailable?.({ data: new Blob(['1234']) }));
    expect(result.current.state).toBe('recording');
    await act(async () => {
      recorders[1].ondataavailable?.({ data: new Blob(['5678']) });
    });
    expect(result.current.state).toBe('stopped');
    expect(result.current.limitReached).toBe(true);
    expect(result.current.recordedBytes).toBe(18);
    expect(result.current.blob?.size).toBe(9);
    expect(result.current.camera?.blob?.size).toBe(9);
    expect(recorders.every((recorder) => !recorder.stream.active)).toBe(true);
  });

  it('retains a delayed oversized chunk and waits for the final stop event', async () => {
    const { result } = renderHook(() => useMediaRecorder({ maxRecordingBytes: 8 }));
    await act(async () => {
      await result.current.request();
    });
    act(() => result.current.start());
    const recorder = recorders[0];
    recorder.stop = vi.fn(() => {
      recorder.state = 'inactive';
    });
    act(() => recorder.ondataavailable?.({ data: new Blob(['1234567890123456']) }));
    expect(result.current.state).toBe('stopping');
    expect(result.current.blob).toBeNull();
    await act(async () => {
      recorder.ondataavailable?.({ data: new Blob(['final']) });
      recorder.onstop?.();
    });
    expect(result.current.state).toBe('stopped');
    expect(result.current.blob?.size).toBe(21);
    expect(result.current.recordedBytes).toBe(21);
    expect(recorder.stop).toHaveBeenCalledTimes(1);
  });

  it('ignores stale data from a discarded capture', async () => {
    const { result } = renderHook(() => useMediaRecorder({ maxRecordingBytes: 8 }));
    await act(async () => {
      await result.current.request();
    });
    act(() => result.current.start());
    const staleData = recorders[0].ondataavailable!;
    act(() => result.current.cancel());
    act(() => staleData({ data: new Blob(['123456789']) }));
    expect(result.current.recordedBytes).toBe(0);
    expect(result.current.limitReached).toBe(false);
    expect(result.current.state).toBe('idle');
  });
});
