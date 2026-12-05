import { renderHook } from '@testing-library/react';
import type { Doc, MediaProvider } from '@bendyline/squisq/schemas';
import { resolveTheme } from '@bendyline/squisq/schemas';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import {
  clearCaptionOverlayBackdrops,
  clearScheduledUnderlayBackdrops,
  coverSourceRect,
  createCaptureMediaResolutionTracker,
  createCaptureSvgRasterCache,
  createInlineProvider,
  canCompositeScheduledPipVideos,
  compositeScheduledPipVideos,
  drawScheduledVideosOnto,
  getCaptionLayerStateKey,
  getCaptureCaptionOverlays,
  getFrameVisualStateKey,
  planScheduledVideoComposite,
  prepareScheduledVideoClones,
  primeIndeterminateCaptureVideos,
  rasterizeCaptureSvgClones,
  releaseCaptureCloneCanvases,
  releaseCaptureSvgRasterCache,
  resolveScheduledVideoCompositePlan,
  shouldIgnoreCaptureCaptionSibling,
  useFrameCapture,
  waitForCaptureAssets,
  waitForCaptureMediaResolutions,
  waitForVisualUpdate,
} from '../hooks/useFrameCapture';
import {
  CaptureVideoFrameRegistry,
  DecodedVideoCursor,
  resolveCaptureVideoImage,
  type DecodedFrameSampleSource,
} from '../hooks/captureVideoFrames';

const frameCaptureMocks = vi.hoisted(() => {
  const render = vi.fn();
  const unmount = vi.fn();
  return {
    render,
    unmount,
    createRoot: vi.fn(() => ({ render, unmount })),
    html2canvas: vi.fn(),
  };
});

vi.mock('react-dom/client', () => ({ createRoot: frameCaptureMocks.createRoot }));
vi.mock('@bendyline/squisq-react', () => ({
  DocPlayer: 'mock-doc-player',
  MediaContext: { Provider: 'mock-media-provider' },
  decodeSvgImages: async () => undefined,
}));
vi.mock('html2canvas', () => ({ default: frameCaptureMocks.html2canvas }));

const originalImageDecodeDescriptor = Object.getOwnPropertyDescriptor(
  HTMLImageElement.prototype,
  'decode',
);

function stubImageDecode(implementation: (image: HTMLImageElement) => Promise<void>) {
  const decode = vi.fn(function (this: HTMLImageElement) {
    return implementation(this);
  });
  Object.defineProperty(HTMLImageElement.prototype, 'decode', {
    configurable: true,
    value: decode,
  });
  return decode;
}

beforeEach(() => vi.clearAllMocks());
afterEach(() => {
  vi.useRealTimers();
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
  if (originalImageDecodeDescriptor) {
    Object.defineProperty(HTMLImageElement.prototype, 'decode', originalImageDecodeDescriptor);
  } else {
    Reflect.deleteProperty(HTMLImageElement.prototype, 'decode');
  }
});

describe('waitForVisualUpdate', () => {
  it('settles through its timeout when Chromium suspends animation frames', async () => {
    vi.useFakeTimers();
    vi.spyOn(document, 'visibilityState', 'get').mockReturnValue('visible');
    const requestFrame = vi.fn(() => 1);
    vi.stubGlobal('requestAnimationFrame', requestFrame);
    vi.stubGlobal('cancelAnimationFrame', vi.fn());

    const pending = waitForVisualUpdate(2);
    await vi.advanceTimersByTimeAsync(100);

    await expect(pending).resolves.toBeUndefined();
    expect(requestFrame).toHaveBeenCalledOnce();
  });

  it('uses an immediate task when the document is already hidden', async () => {
    vi.useFakeTimers();
    vi.spyOn(document, 'visibilityState', 'get').mockReturnValue('hidden');
    const requestFrame = vi.fn(() => 1);
    vi.stubGlobal('requestAnimationFrame', requestFrame);

    const pending = waitForVisualUpdate(2);
    await vi.advanceTimersByTimeAsync(0);

    await expect(pending).resolves.toBeUndefined();
    expect(requestFrame).not.toHaveBeenCalled();
  });
});

describe('createInlineProvider', () => {
  it('reports media metadata, MIME types, and revokes every generated URL', async () => {
    const blobs: Blob[] = [];
    const create = vi.spyOn(URL, 'createObjectURL').mockImplementation((blob) => {
      blobs.push(blob as Blob);
      return `blob:${blobs.length}`;
    });
    const revoke = vi.spyOn(URL, 'revokeObjectURL').mockImplementation(() => undefined);
    const provider = createInlineProvider(
      new Map([
        ['photo.JPG', new Uint8Array([1, 2, 3]).buffer],
        ['drawing.svg', new Uint8Array([4, 5]).buffer],
        ['recording.webm', new Uint8Array([6]).buffer],
        ['unknown.bin', new Uint8Array([7]).buffer],
      ]),
    );

    expect(create).toHaveBeenCalledTimes(4);
    expect(blobs.map((blob) => blob.type)).toEqual([
      'image/jpeg',
      'image/svg+xml',
      'video/webm',
      'application/octet-stream',
    ]);
    expect(await provider.resolveUrl('photo.JPG')).toBe('blob:1');
    expect(await provider.resolveUrl('not-present.png')).toBe('not-present.png');
    expect(await provider.listMedia()).toEqual([
      { name: 'photo.JPG', mimeType: 'image/jpeg', size: 3 },
      { name: 'drawing.svg', mimeType: 'image/svg+xml', size: 2 },
      { name: 'recording.webm', mimeType: 'video/webm', size: 1 },
      { name: 'unknown.bin', mimeType: 'application/octet-stream', size: 1 },
    ]);
    await expect(provider.addMedia('new.png', new ArrayBuffer(0), 'image/png')).rejects.toThrow(
      'Read-only',
    );
    await expect(provider.removeMedia('photo.JPG')).rejects.toThrow('Read-only');

    provider.dispose();

    expect(revoke.mock.calls.map(([url]) => url)).toEqual(['blob:1', 'blob:2', 'blob:3', 'blob:4']);
    expect(await provider.resolveUrl('photo.JPG')).toBe('photo.JPG');
  });

  it("resolves what it does not hold through the caller's provider, without owning it", async () => {
    vi.spyOn(URL, 'createObjectURL').mockReturnValue('blob:listed');
    vi.spyOn(URL, 'revokeObjectURL').mockImplementation(() => undefined);
    // A host that can resolve media it cannot list: a document opened on its
    // own reads its pictures from beside it on disk.
    const fallback: MediaProvider = {
      resolveUrl: vi.fn(async (path: string) => {
        if (path === 'notes_files/beside.png') return 'blob:from-host';
        throw new Error('gone');
      }),
      listMedia: vi.fn(async () => []),
      addMedia: vi.fn(),
      removeMedia: vi.fn(),
      dispose: vi.fn(),
    };
    const provider = createInlineProvider(
      new Map([['notes_files/listed.png', new Uint8Array([1]).buffer]]),
      fallback,
    );

    expect(await provider.resolveUrl('notes_files/listed.png')).toBe('blob:listed');
    expect(await provider.resolveUrl('notes_files/beside.png')).toBe('blob:from-host');
    // A failed lookup is a missing asset, as it was without a fallback.
    expect(await provider.resolveUrl('notes_files/missing.png')).toBe('notes_files/missing.png');
    expect(fallback.resolveUrl).not.toHaveBeenCalledWith('notes_files/listed.png');

    provider.dispose();
    expect(fallback.dispose).not.toHaveBeenCalled();
    // Once disposed, the caller's provider is not consulted again.
    expect(await provider.resolveUrl('notes_files/beside.png')).toBe('notes_files/beside.png');
    expect(fallback.resolveUrl).toHaveBeenCalledTimes(2);
  });
});

describe('capture media resolution', () => {
  it('retains a completed cached-resolution signal until the capture barrier observes it', async () => {
    const provider: MediaProvider = {
      resolveUrl: vi.fn(async () => 'blob:cached-hero'),
      listMedia: async () => [],
      addMedia: async () => {
        throw new Error('Read-only');
      },
      removeMedia: async () => undefined,
      dispose: vi.fn(),
    };
    const tracker = createCaptureMediaResolutionTracker(provider);

    await expect(tracker.provider.resolveUrl('hero.png')).resolves.toBe('blob:cached-hero');

    expect(await tracker.waitForSettled()).toBe(true);
    expect(await tracker.waitForSettled()).toBe(false);
  });

  it('waits for a provider URL to reach the DOM before decoding its image', async () => {
    let resolveUrl!: (value: string) => void;
    const dispose = vi.fn();
    const provider: MediaProvider = {
      resolveUrl: vi.fn(
        () =>
          new Promise<string>((resolve) => {
            resolveUrl = resolve;
          }),
      ),
      listMedia: async () => [],
      addMedia: async () => {
        throw new Error('Read-only');
      },
      removeMedia: async () => undefined,
      dispose,
    };
    const tracker = createCaptureMediaResolutionTracker(provider);
    const root = document.createElement('div');
    root.innerHTML = '<img src="./hero.png">';
    const image = root.querySelector('img')!;
    const decode = vi.fn(async () => {
      if (image.getAttribute('src') !== 'blob:resolved-hero') {
        throw new DOMException('The source image cannot be decoded.', 'EncodingError');
      }
    });
    Object.defineProperty(image, 'decode', { configurable: true, value: decode });
    vi.stubGlobal('requestAnimationFrame', (callback: FrameRequestCallback) => {
      callback(0);
      return 1;
    });
    vi.stubGlobal('cancelAnimationFrame', vi.fn());

    const resolution = tracker.provider
      .resolveUrl('hero.png')
      .then((url) => image.setAttribute('src', url));
    const ready = waitForCaptureMediaResolutions(tracker).then(() => waitForCaptureAssets(root));
    await Promise.resolve();

    expect(decode).not.toHaveBeenCalled();
    resolveUrl('blob:resolved-hero');
    await resolution;
    await ready;

    expect(decode).toHaveBeenCalledOnce();
    tracker.provider.dispose();
    expect(dispose).not.toHaveBeenCalled();
  });

  /** Tracker over a provider that maps `video/recorder.webm` to a blob URL. */
  function recorderTracker() {
    return createCaptureMediaResolutionTracker({
      resolveUrl: vi.fn(async (path: string) =>
        path === 'video/recorder.webm' ? 'blob:recorder' : path,
      ),
      listMedia: async () => [],
      addMedia: async () => {
        throw new Error('Read-only');
      },
      removeMedia: async () => undefined,
      dispose: vi.fn(),
    });
  }

  /** Count animation frames, running `onFrame` before each callback. */
  function stubAnimationFrames(onFrame: (frame: number) => void = () => undefined) {
    vi.spyOn(document, 'visibilityState', 'get').mockReturnValue('visible');
    let frames = 0;
    vi.stubGlobal('requestAnimationFrame', (callback: FrameRequestCallback) => {
      frames += 1;
      onFrame(frames);
      queueMicrotask(() => callback(0));
      return frames;
    });
    vi.stubGlobal('cancelAnimationFrame', vi.fn());
    return () => frames;
  }

  it('waits for React to commit a resolved URL before capture binds the element', async () => {
    const tracker = recorderTracker();
    const root = document.createElement('div');
    root.innerHTML = '<video src="./video/recorder.webm"></video>';
    const video = root.querySelector('video')!;
    // The provider promise settles at once, but React commits the URL a few
    // frames later. Returning earlier hands the relative fallback to the
    // decoder binding, which skips it, and the recorder WebM is indexed instead.
    stubAnimationFrames((frame) => {
      if (frame === 3) video.setAttribute('src', 'blob:recorder');
    });

    await tracker.provider.resolveUrl('video/recorder.webm');
    await waitForCaptureMediaResolutions(tracker, root);

    expect(video.getAttribute('src')).toBe('blob:recorder');
  });

  it('waits for an image still showing the empty URL useMediaUrl renders while pending', async () => {
    const tracker = createCaptureMediaResolutionTracker({
      resolveUrl: vi.fn(async (path: string) => (path === 'hero.png' ? 'blob:hero' : path)),
      listMedia: async () => [],
      addMedia: async () => {
        throw new Error('Read-only');
      },
      removeMedia: async () => undefined,
      dispose: vi.fn(),
    });
    const root = document.createElement('div');
    root.innerHTML = '<img src="">';
    const image = root.querySelector('img')!;
    // An animation frame can run before React's commit task; decoding the
    // empty src then fails the export with an EncodingError.
    stubAnimationFrames((frame) => {
      if (frame === 3) image.setAttribute('src', 'blob:hero');
    });

    await tracker.provider.resolveUrl('hero.png');
    await waitForCaptureMediaResolutions(tracker, root);

    expect(image.getAttribute('src')).toBe('blob:hero');
  });

  it('does not wait on a path the provider left unresolved', async () => {
    const tracker = recorderTracker();
    const root = document.createElement('div');
    root.innerHTML = '<img src="./missing.png">';
    const frames = stubAnimationFrames();

    await tracker.provider.resolveUrl('missing.png');
    await waitForCaptureMediaResolutions(tracker, root);

    // One frame for the settled resolution; none waiting on the fallback.
    expect(frames()).toBe(1);
  });

  it('stops waiting on a fallback that never commits', async () => {
    const tracker = recorderTracker();
    const root = document.createElement('div');
    root.innerHTML = '<video src="./video/recorder.webm"></video>';
    const frames = stubAnimationFrames();

    await tracker.provider.resolveUrl('video/recorder.webm');
    await waitForCaptureMediaResolutions(tracker, root);

    expect(root.querySelector('video')!.getAttribute('src')).toBe('./video/recorder.webm');
    expect(frames()).toBeGreaterThan(1);
    expect(frames()).toBeLessThanOrEqual(11);

    // Nothing new resolved: later captures take the fast path.
    const framesBefore = frames();
    await waitForCaptureMediaResolutions(tracker, root);
    expect(frames()).toBe(framesBefore);
  });
});

