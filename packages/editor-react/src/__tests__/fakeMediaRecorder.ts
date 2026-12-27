/**
 * Shared jsdom doubles for the recorder tests.
 *
 * `MediaRecorder` and `MediaStream` do not exist in jsdom.
 */
import { vi } from 'vitest';
import type { MediaProvider } from '@bendyline/squisq/schemas';

export class FakeTrack {
  readyState: 'live' | 'ended' = 'live';
  constructor(public kind: 'audio' | 'video') {}
  stop(): void {
    this.readyState = 'ended';
  }
}

export class FakeStream {
  constructor(private tracks: FakeTrack[] = [new FakeTrack('audio')]) {}
  get active() {
    return this.tracks.some((t) => t.readyState === 'live');
  }
  getTracks() {
    return [...this.tracks];
  }
  getAudioTracks() {
    return this.tracks.filter((t) => t.kind === 'audio');
  }
  getVideoTracks() {
    return this.tracks.filter((t) => t.kind === 'video');
  }
}

/** Minimal MediaRecorder that emits one chunk and reports `inactive` on stop. */
export class FakeMediaRecorder {
  state: 'inactive' | 'recording' = 'inactive';
  ondataavailable: ((e: { data: Blob }) => void) | null = null;
  onstop: (() => void) | null = null;
  onerror: ((e: unknown) => void) | null = null;
  private stopListeners: (() => void)[] = [];
  mimeType: string;
  constructor(
    public stream: FakeStream,
    options?: { mimeType?: string },
  ) {
    this.mimeType = options?.mimeType ?? 'audio/webm';
  }
  static isTypeSupported() {
    return true;
  }
  start() {
    this.state = 'recording';
  }
  stop() {
    this.state = 'inactive';
    this.ondataavailable?.({ data: new Blob(['take'], { type: this.mimeType }) });
    this.onstop?.();
    for (const listener of this.stopListeners) listener();
  }
  addEventListener(type: string, listener: () => void) {
    if (type === 'stop') this.stopListeners.push(listener);
  }
  removeEventListener() {}
}

/** Enough of an AudioContext for the prompter's microphone analysis. */
export class FakeAudioContext {
  state = 'running';
  sampleRate = 48000;
  destination = {};
  close = async () => undefined;
  createMediaStreamSource() {
    return { connect() {}, disconnect() {} };
  }
  createScriptProcessor() {
    return { connect() {}, disconnect() {}, onaudioprocess: null };
  }
  createGain() {
    return { gain: { value: 0 }, connect() {}, disconnect() {} };
  }
}

/** A `MediaProvider` whose `addMedia` echoes back the requested path. */
export function fakeMediaProvider(overrides: Partial<MediaProvider> = {}): MediaProvider {
  return {
    resolveUrl: vi.fn(async (path: string) => path),
    listMedia: vi.fn(async () => []),
    addMedia: vi.fn(async (name: string) => name),
    removeMedia: vi.fn(async () => undefined),
    dispose: vi.fn(),
    ...overrides,
  };
}

/** One `enumerateDevices()` entry; pass a `groupId` for a second physical device. */
export function fakeDevice(
  deviceId: string,
  kind: MediaDeviceKind,
  label = '',
  groupId = 'g',
): MediaDeviceInfo {
  return { deviceId, kind, label, groupId, toJSON: () => ({}) };
}

/** Install the jsdom globals every recorder test needs. Call from `beforeEach`. */
export function stubRecorderGlobals(): void {
  vi.stubGlobal('MediaStream', FakeStream);
  vi.stubGlobal('MediaRecorder', FakeMediaRecorder);
  Object.defineProperty(globalThis.navigator, 'mediaDevices', {
    configurable: true,
    value: {
      getUserMedia: vi.fn(async () => new FakeStream()),
      getDisplayMedia: vi.fn(async () => new FakeStream([new FakeTrack('video')])),
    },
  });
  vi.stubGlobal('URL', {
    ...URL,
    createObjectURL: vi.fn(() => 'blob:take'),
    revokeObjectURL: vi.fn(),
  });
}
