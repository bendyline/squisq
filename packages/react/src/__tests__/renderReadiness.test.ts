import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { blockVideoSourceTime, seekVideoToFrame } from '../docPlayer/renderReadiness';

beforeEach(() => {
  vi.spyOn(document, 'hasFocus').mockReturnValue(true);
});

afterEach(() => {
  vi.useRealTimers();
  vi.restoreAllMocks();
});

function controllableVideo(
  options: { duration?: number; clampToDuration?: boolean; audioOnly?: boolean } = {},
): {
  video: HTMLVideoElement;
  setSeeking: (value: boolean) => void;
  setReadyState: (value: number) => void;
  advanceTime: (value: number) => void;
  assignedTimes: number[];
} {
  const video = document.createElement('video');
  const duration = options.duration ?? Number.NaN;
  let currentTime = 0;
  let seeking = false;
  let readyState: number = HTMLMediaElement.HAVE_NOTHING;
  const assignedTimes: number[] = [];
  Object.defineProperties(video, {
    currentTime: {
      configurable: true,
      get: () => currentTime,
      set: (value: number) => {
        assignedTimes.push(value);
        currentTime =
          options.clampToDuration && Number.isFinite(duration) ? Math.min(value, duration) : value;
        seeking = true;
      },
    },
    duration: { configurable: true, get: () => duration },
    seeking: { configurable: true, get: () => seeking },
    readyState: { configurable: true, get: () => readyState },
    videoWidth: { configurable: true, get: () => (options.audioOnly ? 0 : 640) },
    videoHeight: { configurable: true, get: () => (options.audioOnly ? 0 : 480) },
  });
  vi.spyOn(video, 'pause').mockImplementation(() => undefined);
  return {
    video,
    setSeeking: (value) => {
      seeking = value;
    },
    setReadyState: (value) => {
      readyState = value;
    },
    advanceTime: (value) => {
      currentTime = value;
    },
    assignedTimes,
  };
}

describe('blockVideoSourceTime', () => {
  function blockVideo(attrs: Record<string, string>): HTMLVideoElement {
    const video = document.createElement('video');
    Object.assign(video.dataset, attrs);
    return video;
  }

  it('advances from the in-point by block time and stops at the out-point', () => {
    const video = blockVideo({ clipStart: '10', clipEnd: '20' });
    expect(blockVideoSourceTime(video, 3)).toBe(13);
    expect(blockVideoSourceTime(video, 30)).toBe(20);
  });

  it('holds at the in-point until the clip start offset', () => {
    const video = blockVideo({ clipStart: '10', clipEnd: '20', startAt: '2' });
    expect(blockVideoSourceTime(video, 1)).toBe(10);
    expect(blockVideoSourceTime(video, 5)).toBe(13);
  });

  it('maps played time past a cut to the source time after it', () => {
    const video = blockVideo({ clipStart: '0', clipEnd: '20', cuts: '2-5' });
    expect(blockVideoSourceTime(video, 1)).toBe(1);
    expect(blockVideoSourceTime(video, 3)).toBe(6);
  });
});