describe('waitForCaptureAssets', () => {
  it('decodes each newly mounted image once', async () => {
    const root = document.createElement('div');
    root.innerHTML = '<img src="frame.png">';
    const image = root.querySelector('img')!;
    const decode = vi.fn(async () => undefined);
    Object.defineProperty(image, 'decode', { configurable: true, value: decode });
    const decoded = new WeakSet<HTMLImageElement>();

    await waitForCaptureAssets(root, decoded);
    await waitForCaptureAssets(root, decoded);

    expect(decode).toHaveBeenCalledOnce();
  });

  it('surfaces image decode failures instead of capturing a blank asset', async () => {
    const root = document.createElement('div');
    root.innerHTML = '<img src="broken.png" alt="Quarterly chart">';
    const image = root.querySelector('img')!;
    Object.defineProperty(image, 'decode', {
      configurable: true,
      value: vi.fn(async () => {
        throw new DOMException('The source image cannot be decoded.', 'EncodingError');
      }),
    });

    await expect(waitForCaptureAssets(root)).rejects.toThrow(
      'Image "Quarterly chart" could not be decoded: The source image cannot be decoded.',
    );
  });
});

describe('primeIndeterminateCaptureVideos', () => {
  it('indexes a recorder WebM once and restores its current frame', async () => {
    const root = document.createElement('div');
    root.innerHTML = '<video src="camera.webm"></video>';
    const video = root.querySelector('video')!;
    let duration = Number.POSITIVE_INFINITY;
    let currentTime = 12.5;
    let seeking = false;
    const assignments: number[] = [];
    Object.defineProperties(video, {
      currentSrc: { configurable: true, get: () => 'blob:camera-webm' },
      duration: { configurable: true, get: () => duration },
      currentTime: {
        configurable: true,
        get: () => currentTime,
        set: (value: number) => {
          assignments.push(value);
          seeking = true;
          queueMicrotask(() => {
            if (value > 1e100) {
              duration = 304.534;
              currentTime = duration;
              video.dispatchEvent(new Event('durationchange'));
            } else {
              currentTime = value;
            }
            seeking = false;
            video.dispatchEvent(new Event('seeked'));
          });
        },
      },
      readyState: { configurable: true, get: () => HTMLMediaElement.HAVE_ENOUGH_DATA },
      seeking: { configurable: true, get: () => seeking },
      pause: { configurable: true, value: vi.fn() },
      videoWidth: { configurable: true, value: 640 },
      videoHeight: { configurable: true, value: 480 },
    });
    const primed = new WeakSet<HTMLVideoElement>();

    expect(await primeIndeterminateCaptureVideos(root, primed)).toBe(1);
    expect(assignments).toEqual([1e101, 12.5]);
    expect(video.pause).toHaveBeenCalledOnce();
    expect(currentTime).toBe(12.5);
    expect(video.dataset.captureSequential).toBe('true');

    // An unchanged primed element remains a no-op.
    expect(await primeIndeterminateCaptureVideos(root, primed)).toBe(0);
    expect(assignments).toEqual([1e101, 12.5]);

    // React may keep this element while its src reloads. The new resource
    // starts indeterminate again and must not be skipped because of WeakSet.
    duration = Number.POSITIVE_INFINITY;
    expect(await primeIndeterminateCaptureVideos(root, primed)).toBe(1);
    expect(assignments).toEqual([1e101, 12.5, 1e101, 12.5]);
  });

  it('indexes a scheduled clip whose provider URL resolves after the first pass', async () => {
    const root = document.createElement('div');
    root.innerHTML = '<video></video>';
    const video = root.querySelector('video')!;
    let source = '';
    let duration = Number.NaN;
    let currentTime = 0;
    let seeking = false;
    const assignments: number[] = [];
    Object.defineProperties(video, {
      currentSrc: { configurable: true, get: () => source },
      duration: { configurable: true, get: () => duration },
      currentTime: {
        configurable: true,
        get: () => currentTime,
        set: (value: number) => {
          assignments.push(value);
          seeking = true;
          queueMicrotask(() => {
            if (value > 1e100) {
              duration = 304.534;
              currentTime = duration;
              video.dispatchEvent(new Event('durationchange'));
            } else {
              currentTime = value;
            }
            seeking = false;
            video.dispatchEvent(new Event('seeked'));
          });
        },
      },
      readyState: {
        configurable: true,
        get: () => (source ? HTMLMediaElement.HAVE_ENOUGH_DATA : HTMLMediaElement.HAVE_NOTHING),
      },
      seeking: { configurable: true, get: () => seeking },
      pause: { configurable: true, value: vi.fn() },
      videoWidth: { configurable: true, get: () => (source ? 640 : 0) },
      videoHeight: { configurable: true, get: () => (source ? 480 : 0) },
    });
    const primed = new WeakSet<HTMLVideoElement>();

    // MediaClipLayer mounts the element before MediaProvider resolves its URL.
    expect(await primeIndeterminateCaptureVideos(root, primed)).toBe(0);
    expect(assignments).toEqual([]);

    // The recorder WebM lands moments later. Remembering the empty element as
    // primed would leave duration=Infinity, and Chromium clamps every seek on
    // such a source back to zero.
    source = 'blob:camera-webm';
    duration = Number.POSITIVE_INFINITY;

    expect(await primeIndeterminateCaptureVideos(root, primed)).toBe(1);
    expect(assignments).toEqual([1e101, 0]);
    expect(video.dataset.captureSequential).toBe('true');
    expect(await primeIndeterminateCaptureVideos(root, primed)).toBe(0);
  });

  it('claims an element for capture before its indexing probe', async () => {
    const root = document.createElement('div');
    root.innerHTML = '<video src="camera.webm"></video>';
    const video = root.querySelector('video')!;
    let duration = Number.POSITIVE_INFINITY;
    let currentTime = 0;
    let seeking = false;
    const flagAtSeek: Array<string | undefined> = [];
    Object.defineProperties(video, {
      currentSrc: { configurable: true, get: () => 'blob:camera-webm' },
      duration: { configurable: true, get: () => duration },
      currentTime: {
        configurable: true,
        get: () => currentTime,
        set: (value: number) => {
          // A clip layer that re-renders now (DocPlayer re-derives its schedule
          // when a duration probe lands) seeks every element it still owns back
          // to its in-point, which cancels this probe. The capture flag is what
          // tells the layer to keep its hands off.
          flagAtSeek.push(video.dataset.captureSequential);
          seeking = true;
          queueMicrotask(() => {
            if (value > 1e100) {
              duration = 1556.743;
              currentTime = duration;
              video.dispatchEvent(new Event('durationchange'));
            } else {
              currentTime = value;
            }
            seeking = false;
            video.dispatchEvent(new Event('seeked'));
          });
        },
      },
      readyState: { configurable: true, get: () => HTMLMediaElement.HAVE_ENOUGH_DATA },
      seeking: { configurable: true, get: () => seeking },
      pause: { configurable: true, value: vi.fn() },
      videoWidth: { configurable: true, value: 640 },
      videoHeight: { configurable: true, value: 480 },
    });

    expect(await primeIndeterminateCaptureVideos(root)).toBe(1);
    expect(flagAtSeek).toEqual(['true', 'true']);
  });

  it('skips an Opus-only source authored with a video element', async () => {
    const root = document.createElement('div');
    root.innerHTML = '<video src="audio/narration.webm"></video>';
    const video = root.querySelector('video')!;
    const setCurrentTime = vi.fn();
    Object.defineProperties(video, {
      currentSrc: { configurable: true, get: () => 'blob:narration-webm' },
      duration: { configurable: true, value: Number.POSITIVE_INFINITY },
      currentTime: { configurable: true, get: () => 66, set: setCurrentTime },
      readyState: { configurable: true, value: HTMLMediaElement.HAVE_METADATA },
      videoWidth: { configurable: true, value: 0 },
      videoHeight: { configurable: true, value: 0 },
      pause: { configurable: true, value: vi.fn() },
    });
    const primed = new WeakSet<HTMLVideoElement>();

    expect(await primeIndeterminateCaptureVideos(root, primed)).toBe(0);
    expect(await primeIndeterminateCaptureVideos(root, primed)).toBe(0);
    expect(setCurrentTime).not.toHaveBeenCalled();
    expect(video.pause).not.toHaveBeenCalled();
    expect(video.dataset.captureSequential).toBeUndefined();
  });

  it('flags ordinary finite-duration video for sequential capture without probing it', async () => {
    const root = document.createElement('div');
    root.innerHTML = '<video src="indexed.mp4"></video>';
    const video = root.querySelector('video')!;
    const setCurrentTime = vi.fn();
    Object.defineProperties(video, {
      currentSrc: { configurable: true, get: () => 'blob:indexed-mp4' },
      duration: { configurable: true, value: 30 },
      currentTime: { configurable: true, get: () => 4, set: setCurrentTime },
      readyState: { configurable: true, value: HTMLMediaElement.HAVE_METADATA },
      pause: { configurable: true, value: vi.fn() },
      videoWidth: { configurable: true, value: 640 },
      videoHeight: { configurable: true, value: 480 },
    });
    const primed = new WeakSet<HTMLVideoElement>();

    // Count stays 0: flagging does not move the video's position, so the
    // caller must not re-run its seek barrier for it.
    expect(await primeIndeterminateCaptureVideos(root, primed)).toBe(0);
    // Per-frame currentTime seeks decode from the previous keyframe, which
    // degrades progressively on sparse-keyframe screen recordings — finite
    // sources take the sequential playback path exactly like recorder WebMs.
    expect(video.dataset.captureSequential).toBe('true');
    expect(setCurrentTime).not.toHaveBeenCalled();
    expect(video.pause).not.toHaveBeenCalled();

    expect(await primeIndeterminateCaptureVideos(root, primed)).toBe(0);
    expect(setCurrentTime).not.toHaveBeenCalled();
  });
});

