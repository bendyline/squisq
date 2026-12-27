/**
 * Losing a take the user just performed is the worst outcome this flow
 * has, so the discard paths get their own coverage.
 *
 * `stop()` clears `captureRef` before it aligns the take, so an unmount from
 * then on loses the take. The hook cannot save it; it must log the loss.
 */
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { act } from '@testing-library/react';
import { FakeStream } from './fakeMediaRecorder';
import { renderNarrationRecorder } from './renderNarrationRecorder';

/** Unlike the startup suite's fake, this one actually fires 'stop'. */
class StoppableRecorder {
  static last: StoppableRecorder | null = null;
  state: 'inactive' | 'recording' = 'inactive';
  ondataavailable: ((e: { data: Blob }) => void) | null = null;
  onstart: (() => void) | null = null;
  onstop: (() => void) | null = null;
  mimeType = 'audio/webm';
  private listeners: Record<string, (() => void)[]> = {};
  start() {
    StoppableRecorder.last = this;
    this.state = 'recording';
    this.onstart?.();
  }
  stop() {
    this.state = 'inactive';
    this.ondataavailable?.({ data: new Blob(['audio-bytes'], { type: 'audio/webm' }) });
    this.onstop?.();
    for (const l of this.listeners['stop'] ?? []) l();
  }
  addEventListener(type: string, cb: () => void) {
    (this.listeners[type] ??= []).push(cb);
  }
  removeEventListener() {}
  static isTypeSupported() {
    return true;
  }
}

/**
 * Gate the decode so a test can unmount while the hook is in 'processing'.
 * jsdom's Blob has no `arrayBuffer()`, which `stop()` reaches BEFORE
 * `decodeAudioData` — so that is where the gate has to live, or the decode
 * throws instantly and 'processing' never lasts long enough to observe.
 */
let releaseDecode: () => void;
let decodeGate: Promise<void>;

/** Typed so `warn.mock.calls` stays inferable rather than `any[]`. */
function spyOnWarn() {
  return vi.spyOn(console, 'warn').mockImplementation(() => {});
}

describe('useNarrationRecorder — take loss is never silent', () => {
  let warn: ReturnType<typeof spyOnWarn>;

  beforeEach(() => {
    decodeGate = new Promise<void>((resolve) => {
      releaseDecode = resolve;
    });
    vi.stubGlobal('MediaStream', FakeStream);
    vi.stubGlobal('MediaRecorder', StoppableRecorder);
    vi.stubGlobal(
      'AudioContext',
      class {
        async decodeAudioData(): Promise<AudioBuffer> {
          throw new Error('decode unsupported in this environment');
        }
        async close(): Promise<void> {}
      },
    );
    Object.defineProperty(Blob.prototype, 'arrayBuffer', {
      configurable: true,
      writable: true,
      value: async function arrayBuffer(): Promise<ArrayBuffer> {
        await decodeGate;
        return new ArrayBuffer(16);
      },
    });
    warn = spyOnWarn();
  });

  afterEach(() => {
    vi.unstubAllGlobals();
    warn.mockRestore();
    Reflect.deleteProperty(Blob.prototype, 'arrayBuffer');
  });

  /** Drive the hook to 'processing' and park it there. */
  async function toProcessing() {
    const rendered = renderNarrationRecorder();
    await act(async () => {
      await rendered.result.current.start();
    });
    expect(rendered.result.current.state).toBe('recording');

    let stopPromise!: Promise<void>;
    act(() => {
      stopPromise = rendered.result.current.stop();
    });
    await act(async () => {
      await new Promise((r) => setTimeout(r, 0));
    });
    expect(rendered.result.current.state).toBe('processing');
    return { ...rendered, stopPromise };
  }

  it('warns when the view is torn down while a take is still aligning', async () => {
    const { unmount, stopPromise, result } = await toProcessing();

    // The user switches display mode / tab while "Aligning take…" is showing.
    unmount();
    releaseDecode();
    await act(async () => {
      await stopPromise;
    });

    // The take is gone — that part is inherent to it living in hook state.
    expect(result.current.take).toBeNull();
    // But it is no longer gone SILENTLY.
    const messages = warn.mock.calls.map((c) => String(c[0]));
    expect(messages.some((m) => m.includes('Narration take discarded'))).toBe(true);
    expect(messages.some((m) => m.includes('still being aligned'))).toBe(true);
  });

  it('warns when an unsaved take in review is torn down', async () => {
    const { unmount, stopPromise, result } = await toProcessing();
    releaseDecode();
    await act(async () => {
      await stopPromise;
    });
    expect(result.current.state).toBe('review');
    expect(result.current.take).not.toBeNull();

    warn.mockClear();
    unmount();

    const messages = warn.mock.calls.map((c) => String(c[0]));
    expect(messages.some((m) => m.includes('Unsaved narration take discarded'))).toBe(true);
  });

  /**
   * The warning must be discriminating: a take the user SAVED, discarded,
   * or retook is not a loss, and warning about it would train people to
   * ignore the message that matters.
   */
  it('stays quiet when the take was saved before unmount', async () => {
    const { unmount, stopPromise, result } = await toProcessing();
    releaseDecode();
    await act(async () => {
      await stopPromise;
    });

    act(() => {
      result.current.beginSave();
    });
    act(() => {
      result.current.finishSave(true);
    });
    expect(result.current.take).toBeNull();

    warn.mockClear();
    unmount();
    expect(warn).not.toHaveBeenCalled();
  });

  it('stays quiet when the take was explicitly discarded before unmount', async () => {
    const { unmount, stopPromise, result } = await toProcessing();
    releaseDecode();
    await act(async () => {
      await stopPromise;
    });

    act(() => {
      result.current.discard();
    });
    warn.mockClear();
    unmount();
    expect(warn).not.toHaveBeenCalled();
  });

  it('keeps a take that was dropped while it aligned from coming back', async () => {
    const { unmount, stopPromise, result } = await toProcessing();
    act(() => result.current.retake());
    await act(async () => result.current.start());

    releaseDecode();
    await act(async () => {
      await stopPromise;
    });
    expect(result.current.state).toBe('recording');
    expect(result.current.take).toBeNull();
    unmount();
    expect(warn).not.toHaveBeenCalled();
  });

  it('does not start a take over one that is still aligning', async () => {
    const { stopPromise, result } = await toProcessing();
    await act(async () => result.current.start());
    releaseDecode();
    await act(async () => {
      await stopPromise;
    });
    expect(result.current.state).toBe('review');
    expect(result.current.take).not.toBeNull();
  });

  it('stays quiet on an unmount with no take at all', async () => {
    const { unmount } = renderNarrationRecorder();
    warn.mockClear();
    unmount();
    expect(warn).not.toHaveBeenCalled();
  });

  it('brings the take to review when the microphone disappears mid-take', async () => {
    const { result } = renderNarrationRecorder();
    await act(async () => result.current.start());
    releaseDecode();
    // The browser stops the recorder itself once its only track has ended.
    await act(async () => StoppableRecorder.last?.stop());

    expect(result.current.state).toBe('review');
    expect(result.current.take?.audioBlob.size).toBeGreaterThan(0);
  });

  it('a take that finishes aligning while still mounted is delivered as normal', async () => {
    const { stopPromise, result } = await toProcessing();
    releaseDecode();
    await act(async () => {
      await stopPromise;
    });

    // Decode failed (the stub throws), so alignment degrades to null — but
    // the take itself, which is the recording, must survive.
    expect(result.current.state).toBe('review');
    expect(result.current.take?.audioBlob.size).toBeGreaterThan(0);
    expect(result.current.take?.alignment).toBeNull();
  });
});