describe('seekVideoToFrame', () => {
  it('skips an audio-only source authored with a video element', async () => {
    const { video, setReadyState, assignedTimes } = controllableVideo({
      duration: 246,
      audioOnly: true,
    });
    const play = vi.spyOn(video, 'play').mockResolvedValue(undefined);
    video.dataset.captureSequential = 'true';
    setReadyState(HTMLMediaElement.HAVE_METADATA);

    await expect(seekVideoToFrame(video, 66)).resolves.toBeUndefined();
    expect(play).not.toHaveBeenCalled();
    expect(video.pause).toHaveBeenCalledOnce();
    expect(assignedTimes).toEqual([]);
  });

  it('waits for the requested decoded frame instead of trusting currentTime assignment', async () => {
    const { video, setSeeking, setReadyState } = controllableVideo();
    let presentFrame: VideoFrameRequestCallback | null = null;
    const requestFrame = vi.fn((callback: VideoFrameRequestCallback) => {
      presentFrame = callback;
      return 7;
    });
    const cancelFrame = vi.fn();
    Object.defineProperties(video, {
      requestVideoFrameCallback: { configurable: true, value: requestFrame },
      cancelVideoFrameCallback: { configurable: true, value: cancelFrame },
    });
    document.body.appendChild(video);

    const pending = seekVideoToFrame(video, 2.5);
    await Promise.resolve();
    expect(video.currentTime).toBe(2.5);
    expect(requestFrame).not.toHaveBeenCalled();

    setReadyState(HTMLMediaElement.HAVE_CURRENT_DATA);
    setSeeking(false);
    video.dispatchEvent(new Event('seeked'));
    expect(requestFrame).toHaveBeenCalledOnce();

    presentFrame!(0, { mediaTime: 2.5 } as VideoFrameCallbackMetadata);
    await expect(pending).resolves.toBeUndefined();
    expect(cancelFrame).not.toHaveBeenCalled();
    video.remove();
  });

  it('goes on after a settled seek whose frame is never reported presented (headless capture)', async () => {
    vi.useFakeTimers();
    const { video, setSeeking, setReadyState } = controllableVideo();
    // A page captured by screenshots with no display: the callback is accepted and never runs.
    const requestFrame = vi.fn(() => 7);
    Object.defineProperties(video, {
      requestVideoFrameCallback: { configurable: true, value: requestFrame },
      cancelVideoFrameCallback: { configurable: true, value: vi.fn() },
    });
    document.body.appendChild(video);

    let settled = false;
    const pending = seekVideoToFrame(video, 2.5, 2_000).then(() => {
      settled = true;
    });
    setReadyState(HTMLMediaElement.HAVE_CURRENT_DATA);
    setSeeking(false);
    video.dispatchEvent(new Event('seeked'));
    expect(requestFrame).toHaveBeenCalledOnce();

    // Not at once: a browser with a display reports the frame within a refresh or two.
    await vi.advanceTimersByTimeAsync(100);
    expect(settled).toBe(false);
    // After the grace and the paint that follows it, well inside the 2 s budget.
    await vi.advanceTimersByTimeAsync(150);
    await pending;
    expect(settled).toBe(true);
    video.remove();
    vi.useRealTimers();
  });

  it('does not await a compositor callback for an invisible capture surface', async () => {
    const { video, setSeeking, setReadyState } = controllableVideo();
    const requestFrame = vi.fn(() => 7);
    Object.defineProperty(video, 'requestVideoFrameCallback', {
      configurable: true,
      value: requestFrame,
    });
    const captureSurface = document.createElement('div');
    captureSurface.style.opacity = '0';
    captureSurface.appendChild(video);
    document.body.appendChild(captureSurface);

    const pending = seekVideoToFrame(video, 0);
    setReadyState(HTMLMediaElement.HAVE_CURRENT_DATA);
    setSeeking(false);
    video.dispatchEvent(new Event('seeked'));

    await expect(pending).resolves.toBeUndefined();
    expect(requestFrame).not.toHaveBeenCalled();
    captureSurface.remove();
  });

  it('uses seeked plus readyState when presented-frame callbacks are unavailable', async () => {
    const { video, setSeeking, setReadyState } = controllableVideo();
    const pending = seekVideoToFrame(video, 1.25);

    setReadyState(HTMLMediaElement.HAVE_CURRENT_DATA);
    setSeeking(false);
    video.dispatchEvent(new Event('seeked'));

    await expect(pending).resolves.toBeUndefined();
  });

  it('observes a completed hidden seek when the browser omits readiness events', async () => {
    vi.useFakeTimers();
    const { video, setSeeking, setReadyState } = controllableVideo();
    const captureSurface = document.createElement('div');
    captureSurface.style.opacity = '0';
    captureSurface.appendChild(video);
    document.body.appendChild(captureSurface);

    const pending = seekVideoToFrame(video, 3, 250);
    setReadyState(HTMLMediaElement.HAVE_ENOUGH_DATA);
    setSeeking(false);

    await vi.advanceTimersByTimeAsync(16);
    await expect(pending).resolves.toBeUndefined();
    captureSurface.remove();
  });

  it('advances a capture-marked recorder WebM without assigning currentTime', async () => {
    vi.useFakeTimers();
    const { video, setReadyState, advanceTime, assignedTimes } = controllableVideo({
      duration: 304.534,
    });
    // Chromium can leave play() pending after playback has already advanced.
    // The frame monitor must not await this promise before it starts polling.
    const play = vi.spyOn(video, 'play').mockImplementation(() => new Promise<void>(() => {}));
    video.dataset.captureSequential = 'true';
    setReadyState(HTMLMediaElement.HAVE_ENOUGH_DATA);

    const pending = seekVideoToFrame(video, 1 / 30, 250);
    await Promise.resolve();
    expect(play).toHaveBeenCalledOnce();
    expect(assignedTimes).toEqual([]);

    advanceTime(0.034);
    await vi.advanceTimersByTimeAsync(16);
    await expect(pending).resolves.toBeUndefined();
    expect(assignedTimes).toEqual([]);
    expect(video.playbackRate).toBe(1);
    expect(video.pause).toHaveBeenCalledOnce();
  });

  it('holds each recorder frame stable between monotonic playback steps', async () => {
    vi.useFakeTimers();
    const { video, setReadyState, advanceTime, assignedTimes } = controllableVideo({
      duration: 304.534,
    });
    const play = vi.spyOn(video, 'play').mockResolvedValue(undefined);
    video.dataset.captureSequential = 'true';
    setReadyState(HTMLMediaElement.HAVE_ENOUGH_DATA);

    const first = seekVideoToFrame(video, 1 / 24, 250);
    advanceTime(0.042);
    video.dispatchEvent(new Event('timeupdate'));
    await expect(first).resolves.toBeUndefined();

    const second = seekVideoToFrame(video, 2 / 24, 250);
    advanceTime(0.084);
    video.dispatchEvent(new Event('timeupdate'));
    await expect(second).resolves.toBeUndefined();

    expect(play).toHaveBeenCalledTimes(2);
    expect(video.pause).toHaveBeenCalledTimes(2);
    expect(assignedTimes).toEqual([]);
  });

  it('waits while hidden so recorder playback cannot run ahead of the export timeline', async () => {
    vi.useFakeTimers();
    let visibilityState: DocumentVisibilityState = 'hidden';
    vi.spyOn(document, 'visibilityState', 'get').mockImplementation(() => visibilityState);
    const { video, setReadyState, advanceTime, assignedTimes } = controllableVideo({
      duration: 304.534,
    });
    const play = vi.spyOn(video, 'play').mockResolvedValue(undefined);
    video.dataset.captureSequential = 'true';
    setReadyState(HTMLMediaElement.HAVE_ENOUGH_DATA);

    const pending = seekVideoToFrame(video, 1 / 30, 250);
    await Promise.resolve();
    expect(play).not.toHaveBeenCalled();
    expect(assignedTimes).toEqual([]);

    await vi.advanceTimersByTimeAsync(2_000);
    expect(play).not.toHaveBeenCalled();

    visibilityState = 'visible';
    document.dispatchEvent(new Event('visibilitychange'));
    expect(play).toHaveBeenCalledOnce();
    advanceTime(0.034);
    video.dispatchEvent(new Event('timeupdate'));
    await expect(pending).resolves.toBeUndefined();
    expect(video.pause).toHaveBeenCalledOnce();
  });

  it('continues recorder playback when a visible browser window loses focus', async () => {
    vi.useFakeTimers();
    vi.spyOn(document, 'hasFocus').mockReturnValue(false);
    vi.spyOn(document, 'visibilityState', 'get').mockReturnValue('visible');
    const { video, setReadyState, advanceTime } = controllableVideo({
      duration: 304.534,
    });
    const play = vi.spyOn(video, 'play').mockResolvedValue(undefined);
    video.dataset.captureSequential = 'true';
    setReadyState(HTMLMediaElement.HAVE_ENOUGH_DATA);

    const pending = seekVideoToFrame(video, 1 / 30, 250);
    await Promise.resolve();
    expect(play).toHaveBeenCalledOnce();

    window.dispatchEvent(new Event('blur'));
    expect(video.pause).not.toHaveBeenCalled();

    advanceTime(0.034);
    video.dispatchEvent(new Event('timeupdate'));
    await expect(pending).resolves.toBeUndefined();
    expect(video.pause).toHaveBeenCalledOnce();
  });

  it('pauses an ahead recorder WebM instead of seeking it backward', async () => {
    const { video, setReadyState, advanceTime, assignedTimes } = controllableVideo({
      duration: 304.534,
    });
    video.dataset.captureSequential = 'true';
    setReadyState(HTMLMediaElement.HAVE_ENOUGH_DATA);
    advanceTime(2.2);

    await expect(seekVideoToFrame(video, 2)).resolves.toBeUndefined();

    expect(video.pause).toHaveBeenCalledOnce();
    expect(assignedTimes).toEqual([]);
  });

  it('pauses its watchdog while the capture document is hidden and resumes visibly', async () => {
    vi.useFakeTimers();
    let visibilityState: DocumentVisibilityState = 'visible';
    vi.spyOn(document, 'visibilityState', 'get').mockImplementation(() => visibilityState);
    const { video, setReadyState, advanceTime } = controllableVideo({
      duration: 304.534,
    });
    const play = vi.spyOn(video, 'play').mockResolvedValue(undefined);
    video.dataset.captureSequential = 'true';
    setReadyState(HTMLMediaElement.HAVE_ENOUGH_DATA);
    let settled = false;

    const pending = seekVideoToFrame(video, 1 / 30, 250);
    void pending.then(
      () => {
        settled = true;
      },
      () => {
        settled = true;
      },
    );
    await Promise.resolve();
    expect(play).toHaveBeenCalledOnce();

    visibilityState = 'hidden';
    document.dispatchEvent(new Event('visibilitychange'));
    expect(video.pause).toHaveBeenCalledOnce();
    await vi.advanceTimersByTimeAsync(2_000);
    expect(settled).toBe(false);

    visibilityState = 'visible';
    document.dispatchEvent(new Event('visibilitychange'));
    expect(play).toHaveBeenCalledTimes(2);
    advanceTime(0.034);
    video.dispatchEvent(new Event('timeupdate'));
    await expect(pending).resolves.toBeUndefined();
    expect(video.pause).toHaveBeenCalledTimes(2);
  });

  it('accepts the terminal frame when the requested time exceeds the exact media duration', async () => {
    vi.useFakeTimers();
    const { video, setSeeking, setReadyState } = controllableVideo({
      duration: 10.608,
      clampToDuration: true,
    });
    const captureSurface = document.createElement('div');
    captureSurface.style.opacity = '0';
    captureSurface.appendChild(video);
    document.body.appendChild(captureSurface);

    const pending = seekVideoToFrame(video, 10.625, 250);
    expect(video.currentTime).toBe(10.608);
    setReadyState(HTMLMediaElement.HAVE_ENOUGH_DATA);
    setSeeking(false);

    await vi.advanceTimersByTimeAsync(16);
    await expect(pending).resolves.toBeUndefined();
    captureSurface.remove();
  });

  it('holds its seek watchdog while the capture document is hidden and re-seeks on resume', async () => {
    vi.useFakeTimers();
    let visibilityState: DocumentVisibilityState = 'visible';
    vi.spyOn(document, 'visibilityState', 'get').mockImplementation(() => visibilityState);
    const { video, setSeeking, setReadyState, advanceTime, assignedTimes } = controllableVideo();
    const captureSurface = document.createElement('div');
    captureSurface.style.opacity = '0';
    captureSurface.appendChild(video);
    document.body.appendChild(captureSurface);
    let settled = false;

    const pending = seekVideoToFrame(video, 3, 250);
    void pending.then(
      () => {
        settled = true;
      },
      () => {
        settled = true;
      },
    );
    expect(assignedTimes).toEqual([3]);

    // Chromium suspends the media pipeline for a backgrounded export window and
    // drops the pending seek. Idle wall-clock is not a decode failure.
    visibilityState = 'hidden';
    document.dispatchEvent(new Event('visibilitychange'));
    setSeeking(false);
    advanceTime(0);
    await vi.advanceTimersByTimeAsync(2_000);
    expect(settled).toBe(false);

    visibilityState = 'visible';
    document.dispatchEvent(new Event('visibilitychange'));
    expect(assignedTimes).toEqual([3, 3]);

    setReadyState(HTMLMediaElement.HAVE_ENOUGH_DATA);
    setSeeking(false);
    advanceTime(3);
    await vi.advanceTimersByTimeAsync(16);
    await expect(pending).resolves.toBeUndefined();
    captureSurface.remove();
  });

  it('takes a seek that completed while the document was hidden', async () => {
    vi.useFakeTimers();
    let visibilityState: DocumentVisibilityState = 'hidden';
    vi.spyOn(document, 'visibilityState', 'get').mockImplementation(() => visibilityState);
    const { video, setSeeking, setReadyState, advanceTime, assignedTimes } = controllableVideo();
    const captureSurface = document.createElement('div');
    captureSurface.style.opacity = '0';
    captureSurface.appendChild(video);
    document.body.appendChild(captureSurface);

    const pending = seekVideoToFrame(video, 3, 250);
    advanceTime(3);
    setSeeking(false);
    setReadyState(HTMLMediaElement.HAVE_ENOUGH_DATA);

    visibilityState = 'visible';
    document.dispatchEvent(new Event('visibilitychange'));

    await expect(pending).resolves.toBeUndefined();
    expect(assignedTimes).toEqual([3]);
    captureSurface.remove();
  });

  it('asks again for a frame whose element reloaded its source after the first seek', async () => {
    vi.useFakeTimers();
    const { video, setSeeking, setReadyState, advanceTime, assignedTimes } = controllableVideo({
      duration: 19,
    });
    const pending = seekVideoToFrame(video, 0.032, 2_000);
    expect(assignedTimes).toEqual([0.032]);

    // The block's resolved URL loads: the element starts again at 0, idle, with data.
    advanceTime(0);
    setSeeking(false);
    setReadyState(HTMLMediaElement.HAVE_ENOUGH_DATA);
    await vi.advanceTimersByTimeAsync(16);
    expect(assignedTimes).toEqual([0.032, 0.032]);

    setSeeking(false);
    video.dispatchEvent(new Event('seeked'));
    await vi.advanceTimersByTimeAsync(200);
    await expect(pending).resolves.toBeUndefined();
  });

  it('reports a video that never produces the requested frame', async () => {
    vi.useFakeTimers();
    const { video } = controllableVideo();
    const pending = seekVideoToFrame(video, 3, 250);
    const rejection = expect(pending).rejects.toThrow(
      'Video frame did not become ready at 3.000s within 250ms',
    );

    await vi.advanceTimersByTimeAsync(250);
    await rejection;
  });
});