describe('getFrameVisualStateKey', () => {
  it('reuses static DOM but invalidates for DOM changes and opaque animated media', () => {
    const root = document.createElement('div');
    root.innerHTML = '<div>Static hold</div>';

    expect(getFrameVisualStateKey(root, 0)).toBe(getFrameVisualStateKey(root, 3));

    const beforeChange = getFrameVisualStateKey(root, 0);
    root.innerHTML = '<div>Next slide</div>';
    expect(getFrameVisualStateKey(root, 0)).not.toBe(beforeChange);

    root.innerHTML = '<img src="loop.gif" alt="Animated">';
    expect(getFrameVisualStateKey(root, 0)).not.toBe(getFrameVisualStateKey(root, 0.1));
  });

  it('tracks animation progress but reuses a settled animation hold', () => {
    const root = document.createElement('div');
    let progress = 0.25;
    Object.defineProperty(root, 'getAnimations', {
      configurable: true,
      value: () => [
        {
          playState: 'paused',
          effect: { getComputedTiming: () => ({ progress, currentIteration: 0 }) },
        },
      ],
    });

    const quarterFrame = getFrameVisualStateKey(root, 0.25);
    progress = 0.5;
    expect(getFrameVisualStateKey(root, 0.5)).not.toBe(quarterFrame);

    progress = 1;
    expect(getFrameVisualStateKey(root, 1)).toBe(getFrameVisualStateKey(root, 3));
  });

  it('can exclude scheduled video clocks from a separately-composited base raster', () => {
    const root = document.createElement('div');
    root.innerHTML =
      '<div class="doc-player__media-clips" data-presentation="picture-in-picture">' +
      '<video data-clip-id="camera" data-active="true"></video></div>';
    const video = root.querySelector('video')!;
    let currentTime = 1;
    Object.defineProperties(video, {
      currentTime: { configurable: true, get: () => currentTime },
      videoWidth: { configurable: true, value: 640 },
      videoHeight: { configurable: true, value: 480 },
      readyState: { configurable: true, value: HTMLMediaElement.HAVE_CURRENT_DATA },
    });

    const fullAtOne = getFrameVisualStateKey(root, 1);
    const baseAtOne = getFrameVisualStateKey(root, 1, {
      ignoreScheduledVideoFrames: true,
    });
    currentTime = 2;

    expect(getFrameVisualStateKey(root, 2)).not.toBe(fullAtOne);
    expect(getFrameVisualStateKey(root, 2, { ignoreScheduledVideoFrames: true })).toBe(baseAtOne);
  });
});

describe('capture clone raster lifetime', () => {
  it('replaces full-slide SVGs with closeable bitmaps and releases their canvas stores', async () => {
    const originalRoot = document.createElement('div');
    originalRoot.innerHTML =
      '<svg class="block-svg" viewBox="0 0 1920 1080" data-block-id="intro"></svg>';
    const clonedRoot = document.createElement('div');
    clonedRoot.innerHTML =
      '<svg class="block-svg" viewBox="0 0 1920 1080" data-block-id="intro" ' +
      'style="display:block;opacity:0.75"></svg>';
    const originalSvg = originalRoot.querySelector<SVGSVGElement>('svg')!;
    vi.spyOn(originalSvg, 'getBoundingClientRect').mockReturnValue({
      x: 0,
      y: 0,
      top: 0,
      right: 800,
      bottom: 450,
      left: 0,
      width: 800,
      height: 450,
      toJSON: () => ({}),
    });
    const drawImage = vi.fn();
    vi.spyOn(HTMLCanvasElement.prototype, 'getContext').mockReturnValue({
      clearRect: vi.fn(),
      drawImage,
    } as unknown as CanvasRenderingContext2D);
    const decode = stubImageDecode(async () => undefined);
    const bitmap = { close: vi.fn() } as unknown as ImageBitmap;
    let decodedSvgSource = '';
    const createBitmap = vi.fn(async (source: HTMLImageElement) => {
      decodedSvgSource = source.src;
      return bitmap;
    });
    vi.stubGlobal('createImageBitmap', createBitmap);

    const transientCanvases = await rasterizeCaptureSvgClones(originalRoot, clonedRoot);

    const replacement = clonedRoot.querySelector<HTMLCanvasElement>('canvas')!;
    expect(clonedRoot.querySelector('svg.block-svg')).toBeNull();
    expect(replacement.className).toBe('block-svg');
    expect(replacement.dataset.blockId).toBe('intro');
    expect(replacement.dataset.svgCaptureClone).toBe('true');
    expect(replacement.style.opacity).toBe('0.75');
    expect(replacement.width).toBe(800);
    expect(replacement.height).toBe(450);
    expect(decode).toHaveBeenCalledOnce();
    expect(decodedSvgSource).toMatch(/^data:image\/svg\+xml;charset=utf-8,/);
    expect(createBitmap).toHaveBeenCalledWith(expect.any(HTMLImageElement));
    expect(drawImage).toHaveBeenNthCalledWith(1, bitmap, 0, 0, 800, 450);
    expect(drawImage).toHaveBeenNthCalledWith(2, expect.any(HTMLCanvasElement), 0, 0, 800, 450);
    expect(bitmap.close).toHaveBeenCalledOnce();
    expect((createBitmap.mock.calls[0][0] as HTMLImageElement).getAttribute('src')).toBeNull();
    expect(transientCanvases).toEqual([replacement]);

    releaseCaptureCloneCanvases(transientCanvases);

    expect(replacement.width).toBe(0);
    expect(replacement.height).toBe(0);
  });

  it('freezes captured animation styles and applies slide opacity only once', async () => {
    const originalRoot = document.createElement('div');
    originalRoot.innerHTML =
      '<svg class="block-svg transition-fade-enter" viewBox="0 0 640 360" style="opacity:0.5;animation-name:fadeIn">' +
      '<g class="anim-fadeIn" style="opacity:0.75;transform:translateY(5px);animation-name:fadeIn"><text>Visible title</text></g></svg>';
    const clone = originalRoot.cloneNode(true) as HTMLElement;
    vi.spyOn(HTMLCanvasElement.prototype, 'getContext').mockReturnValue({
      clearRect: vi.fn(),
      drawImage: vi.fn(),
    } as unknown as CanvasRenderingContext2D);
    let serialized = '';
    stubImageDecode(async (image) => {
      serialized = decodeURIComponent(image.src.split(',')[1]);
    });
    vi.stubGlobal(
      'createImageBitmap',
      vi.fn(async () => ({ close: vi.fn() })),
    );

    await rasterizeCaptureSvgClones(originalRoot, clone);

    const raster = document.createElement('div');
    raster.innerHTML = serialized;
    const svg = raster.querySelector('svg')!;
    const group = svg.querySelector('g')!;
    expect(svg.style.opacity).toBe('1');
    expect(group.style.opacity).toBe('0.75');
    expect(group.style.transform).toBe('translateY(5px)');
    expect(group.style.animation).toBe('none');
    expect(group.style.getPropertyPriority('animation')).toBe('important');
    const canvas = clone.querySelector('canvas')!;
    expect(canvas.style.opacity).toBe('0.5');
    expect(canvas.style.animation).toBe('none');
    expect(originalRoot.querySelector('svg')!.style.animationName).toBe('fadeIn');
  });

  it('lets foreignObject HTML paint its own color and never paints scroll bars', async () => {
    const originalRoot = document.createElement('div');
    // html2canvas copies computed styles onto SVG clones, freezing the host
    // page's text fill; a table cell's own color must still win.
    originalRoot.innerHTML =
      '<svg class="block-svg" viewBox="0 0 640 360" style="-webkit-text-fill-color: rgb(0, 0, 0)">' +
      '<foreignObject width="640" height="360" style="-webkit-text-fill-color: rgb(0, 0, 0)">' +
      '<div xmlns="http://www.w3.org/1999/xhtml" style="overflow: auto">' +
      '<table><tr><td style="color: rgb(243, 237, 224)">Cell</td></tr></table>' +
      '</div></foreignObject></svg>';
    const clone = originalRoot.cloneNode(true) as HTMLElement;
    vi.spyOn(HTMLCanvasElement.prototype, 'getContext').mockReturnValue({
      clearRect: vi.fn(),
      drawImage: vi.fn(),
    } as unknown as CanvasRenderingContext2D);
    let serialized = '';
    stubImageDecode(async (image) => {
      serialized = decodeURIComponent(image.src.split(',')[1]);
    });

    await rasterizeCaptureSvgClones(originalRoot, clone);

    expect(serialized).toContain('rgb(243, 237, 224)');
    expect(serialized).not.toContain('-webkit-text-fill-color');
    expect(serialized).toContain('*{scrollbar-width:none!important}');
  });

  it('reuses an unchanged slide raster while per-frame overlays advance', async () => {
    const originalRoot = document.createElement('div');
    originalRoot.innerHTML =
      '<svg class="block-svg" viewBox="0 0 640 360" data-block-id="intro">' +
      '<text x="20" y="40">Static slide</text></svg>';
    const firstClone = originalRoot.cloneNode(true) as HTMLElement;
    const secondClone = originalRoot.cloneNode(true) as HTMLElement;
    const drawImage = vi.fn();
    vi.spyOn(HTMLCanvasElement.prototype, 'getContext').mockReturnValue({
      clearRect: vi.fn(),
      drawImage,
    } as unknown as CanvasRenderingContext2D);
    const decode = stubImageDecode(async () => undefined);
    const bitmap = { close: vi.fn() } as unknown as ImageBitmap;
    const createBitmap = vi.fn(async (_source: HTMLImageElement) => bitmap);
    vi.stubGlobal('createImageBitmap', createBitmap);
    const rasterCache = createCaptureSvgRasterCache();

    const firstTransient = await rasterizeCaptureSvgClones(
      originalRoot,
      firstClone,
      [],
      new Map(),
      rasterCache,
    );
    releaseCaptureCloneCanvases(firstTransient);
    const secondTransient = await rasterizeCaptureSvgClones(
      originalRoot,
      secondClone,
      [],
      new Map(),
      rasterCache,
    );

    expect(decode).toHaveBeenCalledOnce();
    expect(createBitmap).toHaveBeenCalledOnce();
    expect(bitmap.close).toHaveBeenCalledOnce();
    expect(drawImage).toHaveBeenCalledTimes(3);
    expect(rasterCache.size).toBe(1);
    const cachedCanvas = [...rasterCache.values()][0].canvas;
    expect(cachedCanvas.width).toBe(640);
    expect(cachedCanvas.height).toBe(360);

    releaseCaptureCloneCanvases(secondTransient);
    releaseCaptureSvgRasterCache(rasterCache);

    expect(rasterCache.size).toBe(0);
    expect(cachedCanvas.width).toBe(0);
    expect(cachedCanvas.height).toBe(0);
  });

  it('embeds blob-backed image layers before decoding the standalone SVG', async () => {
    const originalRoot = document.createElement('div');
    originalRoot.innerHTML =
      '<svg class="block-svg" viewBox="0 0 640 360">' +
      '<image href="blob:pasted-screen-clip" width="320" height="180"></image>' +
      '<foreignObject x="320" width="320" height="180">' +
      '<img xmlns="http://www.w3.org/1999/xhtml" src="blob:pasted-screen-clip">' +
      '</foreignObject>' +
      '</svg>';
    const clonedRoot = originalRoot.cloneNode(true) as HTMLElement;
    const png = new window.Blob([new Uint8Array([1, 2, 3])], { type: 'image/png' });
    vi.spyOn(globalThis, 'fetch').mockResolvedValue({
      ok: true,
      blob: async () => png,
    } as Response);
    vi.spyOn(HTMLCanvasElement.prototype, 'getContext').mockReturnValue({
      clearRect: vi.fn(),
      drawImage: vi.fn(),
    } as unknown as CanvasRenderingContext2D);
    let serializedSvg = '';
    stubImageDecode(async (image) => {
      const separator = image.src.indexOf(',');
      serializedSvg = decodeURIComponent(image.src.slice(separator + 1));
    });
    const createBitmap = vi.fn();
    vi.stubGlobal('createImageBitmap', createBitmap);

    await rasterizeCaptureSvgClones(originalRoot, clonedRoot);

    expect(createBitmap).not.toHaveBeenCalled();
    expect(fetch).toHaveBeenCalledOnce();
    expect(fetch).toHaveBeenCalledWith('blob:pasted-screen-clip');
    expect(serializedSvg).toContain('data:image/png;base64,AQID');
    expect(serializedSvg).not.toContain('blob:pasted-screen-clip');
    expect(clonedRoot.querySelector('canvas[data-svg-capture-clone="true"]')).not.toBeNull();
  });

  it('draws the decoded image when the browser cannot create an ImageBitmap from it', async () => {
    const originalRoot = document.createElement('div');
    originalRoot.innerHTML = '<svg class="block-svg" viewBox="0 0 640 360"></svg>';
    const clonedRoot = originalRoot.cloneNode(true) as HTMLElement;
    const drawImage = vi.fn();
    vi.spyOn(HTMLCanvasElement.prototype, 'getContext').mockReturnValue({
      clearRect: vi.fn(),
      drawImage,
    } as unknown as CanvasRenderingContext2D);
    stubImageDecode(async () => undefined);
    vi.stubGlobal(
      'createImageBitmap',
      vi.fn(async () => {
        throw new Error('SVG bitmap decode unavailable');
      }),
    );

    const transientCanvases = await rasterizeCaptureSvgClones(originalRoot, clonedRoot);

    expect(clonedRoot.querySelector('svg.block-svg')).toBeNull();
    expect(transientCanvases).toHaveLength(1);
    expect(drawImage).toHaveBeenCalledWith(expect.any(HTMLImageElement), 0, 0, 640, 360);
  });

  it('rejects instead of returning to html2canvas when an SVG image cannot be embedded', async () => {
    const originalRoot = document.createElement('div');
    originalRoot.innerHTML =
      '<svg class="block-svg" viewBox="0 0 640 360">' +
      '<image href="blob:missing-screen-clip"></image></svg>';
    const clonedRoot = originalRoot.cloneNode(true) as HTMLElement;
    vi.spyOn(globalThis, 'fetch').mockResolvedValue({
      ok: false,
    } as Response);
    const createBitmap = vi.fn();
    vi.stubGlobal('createImageBitmap', createBitmap);

    await expect(rasterizeCaptureSvgClones(originalRoot, clonedRoot)).rejects.toThrow(
      'Could not rasterize a full-slide SVG for frame capture: ' +
        'Image could not be loaded for SVG capture: blob:missing-screen-clip',
    );

    expect(createBitmap).not.toHaveBeenCalled();
    expect(clonedRoot.querySelector('svg.block-svg')).not.toBeNull();
  });

  it('rejects instead of returning to html2canvas when the standalone SVG cannot decode', async () => {
    const originalRoot = document.createElement('div');
    originalRoot.innerHTML = '<svg class="block-svg" viewBox="0 0 640 360"></svg>';
    const clonedRoot = originalRoot.cloneNode(true) as HTMLElement;
    stubImageDecode(async () => {
      throw new Error('SVG image decode unavailable');
    });
    const createBitmap = vi.fn();
    vi.stubGlobal('createImageBitmap', createBitmap);

    await expect(rasterizeCaptureSvgClones(originalRoot, clonedRoot)).rejects.toThrow(
      'Could not rasterize a full-slide SVG for frame capture: SVG image decode unavailable',
    );

    expect(createBitmap).not.toHaveBeenCalled();
    expect(clonedRoot.querySelector('svg.block-svg')).not.toBeNull();
  });
});

describe('scheduled video capture clones', () => {
  it('calculates a centered cover crop without stretching', () => {
    expect(coverSourceRect(1920, 1080, 200, 200)).toEqual({
      sx: 420,
      sy: 0,
      sw: 1080,
      sh: 1080,
    });
    expect(coverSourceRect(1080, 1920, 320, 180)).toEqual({
      sx: 0,
      sy: 656.25,
      sw: 1080,
      sh: 607.5,
    });
  });

  it('uses the bounded compositor only when every active visual scheduled video is PIP', () => {
    const root = document.createElement('div');
    root.innerHTML =
      '<div class="doc-player__media-clips" data-presentation="picture-in-picture">' +
      '<video data-clip-id="camera" data-active="true"></video></div>' +
      '<div class="doc-player__media-clips" data-presentation="background">' +
      '<video data-clip-id="audio-only" data-active="true"></video></div>';
    const [camera, audioOnly] = Array.from(root.querySelectorAll('video'));
    Object.defineProperties(camera, {
      videoWidth: { configurable: true, value: 640 },
      videoHeight: { configurable: true, value: 480 },
    });
    Object.defineProperties(audioOnly, {
      videoWidth: { configurable: true, value: 0 },
      videoHeight: { configurable: true, value: 0 },
    });

    expect(canCompositeScheduledPipVideos(root)).toBe(true);
    Object.defineProperties(audioOnly, {
      videoWidth: { configurable: true, value: 1920 },
      videoHeight: { configurable: true, value: 1080 },
    });
    expect(canCompositeScheduledPipVideos(root)).toBe(false);
  });

  it('draws a cropped scheduled PIP frame over the cached base raster', () => {
    const root = document.createElement('div');
    root.innerHTML =
      '<div class="doc-player__media-clips" data-presentation="picture-in-picture">' +
      '<video data-clip-id="camera" data-active="true"></video></div>';
    const video = root.querySelector<HTMLVideoElement>('video')!;
    Object.defineProperties(video, {
      videoWidth: { configurable: true, value: 640 },
      videoHeight: { configurable: true, value: 480 },
      getBoundingClientRect: {
        configurable: true,
        value: () => ({
          x: 480,
          y: 260,
          left: 480,
          top: 260,
          right: 630,
          bottom: 350,
          width: 150,
          height: 90,
          toJSON: () => ({}),
        }),
      },
    });
    Object.defineProperty(root, 'getBoundingClientRect', {
      configurable: true,
      value: () => ({
        x: 0,
        y: 0,
        left: 0,
        top: 0,
        right: 640,
        bottom: 360,
        width: 640,
        height: 360,
        toJSON: () => ({}),
      }),
    });
    const destination = document.createElement('canvas');
    destination.width = 640;
    destination.height = 360;
    const drawImage = vi.fn();
    vi.spyOn(window, 'getComputedStyle').mockReturnValue({
      display: 'block',
      visibility: 'visible',
      opacity: '1',
      objectFit: 'cover',
      borderLeftWidth: '0px',
      borderRightWidth: '0px',
      borderTopWidth: '0px',
      borderBottomWidth: '0px',
      borderTopLeftRadius: '0px',
      borderTopStyle: 'none',
      borderTopColor: 'rgba(0, 0, 0, 0)',
      boxShadow: 'none',
    } as CSSStyleDeclaration);
    vi.spyOn(destination, 'getContext').mockReturnValue({
      save: vi.fn(),
      restore: vi.fn(),
      beginPath: vi.fn(),
      rect: vi.fn(),
      fill: vi.fn(),
      clip: vi.fn(),
      drawImage,
      shadowColor: '',
      shadowOffsetX: 0,
      shadowOffsetY: 0,
      shadowBlur: 0,
      globalAlpha: 1,
      fillStyle: '',
    } as unknown as CanvasRenderingContext2D);

    expect(compositeScheduledPipVideos(root, destination)).toBe(1);
    expect(drawImage).toHaveBeenCalledWith(video, 0, 48, 640, 384, 480, 260, 150, 90);
  });

  it('plans background clips as underlays and PIP clips as overlays', () => {
    const root = document.createElement('div');
    root.innerHTML =
      '<div class="doc-player__media-clips" data-presentation="background">' +
      '<video data-clip-id="camera" data-active="true"></video></div>' +
      '<div class="doc-player__media-clips" data-presentation="picture-in-picture">' +
      '<video data-clip-id="screen" data-active="true"></video></div>';
    const [camera, screen] = Array.from(root.querySelectorAll('video'));
    for (const video of [camera, screen]) {
      Object.defineProperties(video, {
        videoWidth: { configurable: true, value: 640 },
        videoHeight: { configurable: true, value: 480 },
      });
    }

    const plan = planScheduledVideoComposite(root);
    expect(plan).not.toBeNull();
    expect(plan!.underlays).toEqual([camera]);
    expect(plan!.overlays).toEqual([screen]);
  });

  it('composites full-frame overlay clips only when the caller reports no captions', () => {
    const root = document.createElement('div');
    root.innerHTML =
      '<div class="doc-player__media-clips" data-presentation="full-frame">' +
      '<video data-clip-id="camera" data-active="true"></video></div>';
    const video = root.querySelector('video')!;
    Object.defineProperties(video, {
      videoWidth: { configurable: true, value: 640 },
      videoHeight: { configurable: true, value: 480 },
    });

    // With captions the base raster carries text above z 10 — full-frame
    // clips must keep the inline html2canvas path.
    expect(planScheduledVideoComposite(root)).toBeNull();
    expect(planScheduledVideoComposite(root, { includeFullFrameOverlays: false })).toBeNull();

    const plan = planScheduledVideoComposite(root, { includeFullFrameOverlays: true });
    expect(plan).not.toBeNull();
    expect(plan!.underlays).toEqual([]);
    expect(plan!.overlays).toEqual([video]);
  });

  it('suppresses video drawing while the managed cover block is mounted', () => {
    const root = document.createElement('div');
    root.innerHTML =
      '<div class="doc-player__media-clips" data-presentation="full-frame">' +
      '<video data-clip-id="screen" data-active="true"></video></div>' +
      '<div class="doc-player__media-clips" data-presentation="picture-in-picture">' +
      '<video data-clip-id="camera" data-active="true"></video></div>' +
      '<div class="doc-player__viewport">' +
      '<div class="doc-player__block doc-player__block--cover">Cover</div></div>';
    for (const video of Array.from(root.querySelectorAll('video'))) {
      Object.defineProperties(video, {
        videoWidth: { configurable: true, value: 640 },
        videoHeight: { configurable: true, value: 480 },
      });
    }

    // Cover mounted: composite machinery stays on (media excluded from the
    // base, which therefore shows the cover) but no clip is drawn over it.
    const coverPlan = resolveScheduledVideoCompositePlan(root, {
      includeFullFrameOverlays: true,
    });
    expect(coverPlan).toEqual({ underlays: [], overlays: [] });

    // Cover unmounted: the normal plan returns.
    root.querySelector('.doc-player__block--cover')!.remove();
    const plan = resolveScheduledVideoCompositePlan(root, { includeFullFrameOverlays: true });
    expect(plan!.overlays).toHaveLength(2);
  });

  it('prunes the caption layer clone to caption branches only', () => {
    const root = document.createElement('div');
    root.innerHTML =
      '<div class="doc-player">' +
      '<svg class="block-svg"></svg>' +
      '<div class="doc-player__media-clips" data-presentation="full-frame">' +
      '<video data-clip-id="screen" data-active="true"></video></div>' +
      '<div class="caption-overlay"><div><span>Hello there</span></div></div>' +
      '</div>';
    const overlays = getCaptureCaptionOverlays(root);
    expect(overlays).toHaveLength(1);

    const ignore = (selector: string) =>
      shouldIgnoreCaptureCaptionSibling(root.querySelector(selector)!, root, overlays);

    // Pruned: everything already covered by the base raster or composited.
    expect(ignore('svg.block-svg')).toBe(true);
    expect(ignore('.doc-player__media-clips')).toBe(true);
    expect(ignore('video')).toBe(true);
    // Kept: the overlay, its contents, and its ancestor chain.
    expect(ignore('.caption-overlay')).toBe(false);
    expect(ignore('span')).toBe(false);
    expect(ignore('.doc-player')).toBe(false);
    expect(shouldIgnoreCaptureCaptionSibling(root, root, overlays)).toBe(false);
  });

  it('strips caption ancestor backdrops so the layer stays transparent', () => {
    const clonedRoot = document.createElement('div');
    clonedRoot.style.backgroundColor = 'rgb(20, 20, 20)';
    clonedRoot.innerHTML =
      '<div class="doc-player" style="background-color: rgb(10, 10, 10); background-image: url(x.png)">' +
      '<div class="caption-overlay"><div style="background: rgba(0,0,0,0.65)">' +
      '<span>Hello</span></div></div></div>';

    clearCaptionOverlayBackdrops(clonedRoot);

    const player = clonedRoot.querySelector<HTMLElement>('.doc-player')!;
    expect(player.style.backgroundColor).toBe('transparent');
    expect(player.style.backgroundImage).toBe('none');
    expect(clonedRoot.style.backgroundColor).toBe('transparent');
    // The caption badge's own backdrop is caption pixels — untouched.
    const badge = clonedRoot.querySelector<HTMLElement>('.caption-overlay div')!;
    expect(badge.style.background).toContain('rgba(0, 0, 0, 0.65)');
  });

  it('keys the caption layer on markup, fonts, and output size', () => {
    const root = document.createElement('div');
    root.innerHTML = '<div class="caption-overlay"><div><span>First cue</span></div></div>';
    const overlays = getCaptureCaptionOverlays(root);

    const initial = getCaptionLayerStateKey(overlays, document, 1920, 1080);
    expect(getCaptionLayerStateKey(overlays, document, 1920, 1080)).toBe(initial);
    expect(getCaptionLayerStateKey(overlays, document, 1280, 720)).not.toBe(initial);

    root.querySelector('span')!.textContent = 'Second cue';
    expect(getCaptionLayerStateKey(getCaptureCaptionOverlays(root), document, 1920, 1080)).not.toBe(
      initial,
    );
  });

  it('keeps full-frame and PIP overlays in document order for same-z stacking', () => {
    const root = document.createElement('div');
    root.innerHTML =
      '<div class="doc-player__media-clips" data-presentation="full-frame">' +
      '<video data-clip-id="screen" data-active="true"></video></div>' +
      '<div class="doc-player__media-clips" data-presentation="picture-in-picture">' +
      '<video data-clip-id="camera" data-active="true"></video></div>';
    const [screen, camera] = Array.from(root.querySelectorAll('video'));
    for (const video of [screen, camera]) {
      Object.defineProperties(video, {
        videoWidth: { configurable: true, value: 640 },
        videoHeight: { configurable: true, value: 480 },
      });
    }

    const plan = planScheduledVideoComposite(root, { includeFullFrameOverlays: true });
    expect(plan).not.toBeNull();
    expect(plan!.underlays).toEqual([]);
    // The screenshare paints first, the camera PIP above it — document order.
    expect(plan!.overlays).toEqual([screen, camera]);
  });

  it('plans nothing when no scheduled clip is visually active', () => {
    const root = document.createElement('div');
    root.innerHTML =
      '<div class="doc-player__media-clips" data-presentation="background">' +
      '<video data-clip-id="camera" data-active="false"></video></div>';
    const video = root.querySelector('video')!;
    Object.defineProperties(video, {
      videoWidth: { configurable: true, value: 640 },
      videoHeight: { configurable: true, value: 480 },
    });

    expect(planScheduledVideoComposite(root)).toBeNull();
  });

  it('draws a full-bleed background clip with cover cropping beneath the base', () => {
    const root = document.createElement('div');
    root.innerHTML =
      '<div class="doc-player__media-clips" data-presentation="background">' +
      '<video data-clip-id="camera" data-active="true"></video></div>';
    const video = root.querySelector<HTMLVideoElement>('video')!;
    const fullBleed = {
      x: 0,
      y: 0,
      left: 0,
      top: 0,
      right: 640,
      bottom: 360,
      width: 640,
      height: 360,
      toJSON: () => ({}),
    };
    Object.defineProperties(video, {
      videoWidth: { configurable: true, value: 640 },
      videoHeight: { configurable: true, value: 480 },
      getBoundingClientRect: { configurable: true, value: () => fullBleed },
    });
    Object.defineProperty(root, 'getBoundingClientRect', {
      configurable: true,
      value: () => fullBleed,
    });
    const destination = document.createElement('canvas');
    destination.width = 640;
    destination.height = 360;
    const drawImage = vi.fn();
    vi.spyOn(window, 'getComputedStyle').mockReturnValue({
      display: 'block',
      visibility: 'visible',
      opacity: '1',
      objectFit: 'cover',
      borderLeftWidth: '0px',
      borderRightWidth: '0px',
      borderTopWidth: '0px',
      borderBottomWidth: '0px',
      borderTopLeftRadius: '0px',
      borderTopStyle: 'none',
      borderTopColor: 'rgba(0, 0, 0, 0)',
      boxShadow: 'none',
    } as CSSStyleDeclaration);
    vi.spyOn(destination, 'getContext').mockReturnValue({
      save: vi.fn(),
      restore: vi.fn(),
      beginPath: vi.fn(),
      rect: vi.fn(),
      fill: vi.fn(),
      clip: vi.fn(),
      drawImage,
      shadowColor: '',
      shadowOffsetX: 0,
      shadowOffsetY: 0,
      shadowBlur: 0,
      globalAlpha: 1,
      fillStyle: '',
    } as unknown as CanvasRenderingContext2D);

    expect(drawScheduledVideosOnto(destination, root, [video])).toBe(1);
    // 640×480 source cover-cropped into 640×360: crop 60px top and bottom.
    expect(drawImage).toHaveBeenCalledWith(video, 0, 60, 640, 360, 0, 0, 640, 360);
  });

  it('strips backdrops only from ancestors of background media groups in the clone', () => {
    const clonedRoot = document.createElement('div');
    clonedRoot.style.backgroundColor = 'rgb(20, 20, 20)';
    clonedRoot.innerHTML =
      '<div class="doc-player" style="background-color: rgb(10, 10, 40)">' +
      '<div class="doc-player__media-clips" data-presentation="background"></div>' +
      '<div class="doc-player__block" style="background-color: rgb(200, 0, 0)"></div>' +
      '</div>';

    clearScheduledUnderlayBackdrops(clonedRoot);

    const player = clonedRoot.querySelector<HTMLElement>('.doc-player')!;
    const block = clonedRoot.querySelector<HTMLElement>('.doc-player__block')!;
    expect(player.style.backgroundColor).toBe('transparent');
    expect(clonedRoot.style.backgroundColor).toBe('transparent');
    // A block is not an ancestor of the media group — its slide background
    // must keep painting over the composited underlay.
    expect(block.style.backgroundColor).toBe('rgb(200, 0, 0)');
  });

  it('restores PIP presentation on html2canvas video replacements', () => {
    const originalRoot = document.createElement('div');
    originalRoot.innerHTML =
      '<div class="doc-player__media-clips"><video data-clip-id="presenter"></video></div>';
    const clonedRoot = document.createElement('div');
    clonedRoot.innerHTML = '<div class="doc-player__media-clips"><canvas></canvas></div>';
    const video = originalRoot.querySelector<HTMLVideoElement>('video')!;
    video.className = 'doc-player__media-video doc-player__media-video--active';
    video.dataset.active = 'true';
    video.style.cssText =
      'position:absolute;width:15%;aspect-ratio:1;right:3%;bottom:6%;' +
      'object-fit:cover;border:3px solid rgb(255, 0, 170);border-radius:18%;';
    Object.defineProperties(video, {
      videoWidth: { configurable: true, value: 1920 },
      videoHeight: { configurable: true, value: 1080 },
      clientWidth: { configurable: true, value: 200 },
      clientHeight: { configurable: true, value: 200 },
    });
    const drawImage = vi.fn();
    vi.spyOn(HTMLCanvasElement.prototype, 'getContext').mockReturnValue({
      drawImage,
    } as unknown as CanvasRenderingContext2D);

    const preparedCanvases = prepareScheduledVideoClones(originalRoot, clonedRoot);

    const canvas = clonedRoot.querySelector<HTMLCanvasElement>('canvas')!;
    expect(canvas.className).toBe('doc-player__media-video doc-player__media-video--active');
    expect(canvas.dataset.clipId).toBe('presenter');
    expect(canvas.dataset.active).toBe('true');
    expect(canvas.dataset.videoCaptureClone).toBe('true');
    expect(canvas.style.right).toBe('3%');
    expect(canvas.style.bottom).toBe('6%');
    expect(canvas.style.borderRadius).toBe('18%');
    expect(canvas.width).toBe(200);
    expect(canvas.height).toBe(200);
    expect(drawImage).toHaveBeenNthCalledWith(1, video, 420, 0, 1080, 1080, 0, 0, 200, 200);
    expect(drawImage).toHaveBeenCalledOnce();
    expect(preparedCanvases).toEqual([canvas]);
  });

  it('serializes an embedded block frame alongside a scheduled PIP video', () => {
    const originalRoot = document.createElement('div');
    originalRoot.innerHTML =
      '<div class="doc-player__block"><svg><g class="block-layer block-layer--video">' +
      '<foreignObject x="12" y="34" width="640" height="180">' +
      '<video data-clip-start="0" data-clip-end="12"></video></foreignObject>' +
      '</g></svg></div>' +
      '<div class="doc-player__media-clips">' +
      '<video data-clip-id="camera" data-active="true"></video>' +
      '</div>';
    const clonedRoot = document.createElement('div');
    clonedRoot.innerHTML =
      '<div class="doc-player__block"><svg><g class="block-layer block-layer--video">' +
      '<foreignObject x="12" y="34" width="640" height="180"><canvas></canvas></foreignObject>' +
      '</g></svg></div>' +
      '<div class="doc-player__media-clips"><canvas></canvas></div>';
    const embeddedVideo = originalRoot.querySelector<HTMLVideoElement>(
      '.block-layer--video video',
    )!;
    const pipVideo = originalRoot.querySelector<HTMLVideoElement>(
      '.doc-player__media-clips video',
    )!;
    embeddedVideo.style.objectFit = 'contain';
    pipVideo.style.objectFit = 'cover';
    Object.defineProperties(embeddedVideo, {
      videoWidth: { configurable: true, value: 320 },
      videoHeight: { configurable: true, value: 180 },
      clientWidth: { configurable: true, value: 640 },
      clientHeight: { configurable: true, value: 180 },
    });
    Object.defineProperties(pipVideo, {
      videoWidth: { configurable: true, value: 640 },
      videoHeight: { configurable: true, value: 480 },
      clientWidth: { configurable: true, value: 160 },
      clientHeight: { configurable: true, value: 160 },
    });
    const drawImage = vi.fn();
    vi.spyOn(HTMLCanvasElement.prototype, 'getContext').mockReturnValue({
      drawImage,
    } as unknown as CanvasRenderingContext2D);
    prepareScheduledVideoClones(originalRoot, clonedRoot);

    const embeddedCanvasInSvg = clonedRoot.querySelector<HTMLCanvasElement>(
      '.block-layer--video canvas',
    );
    const embeddedForeignObject = clonedRoot.querySelector('.block-layer--video foreignObject');
    const embeddedFrame = clonedRoot.querySelector<HTMLCanvasElement>(
      '.doc-player__block > canvas[data-video-capture-clone]',
    )!;
    const pipCanvas = clonedRoot.querySelector<HTMLCanvasElement>(
      '.doc-player__media-clips canvas',
    )!;
    expect(embeddedCanvasInSvg).toBeNull();
    expect(embeddedForeignObject).toBeNull();
    expect(embeddedFrame.dataset.videoCaptureClone).toBe('true');
    expect(embeddedFrame.dataset.clipStart).toBe('0');
    expect(embeddedFrame.width).toBe(640);
    expect(embeddedFrame.height).toBe(180);
    expect(embeddedFrame.style.left).toBe('12px');
    expect(embeddedFrame.style.top).toBe('34px');
    expect(embeddedFrame.style.width).toBe('640px');
    expect(embeddedFrame.style.height).toBe('180px');
    expect(embeddedFrame.style.zIndex).toBe('3');
    expect(pipCanvas.dataset.videoCaptureClone).toBe('true');
    expect(pipCanvas.dataset.clipId).toBe('camera');
    expect(pipCanvas.width).toBe(160);
    expect(pipCanvas.height).toBe(160);
    expect(drawImage).toHaveBeenCalledWith(embeddedVideo, 0, 0, 320, 180, 160, 0, 320, 180);
    expect(drawImage).toHaveBeenCalledWith(pipVideo, 80, 0, 480, 480, 0, 0, 160, 160);
  });
});

describe('useFrameCapture', () => {
  it('returns a stable handle and rejects capture before initialization', async () => {
    const { result, rerender } = renderHook(() => useFrameCapture());
    const firstHandle = result.current;

    rerender();

    expect(result.current).toBe(firstHandle);
    await expect(result.current.captureFrame(0)).rejects.toThrow(/not initialized/i);
    await expect(result.current.setCoverVisible(true)).rejects.toThrow(/not initialized/i);
    expect(() => result.current.destroy()).not.toThrow();
  });

  it('threads every dashboard render option into the hidden player', async () => {
    // The export dialogs mock this hook, so nothing else covers the
    // renderOptions.dashboard -> DocPlayer prop mapping. A key dropped here is
    // invisible: the capture still succeeds, it just renders the wrong thing.
    const api = {
      getDuration: vi.fn(() => 0),
      getRenderedTime: vi.fn(() => 0),
      seekTo: vi.fn(async () => {}),
      showCover: vi.fn(async () => {}),
      hideCover: vi.fn(async () => {}),
    };
    const renderedProps: Array<Record<string, unknown>> = [];
    frameCaptureMocks.render.mockImplementation((node: unknown) => {
      const element = node as { props: Record<string, unknown> };
      renderedProps.push(element.props);
      (element.props.onRenderAPIReady as (value: typeof api) => void)(api);
    });
    const doc = {
      articleId: 'dashboard-render-options-test',
      duration: 0,
      blocks: [],
      audio: { segments: [] },
    } as Doc;
    const { result } = renderHook(() => useFrameCapture());

    await result.current.init(doc, {
      width: 1920,
      height: 1080,
      displayMode: 'dashboard',
      dashboard: {
        layout: 'grid-2x2',
        title: false,
        style: 'accent',
        documentTitle: 'Fleet Report',
      },
    });

    expect(renderedProps[0]).toMatchObject({
      displayMode: 'dashboard',
      dashboardLayout: 'grid-2x2',
      dashboardShowTitle: false,
      dashboardStyle: 'accent',
      dashboardDocumentTitle: 'Fleet Report',
    });

    result.current.destroy();
  });

  it('defers to the document style when the dashboard style is unset or unknown', async () => {
    const api = {
      getDuration: vi.fn(() => 0),
      getRenderedTime: vi.fn(() => 0),
      seekTo: vi.fn(async () => {}),
      showCover: vi.fn(async () => {}),
      hideCover: vi.fn(async () => {}),
    };
    const renderedProps: Array<Record<string, unknown>> = [];
    frameCaptureMocks.render.mockImplementation((node: unknown) => {
      const element = node as { props: Record<string, unknown> };
      renderedProps.push(element.props);
      (element.props.onRenderAPIReady as (value: typeof api) => void)(api);
    });
    const doc = {
      articleId: 'dashboard-style-fallback-test',
      duration: 0,
      blocks: [],
      audio: { segments: [] },
    } as Doc;
    const { result } = renderHook(() => useFrameCapture());

    await result.current.init(doc, {
      width: 1920,
      height: 1080,
      displayMode: 'dashboard',
      dashboard: { layout: 'auto', style: 'not-a-style' },
    });

    expect(renderedProps[0].dashboardStyle).toBeUndefined();

    result.current.destroy();
  });

  it('primes a recorder WebM mounted after initialization before its first seek', async () => {
    let renderedTime = 0;
    let video: HTMLVideoElement | null = null;
    const api = {
      getDuration: vi.fn(() => 4.5),
      getRenderedTime: vi.fn(() => renderedTime),
      seekTo: vi.fn(async (time: number) => {
        expect(video?.dataset.captureSequential).toBe('true');
        expect(Number.isFinite(video?.duration)).toBe(true);
        renderedTime = time;
      }),
      showCover: vi.fn(async () => {}),
      hideCover: vi.fn(async () => {}),
    };
    frameCaptureMocks.render.mockImplementation((node: unknown) => {
      const element = node as { props: Record<string, unknown> };
      const ready = element.props.onRenderAPIReady as (value: typeof api) => void;
      ready(api);
    });
    frameCaptureMocks.html2canvas.mockImplementation(
      async (_root: HTMLElement, options: { canvas: HTMLCanvasElement }) => options.canvas,
    );
    const captureContext = {
      setTransform: vi.fn(),
      clearRect: vi.fn(),
    } as unknown as CanvasRenderingContext2D;
    vi.spyOn(HTMLCanvasElement.prototype, 'getContext').mockReturnValue(captureContext);
    const doc = {
      articleId: 'late-recorder-test',
      duration: 4.5,
      blocks: [],
      audio: { segments: [] },
    } as Doc;
    const { result } = renderHook(() => useFrameCapture());

    expect(await result.current.init(doc, { width: 640, height: 360 })).toBe(4.5);
    const root = document.querySelector<HTMLElement>('#squisq-capture-root')!;
    video = document.createElement('video');
    root.appendChild(video);

    let duration = Number.POSITIVE_INFINITY;
    let currentTime = 0;
    let seeking = false;
    const assignments: number[] = [];
    Object.defineProperties(video, {
      currentSrc: { configurable: true, get: () => 'blob:late-recorder-webm' },
      duration: { configurable: true, get: () => duration },
      currentTime: {
        configurable: true,
        get: () => currentTime,
        set: (value: number) => {
          assignments.push(value);
          seeking = true;
          queueMicrotask(() => {
            if (value > 1e100) {
              duration = 304.534;
              currentTime = duration;
              video?.dispatchEvent(new Event('durationchange'));
            } else {
              currentTime = value;
            }
            seeking = false;
            video?.dispatchEvent(new Event('seeked'));
          });
        },
      },
      readyState: { configurable: true, get: () => HTMLMediaElement.HAVE_ENOUGH_DATA },
      seeking: { configurable: true, get: () => seeking },
      pause: { configurable: true, value: vi.fn() },
      videoWidth: { configurable: true, value: 640 },
      videoHeight: { configurable: true, value: 480 },
    });

    await expect(result.current.captureCanvasFrame(0.03)).resolves.toBeInstanceOf(
      HTMLCanvasElement,
    );

    expect(assignments).toEqual([1e101, 0]);
    expect(api.seekTo).toHaveBeenCalledOnce();
    expect(api.seekTo).toHaveBeenCalledWith(0.03);
    expect(video.dataset.captureSequential).toBe('true');

    result.current.destroy();
  });

  it('recovers a refused seek by indexing a clip that resolved mid-seek', async () => {
    let renderedTime = 0;
    let source = '';
    let duration = Number.NaN;
    let seekAttempts = 0;
    const api = {
      getDuration: vi.fn(() => 4.5),
      getRenderedTime: vi.fn(() => renderedTime),
      seekTo: vi.fn(async (time: number) => {
        seekAttempts += 1;
        if (seekAttempts === 1) {
          // The clip's provider URL lands while the player is seeking. Its
          // unindexed recorder WebM reports duration=Infinity, so Chromium
          // clamps the requested frame away and the barrier times out.
          source = 'blob:late-clip-webm';
          duration = Number.POSITIVE_INFINITY;
          throw new Error(
            'Video frame did not become ready at 0.030s within 2000ms ' +
              '(currentTime=0.000s, duration=Infinity).',
          );
        }
        renderedTime = time;
      }),
      showCover: vi.fn(async () => {}),
      hideCover: vi.fn(async () => {}),
    };
    frameCaptureMocks.render.mockImplementation((node: unknown) => {
      const element = node as { props: Record<string, unknown> };
      const ready = element.props.onRenderAPIReady as (value: typeof api) => void;
      ready(api);
    });
    frameCaptureMocks.html2canvas.mockImplementation(
      async (_root: HTMLElement, options: { canvas: HTMLCanvasElement }) => options.canvas,
    );
    const captureContext = {
      setTransform: vi.fn(),
      clearRect: vi.fn(),
    } as unknown as CanvasRenderingContext2D;
    vi.spyOn(HTMLCanvasElement.prototype, 'getContext').mockReturnValue(captureContext);
    const doc = {
      articleId: 'refused-seek-test',
      duration: 4.5,
      blocks: [],
      audio: { segments: [] },
    } as Doc;
    const { result } = renderHook(() => useFrameCapture());

    expect(await result.current.init(doc, { width: 640, height: 360 })).toBe(4.5);
    const root = document.querySelector<HTMLElement>('#squisq-capture-root')!;
    const video = document.createElement('video');
    root.appendChild(video);

    let currentTime = 0;
    let seeking = false;
    const assignments: number[] = [];
    Object.defineProperties(video, {
      currentSrc: { configurable: true, get: () => source },
      duration: { configurable: true, get: () => duration },
      currentTime: {
        configurable: true,
        get: () => currentTime,
        set: (value: number) => {
          assignments.push(value);
          seeking = true;
          queueMicrotask(() => {
            if (value > 1e100) {
              duration = 304.534;
              currentTime = duration;
              video.dispatchEvent(new Event('durationchange'));
            } else {
              currentTime = value;
            }
            seeking = false;
            video.dispatchEvent(new Event('seeked'));
          });
        },
      },
      readyState: {
        configurable: true,
        get: () => (source ? HTMLMediaElement.HAVE_ENOUGH_DATA : HTMLMediaElement.HAVE_NOTHING),
      },
      seeking: { configurable: true, get: () => seeking },
      pause: { configurable: true, value: vi.fn() },
      videoWidth: { configurable: true, get: () => (source ? 640 : 0) },
      videoHeight: { configurable: true, get: () => (source ? 480 : 0) },
    });

    await expect(result.current.captureCanvasFrame(0.03)).resolves.toBeInstanceOf(
      HTMLCanvasElement,
    );

    expect(assignments).toEqual([1e101, 0]);
    expect(api.seekTo).toHaveBeenCalledTimes(2);
    expect(api.seekTo).toHaveBeenNthCalledWith(2, 0.03);
    expect(video.dataset.captureSequential).toBe('true');

    result.current.destroy();
  });

  it('surfaces a seek failure that indexing cannot explain', async () => {
    const seekFailure = new Error('Player committed 0.000000s while capture requested 0.030000s.');
    const api = {
      getDuration: vi.fn(() => 4.5),
      getRenderedTime: vi.fn(() => 0),
      seekTo: vi.fn(async () => {
        throw seekFailure;
      }),
      showCover: vi.fn(async () => {}),
      hideCover: vi.fn(async () => {}),
    };
    frameCaptureMocks.render.mockImplementation((node: unknown) => {
      const element = node as { props: Record<string, unknown> };
      const ready = element.props.onRenderAPIReady as (value: typeof api) => void;
      ready(api);
    });
    const doc = {
      articleId: 'unrecoverable-seek-test',
      duration: 4.5,
      blocks: [],
      audio: { segments: [] },
    } as Doc;
    const { result } = renderHook(() => useFrameCapture());

    expect(await result.current.init(doc, { width: 640, height: 360 })).toBe(4.5);

    await expect(result.current.captureCanvasFrame(0.03)).rejects.toThrow(seekFailure.message);
    expect(api.seekTo).toHaveBeenCalledOnce();

    result.current.destroy();
  });

  it('initializes, replaces an existing player, captures a frame, and destroys resources', async () => {
    let renderedTime = 0;
    const api = {
      getDuration: vi.fn(() => 4.5),
      getRenderedTime: vi.fn(() => renderedTime),
      seekTo: vi.fn(async (time: number) => {
        renderedTime = time;
      }),
      showCover: vi.fn(async () => {}),
      hideCover: vi.fn(async () => {}),
    };
    const renderedProps: Array<Record<string, unknown>> = [];
    frameCaptureMocks.render.mockImplementation((node: unknown) => {
      const element = node as { props: Record<string, unknown> };
      renderedProps.push(element.props);
      const ready = element.props.onRenderAPIReady as (value: typeof api) => void;
      ready(api);
    });
    frameCaptureMocks.html2canvas.mockImplementation(
      async (_root: HTMLElement, options: { canvas: HTMLCanvasElement }) => options.canvas,
    );
    const captureContext = {
      setTransform: vi.fn(),
      clearRect: vi.fn(),
    } as unknown as CanvasRenderingContext2D;
    vi.spyOn(HTMLCanvasElement.prototype, 'getContext').mockReturnValue(captureContext);
    const bitmap = { close: vi.fn() } as unknown as ImageBitmap;
    const createBitmap = vi.fn(async () => bitmap);
    vi.stubGlobal('createImageBitmap', createBitmap);
    const requestFrame = vi.fn((callback: FrameRequestCallback) => {
      callback(0);
      return 1;
    });
    vi.stubGlobal('requestAnimationFrame', requestFrame);
    const doc = {
      articleId: 'frame-capture-test',
      duration: 4.5,
      blocks: [],
      audio: { segments: [] },
    } as Doc;
    const { result } = renderHook(() => useFrameCapture());
    const theme = resolveTheme('tech-dark');

    expect(
      await result.current.init(
        doc,
        {
          width: 640,
          height: 360,
          animationsEnabled: false,
          theme,
          videoPresentation: 'picture-in-picture',
          pipSize: 'large',
          pipShape: 'wide',
          pipPosition: 'bottom-right',
          showCoverSlide: true,
        },
        'social',
      ),
    ).toBe(4.5);
    expect(renderedProps[0]).toMatchObject({
      doc,
      captionsEnabled: true,
      captionStyle: 'social',
      animationsEnabled: false,
      forceViewport: { width: 640, height: 360, name: 'export' },
      theme,
      videoPresentation: 'picture-in-picture',
      pipSize: 'large',
      pipShape: 'wide',
      pipPosition: 'bottom-right',
      showCoverSlide: true,
    });

    // Reinitializing must dispose the old hidden React root before replacing it.
    expect(await result.current.init(doc, { width: 800, height: 450 })).toBe(4.5);
    expect(frameCaptureMocks.unmount).toHaveBeenCalledOnce();
    expect(document.querySelectorAll('#squisq-capture-root')).toHaveLength(1);

    await result.current.setCoverVisible(true);
    await result.current.setCoverVisible(false);
    expect(api.showCover).toHaveBeenCalledOnce();
    expect(api.hideCover).toHaveBeenCalledOnce();

    expect(await result.current.captureFrame(2.25)).toBe(bitmap);
    const canvasFrame = await result.current.captureCanvasFrame(2.35, {
      reuseIfUnchanged: true,
    });
    const reusedCanvasFrame = await result.current.captureCanvasFrame(2.45, {
      reuseIfUnchanged: true,
    });
    expect(api.seekTo).toHaveBeenNthCalledWith(1, 2.25);
    expect(api.seekTo).toHaveBeenNthCalledWith(2, 2.35);
    expect(api.seekTo).toHaveBeenNthCalledWith(3, 2.45);
    const root = document.querySelector<HTMLElement>('#squisq-capture-root');
    expect(frameCaptureMocks.html2canvas).toHaveBeenNthCalledWith(
      1,
      root,
      expect.objectContaining({
        canvas: expect.any(HTMLCanvasElement),
        width: 800,
        height: 450,
        backgroundColor: '#000000',
      }),
    );
    const captureOptions = frameCaptureMocks.html2canvas.mock.calls[0][1];
    expect(captureOptions.onclone).toEqual(expect.any(Function));
    const ignoreElements = captureOptions.ignoreElements as (element: Element) => boolean;
    const captureDescendant = document.createElement('span');
    root!.appendChild(captureDescendant);
    const unrelatedSibling = document.createElement('div');
    document.body.appendChild(unrelatedSibling);
    expect(ignoreElements(document.documentElement)).toBe(false);
    expect(ignoreElements(document.head)).toBe(false);
    expect(ignoreElements(root!)).toBe(false);
    expect(ignoreElements(captureDescendant)).toBe(false);
    expect(ignoreElements(unrelatedSibling)).toBe(true);
    // A cloned <audio preload> starts loading, and Blink then keeps the whole
    // clone document alive: one leaked document per raster. It has no pixels.
    const captureAudio = document.createElement('audio');
    captureAudio.preload = 'auto';
    const captureVideo = document.createElement('video');
    root!.append(captureAudio, captureVideo);
    expect(ignoreElements(captureAudio)).toBe(true);
    expect(ignoreElements(captureVideo)).toBe(false);
    captureAudio.remove();
    captureVideo.remove();
    captureDescendant.remove();
    unrelatedSibling.remove();
    const firstCanvas = frameCaptureMocks.html2canvas.mock.calls[0][1].canvas as HTMLCanvasElement;
    const secondCanvas = frameCaptureMocks.html2canvas.mock.calls[1][1].canvas as HTMLCanvasElement;
    expect(canvasFrame).toBe(firstCanvas);
    expect(reusedCanvasFrame).toBe(firstCanvas);
    expect(secondCanvas).toBe(firstCanvas);
    expect(frameCaptureMocks.html2canvas).toHaveBeenCalledTimes(2);
    expect(captureContext.setTransform).toHaveBeenCalledTimes(2);
    expect(captureContext.clearRect).toHaveBeenNthCalledWith(1, 0, 0, 800, 450);
    expect(captureContext.clearRect).toHaveBeenNthCalledWith(2, 0, 0, 800, 450);
    expect(createBitmap).toHaveBeenNthCalledWith(1, firstCanvas);
    expect(createBitmap).toHaveBeenCalledOnce();
    expect(requestFrame).not.toHaveBeenCalled();
    expect(firstCanvas.width).toBe(800);
    expect(firstCanvas.height).toBe(450);

    result.current.destroy();
    expect(firstCanvas.width).toBe(0);
    expect(firstCanvas.height).toBe(0);
    expect(frameCaptureMocks.unmount).toHaveBeenCalledTimes(2);
    expect(document.querySelector('#squisq-capture-root')).toBeNull();
  });

  it('hands the hidden player a decoded-frame selector', async () => {
    const api = {
      getDuration: vi.fn(() => 1),
      getRenderedTime: vi.fn(() => 0),
      seekTo: vi.fn(async () => {}),
      showCover: vi.fn(async () => {}),
      hideCover: vi.fn(async () => {}),
    };
    const renderedProps: Array<Record<string, unknown>> = [];
    frameCaptureMocks.render.mockImplementation((node: unknown) => {
      const element = node as { props: Record<string, unknown> };
      renderedProps.push(element.props);
      (element.props.onRenderAPIReady as (value: typeof api) => void)(api);
    });
    const doc = {
      articleId: 'decoded-selector-test',
      duration: 1,
      blocks: [],
      audio: { segments: [] },
    } as Doc;
    const { result } = renderHook(() => useFrameCapture());

    await result.current.init(doc, { width: 640, height: 360 });

    const selector = renderedProps[0].renderVideoFrameSelector as (
      video: HTMLVideoElement,
      time: number,
    ) => Promise<boolean>;
    expect(typeof selector).toBe('function');
    // Unbound elements are left for the player to seek.
    await expect(selector(document.createElement('video'), 0)).resolves.toBe(false);

    result.current.destroy();
  });

  describe('init timeouts', () => {
    const doc = {
      articleId: 'init-timeout-test',
      duration: 4.5,
      blocks: [],
      audio: { segments: [] },
    } as Doc;
    const api = {
      getDuration: vi.fn(() => 4.5),
      getRenderedTime: vi.fn(() => 0),
      seekTo: vi.fn(async () => {}),
      showCover: vi.fn(async () => {}),
      hideCover: vi.fn(async () => {}),
    };

    /** Mount a recorder video that never loads, then publish the render API. */
    function renderStalledVideo(source: string) {
      frameCaptureMocks.render.mockImplementation((node: unknown) => {
        const video = document.createElement('video');
        Object.defineProperties(video, {
          currentSrc: { configurable: true, get: () => source },
          readyState: { configurable: true, get: () => HTMLMediaElement.HAVE_NOTHING },
        });
        document.querySelector('#squisq-capture-root')!.appendChild(video);
        const element = node as { props: Record<string, unknown> };
        (element.props.onRenderAPIReady as (value: typeof api) => void)(api);
      });
    }

    it('reports a player that never publishes its render API', async () => {
      vi.useFakeTimers();
      frameCaptureMocks.render.mockImplementation(() => undefined);
      const { result } = renderHook(() => useFrameCapture());

      const outcome = expect(result.current.init(doc, { width: 640, height: 360 })).rejects.toThrow(
        'Render API did not initialize within 15s.',
      );
      await vi.advanceTimersByTimeAsync(15_000);
      await outcome;

      result.current.destroy();
    });

    it('names a stalled video instead of blaming the render API', async () => {
      vi.useFakeTimers();
      // The decoder cannot read the source, so it stays on the element path.
      vi.stubGlobal(
        'fetch',
        vi.fn(async () => {
          throw new TypeError('Failed to fetch');
        }),
      );
      renderStalledVideo('blob:stalled-recorder');
      const { result } = renderHook(() => useFrameCapture());

      // The render API is up; the recorder's metadata never arrives. Its own
      // 15 s wait must win over any player-initialization timer.
      const outcome = expect(result.current.init(doc, { width: 640, height: 360 })).rejects.toThrow(
        'Video did not become ready while loading capture metadata within 15s: blob:stalled-recorder',
      );
      await vi.advanceTimersByTimeAsync(15_000);
      await outcome;

      result.current.destroy();
    });

    it('names the setup stage when a stage without its own timeout stalls', async () => {
      vi.useFakeTimers();
      // A decoder source that never answers has no timeout of its own.
      vi.stubGlobal(
        'fetch',
        vi.fn(() => new Promise<Response>(() => undefined)),
      );
      renderStalledVideo('blob:unanswered-recorder');
      const { result } = renderHook(() => useFrameCapture());

      const outcome = expect(result.current.init(doc, { width: 640, height: 360 })).rejects.toThrow(
        'Frame capture setup did not finish within 60s while opening video decoders.',
      );
      await vi.advanceTimersByTimeAsync(60_000);
      await outcome;

      result.current.destroy();
    });
  });
});

describe('decoded capture videos', () => {
  const decodedTracks: DecodedFrameSampleSource = {
    async *samples(start: number) {
      for (let index = Math.max(0, Math.floor(start * 30 + 1e-6)); index < 300; index += 1) {
        yield {
          timestamp: index / 30,
          displayWidth: 1280,
          displayHeight: 720,
          draw: () => undefined,
          close: () => undefined,
        };
      }
    },
  };

  async function bindDecoded(root: HTMLElement): Promise<CaptureVideoFrameRegistry> {
    document.body.appendChild(root);
    vi.spyOn(HTMLCanvasElement.prototype, 'getContext').mockReturnValue(
      {} as unknown as CanvasRenderingContext2D,
    );
    vi.spyOn(DecodedVideoCursor, 'open').mockImplementation(
      async () =>
        new DecodedVideoCursor(
          decodedTracks,
          () => undefined,
          document.createElement('canvas'),
          1280,
          720,
        ),
    );
    vi.stubGlobal(
      'fetch',
      vi.fn(async () => new Response(new Blob(['media']))),
    );
    const registry = new CaptureVideoFrameRegistry();
    await registry.attach(root);
    return registry;
  }

  function scheduledPip(): { root: HTMLElement; video: HTMLVideoElement } {
    const root = document.createElement('div');
    root.innerHTML =
      '<div class="doc-player__media-clips" data-presentation="picture-in-picture">' +
      '<video data-clip-id="camera" data-active="true" src="blob:decoded-camera"></video></div>';
    const video = root.querySelector<HTMLVideoElement>('video')!;
    vi.spyOn(video, 'pause').mockImplementation(() => {});
    // The element's own metadata is stale or absent; only decoded pixels count.
    Object.defineProperties(video, {
      videoWidth: { configurable: true, value: 640 },
      videoHeight: { configurable: true, value: 480 },
    });
    return { root, video };
  }

  afterEach(() => {
    document.body.innerHTML = '';
  });

  it('composites the decoded frame with its own geometry instead of the element', async () => {
    const { root, video } = scheduledPip();
    const registry = await bindDecoded(root);
    await registry.selectFrame(video, 2);
    const decoded = resolveCaptureVideoImage(video);
    Object.defineProperty(video, 'getBoundingClientRect', {
      configurable: true,
      value: () => ({ left: 480, top: 260, width: 150, height: 90 }),
    });
    Object.defineProperty(root, 'getBoundingClientRect', {
      configurable: true,
      value: () => ({ left: 0, top: 0, width: 640, height: 360 }),
    });
    vi.spyOn(window, 'getComputedStyle').mockReturnValue({
      display: 'block',
      visibility: 'visible',
      opacity: '1',
      objectFit: 'cover',
      borderLeftWidth: '0px',
      borderRightWidth: '0px',
      borderTopWidth: '0px',
      borderBottomWidth: '0px',
      borderTopLeftRadius: '0px',
      borderTopStyle: 'none',
      borderTopColor: 'rgba(0, 0, 0, 0)',
      boxShadow: 'none',
    } as CSSStyleDeclaration);
    const destination = document.createElement('canvas');
    destination.width = 640;
    destination.height = 360;
    const drawImage = vi.fn();
    vi.spyOn(destination, 'getContext').mockReturnValue({
      save: vi.fn(),
      restore: vi.fn(),
      beginPath: vi.fn(),
      rect: vi.fn(),
      fill: vi.fn(),
      clip: vi.fn(),
      drawImage,
    } as unknown as CanvasRenderingContext2D);

    expect(decoded.source).not.toBe(video);
    expect(drawScheduledVideosOnto(destination, root, [video])).toBe(1);
    // 16:9 decoded source cropped to the 5:3 PIP box.
    expect(drawImage).toHaveBeenCalledWith(decoded.source, 40, 0, 1200, 720, 480, 260, 150, 90);
    registry.dispose();
  });

  it('keys repeated-frame reuse on the decoded frame, not the idle element clock', async () => {
    const { root, video } = scheduledPip();
    const registry = await bindDecoded(root);

    await registry.selectFrame(video, 1);
    const first = getFrameVisualStateKey(root, 1);
    await registry.selectFrame(video, 1 + 1 / 60);
    const sameFrame = getFrameVisualStateKey(root, 1 + 1 / 60);
    await registry.selectFrame(video, 1 + 1 / 30);
    const nextFrame = getFrameVisualStateKey(root, 1 + 1 / 30);

    expect(video.currentTime).toBe(0);
    expect(sameFrame).toBe(first);
    expect(nextFrame).not.toBe(first);
    registry.dispose();
  });

  it('never probes or steps a decoded element', async () => {
    const { root, video } = scheduledPip();
    Object.defineProperties(video, {
      duration: { configurable: true, value: Number.POSITIVE_INFINITY },
      readyState: { configurable: true, value: HTMLMediaElement.HAVE_METADATA },
    });
    const registry = await bindDecoded(root);

    await expect(primeIndeterminateCaptureVideos(root)).resolves.toBe(0);
    expect(video.dataset.captureSequential).toBeUndefined();
    expect(planScheduledVideoComposite(root)?.overlays).toEqual([video]);
    registry.dispose();
  });
});
