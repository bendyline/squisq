/**
 * Browser microphone capture split into independently-decodable audio takes.
 *
 * Ported from Gezel's `packages/ui/src/components/progressive-speech-to-text.ts`.
 *
 * MediaRecorder `timeslice` blobs are not reliably self-contained: after the
 * first chunk, WebM/MP4 metadata may be missing. Progressive STT needs every
 * upload to stand alone, so this recorder stops and immediately replaces the
 * MediaRecorder at each boundary while keeping the same microphone stream.
 * Transcriptions are queued in capture order, and takes the activity gate heard
 * speech in receive a bounded tail of earlier recognized text as Whisper's
 * initial prompt. They are delivered as new final fragments that the editor
 * inserts without revising or duplicating earlier dictation.
 */

import {
  type SpeechActivityMonitor,
  createMicrophoneSpeechActivityMonitor,
} from './microphoneSpeechActivity.js';

export interface ProgressiveSpeechToTextOptions {
  stream: MediaStream;
  mimeType?: string;
  /** `undefined` builds the Web Audio gate; `null` disables it (fixed-length takes). */
  activityMonitor?: SpeechActivityMonitor | null;
  transcribe: (
    blob: Blob,
    mimeType: string,
    signal: AbortSignal,
    prompt: string,
  ) => Promise<string>;
  onTranscript: (text: string) => void;
  onError: (error: Error) => void;
  /**
   * The long pause elapsed. `hadTranscript` reports whether any take has
   * transcribed to words so far; takes still queued may add more.
   */
  onLongPause?: (hadTranscript: boolean) => void;
  onAudioLevel?: (level: number) => void;
  /** Number of captured takes awaiting transcription changed. */
  onPendingChange?: (pending: number) => void;
}

/**
 * Maximum take length while speech is continuous. Voice pauses usually give
 * Whisper cleaner phrase boundaries, so this is only the fallback.
 */
export const DEFAULT_SEGMENT_MS = 2_500;
/** Silence after speech that flushes the current phrase. */
export const DEFAULT_SPEECH_PAUSE_MS = 350;
/** Minimum phrase length before a micropause may flush it. */
export const DEFAULT_MIN_SEGMENT_MS = 650;
/**
 * Silence that ends the session. Once the activity gate has heard speech,
 * this is wall-clock time since the gate last heard speech or since the end
 * of the last take that transcribed to words. A recognizer running behind
 * real time, like Whisper on a phone's CPU, therefore cannot hold the
 * microphone open. Before the gate opens, or with no gate at all, it is
 * confirmed silence: takes that transcribed to nothing.
 */
export const DEFAULT_LONG_PAUSE_MS = 10_000;
const MAX_RECOGNITION_PROMPT_CHARS = 1_000;

export class ProgressiveSpeechToText {
  private readonly stream: MediaStream;
  private readonly mimeType: string;
  private readonly transcribe: ProgressiveSpeechToTextOptions['transcribe'];
  private readonly onTranscript: ProgressiveSpeechToTextOptions['onTranscript'];
  private readonly onError: ProgressiveSpeechToTextOptions['onError'];
  private readonly onLongPause: ProgressiveSpeechToTextOptions['onLongPause'];
  private readonly onAudioLevel: ProgressiveSpeechToTextOptions['onAudioLevel'];
  private readonly onPendingChange: ProgressiveSpeechToTextOptions['onPendingChange'];
  private readonly abortController = new AbortController();
  private activityMonitor: SpeechActivityMonitor | null;
  private activityMonitorStarted = false;
  private recorder: MediaRecorder | null = null;
  private chunks: Blob[] = [];
  private segmentTimer: ReturnType<typeof setTimeout> | null = null;
  private transcriptionQueue = Promise.resolve();
  private pending = 0;
  private stopPromise: Promise<void> | null = null;
  private resolveStop: (() => void) | null = null;
  private finalSegmentRequested = false;
  private segmentStartedAt = 0;
  private segmentHasSpeech = false;
  private currentlySpeaking = false;
  private lastSpeechAt: number | null = null;
  /** Capture end of the latest take that transcribed to words. */
  private lastWordsAt = 0;
  private confirmedSilenceMs = 0;
  private recognitionPrompt = '';
  private hasTranscript = false;
  private longPauseNotified = false;
  private disposed = false;

  constructor(options: ProgressiveSpeechToTextOptions) {
    this.stream = options.stream;
    this.mimeType = options.mimeType ?? '';
    this.activityMonitor =
      options.activityMonitor === undefined
        ? createMicrophoneSpeechActivityMonitor(options.stream)
        : options.activityMonitor;
    this.transcribe = options.transcribe;
    this.onTranscript = options.onTranscript;
    this.onError = options.onError;
    this.onLongPause = options.onLongPause;
    this.onAudioLevel = options.onAudioLevel;
    this.onPendingChange = options.onPendingChange;
  }

  start(): void {
    if (this.disposed || this.recorder) return;
    try {
      this.startSegment();
    } catch (caught) {
      this.cancel();
      throw caught;
    }
    this.startActivityMonitor();
  }

  /** Stop capture, release the microphone, and wait for queued STT work. */
  stop(): Promise<void> {
    if (this.stopPromise) return this.stopPromise;
    this.finalSegmentRequested = true;
    this.stopActivityMonitor();
    this.clearSegmentTimer();
    this.stopPromise = new Promise<void>((resolve) => {
      this.resolveStop = resolve;
    });
    const recorder = this.recorder;
    if (recorder?.state === 'recording') {
      recorder.stop();
    } else if (!recorder) {
      void this.finish();
    }
    // An inactive recorder that is still current has a stop event in flight;
    // its onstop handler sees `finalSegmentRequested` and finishes.
    return this.stopPromise;
  }

  /** Tear down without delivering any more transcription callbacks. */
  cancel(): void {
    if (this.disposed) return;
    this.disposed = true;
    this.abortController.abort();
    this.stopActivityMonitor();
    this.clearSegmentTimer();
    const recorder = this.recorder;
    this.recorder = null;
    if (recorder) {
      recorder.ondataavailable = null;
      recorder.onstop = null;
      recorder.onerror = null;
      if (recorder.state !== 'inactive') {
        try {
          recorder.stop();
        } catch {
          // It was already stopping; track teardown below is authoritative.
        }
      }
    }
    this.releaseStream();
    this.resolveStop?.();
    this.resolveStop = null;
  }

  private startSegment(): void {
    if (this.disposed || this.finalSegmentRequested) return;
    const recorderOptions = this.mimeType ? { mimeType: this.mimeType } : undefined;
    const recorder = new MediaRecorder(this.stream, recorderOptions);
    this.recorder = recorder;
    this.chunks = [];
    this.segmentStartedAt = Date.now();
    this.segmentHasSpeech = this.currentlySpeaking;
    recorder.ondataavailable = (event) => {
      if (!this.disposed && event.data.size > 0) this.chunks.push(event.data);
    };
    recorder.onerror = (event) => {
      const error = (event as Event & { error?: DOMException }).error;
      this.onError(error ?? new Error('Microphone recording failed.'));
      this.finalSegmentRequested = true;
      this.clearSegmentTimer();
    };
    recorder.onstop = () => {
      if (this.disposed || this.recorder !== recorder) return;
      this.recorder = null;
      const type = recorder.mimeType || this.mimeType || 'audio/webm';
      const blob = new Blob(this.chunks, { type });
      const endedAt = Date.now();
      const capturedMs = Math.max(0, endedAt - this.segmentStartedAt);
      const heardSpeech = this.segmentHasSpeech;
      this.chunks = [];

      // Start the next self-contained take before doing any STT work so the
      // local/remote engine's latency never leaves the microphone idle.
      let failure: Error | null = null;
      if (!this.finalSegmentRequested) {
        try {
          this.startSegment();
        } catch (caught) {
          // The microphone is gone, say. Finish with what was captured.
          failure = caught instanceof Error ? caught : new Error(String(caught));
          this.recorder = null;
          this.finalSegmentRequested = true;
        }
      }
      // The energy meter suggests clean phrase boundaries; it never decides
      // that audio is disposable. Quiet speech can fall below a local RMS
      // threshold while Whisper still understands it perfectly.
      if (blob.size > 0) this.enqueueTranscription(blob, type, capturedMs, endedAt, heardSpeech);
      if (this.finalSegmentRequested) void this.finish(failure);
    };
    recorder.start();
    this.segmentTimer = setTimeout(() => {
      this.segmentTimer = null;
      if (!this.disposed && !this.finalSegmentRequested && recorder.state === 'recording') {
        recorder.stop();
      }
    }, DEFAULT_SEGMENT_MS);
  }

  private startActivityMonitor(): void {
    if (!this.activityMonitor || this.activityMonitorStarted) return;
    try {
      this.activityMonitor.start((speaking, level) => {
        this.onAudioLevel?.(level);
        this.onSpeechActivity(speaking);
      });
      this.activityMonitorStarted = true;
    } catch {
      // Web Audio can be unavailable even when MediaRecorder works. Retain the
      // maximum-duration segmentation path instead of failing dictation.
      this.activityMonitor.stop();
      this.activityMonitor = null;
    }
  }

  private stopActivityMonitor(): void {
    this.activityMonitor?.stop();
  }

  private onSpeechActivity(speaking: boolean): void {
    if (this.disposed || this.finalSegmentRequested) return;
    const now = Date.now();
    this.currentlySpeaking = speaking;
    if (speaking) {
      this.segmentHasSpeech = true;
      this.lastSpeechAt = now;
      this.longPauseNotified = false;
      return;
    }
    if (this.lastSpeechAt === null) return;

    const silenceMs = now - this.lastSpeechAt;
    if (
      this.segmentHasSpeech &&
      now - this.segmentStartedAt >= DEFAULT_MIN_SEGMENT_MS &&
      silenceMs >= DEFAULT_SPEECH_PAUSE_MS
    ) {
      this.flushCurrentSegment();
    }
    // The gate has heard this microphone carry speech, so its silence is
    // trusted on the wall clock. Waiting for the recognizer to confirm each
    // silent take instead would hold the microphone open for as long as
    // transcription runs behind. Words from quiet speech the gate missed
    // still count once they arrive, and stopping discards nothing: every
    // captured take is still transcribed.
    if (now - Math.max(this.lastSpeechAt, this.lastWordsAt) >= DEFAULT_LONG_PAUSE_MS) {
      this.notifyLongPause();
    }
  }

  private notifyLongPause(): void {
    if (this.longPauseNotified || !this.onLongPause) return;
    this.longPauseNotified = true;
    this.onLongPause(this.hasTranscript);
  }

  private flushCurrentSegment(): void {
    const recorder = this.recorder;
    if (!recorder || recorder.state !== 'recording') return;
    this.clearSegmentTimer();
    recorder.stop();
  }

  private setPending(next: number): void {
    this.pending = next;
    if (!this.disposed) this.onPendingChange?.(next);
  }

  private enqueueTranscription(
    blob: Blob,
    mimeType: string,
    capturedMs: number,
    endedAt: number,
    heardSpeech: boolean,
  ): void {
    this.setPending(this.pending + 1);
    this.transcriptionQueue = this.transcriptionQueue.then(async () => {
      if (this.disposed) return;
      try {
        // Given a prompt and no words, Whisper continues the prompt: a quiet
        // take comes back as an echo of the last phrase. A take the gate never
        // heard speech in is still transcribed, quiet speech and all, just
        // without priming. With no gate running, any take may be speech.
        const prompt = heardSpeech || !this.activityMonitorStarted ? this.recognitionPrompt : '';
        const text = normalizeSpeechTranscript(
          await this.transcribe(blob, mimeType, this.abortController.signal, prompt),
        );
        if (this.disposed) return;
        if (text) {
          this.confirmedSilenceMs = 0;
          this.lastWordsAt = Math.max(this.lastWordsAt, endedAt);
          this.hasTranscript = true;
          this.longPauseNotified = false;
          this.recognitionPrompt = extendRecognitionPrompt(this.recognitionPrompt, text);
          this.onTranscript(text);
          return;
        }
        this.confirmedSilenceMs += capturedMs;
        if (this.confirmedSilenceMs >= DEFAULT_LONG_PAUSE_MS) this.notifyLongPause();
      } catch (caught) {
        if (this.disposed || this.abortController.signal.aborted) return;
        this.onError(caught instanceof Error ? caught : new Error(String(caught)));
      } finally {
        this.setPending(Math.max(0, this.pending - 1));
      }
    });
  }

  private async finish(failure: Error | null = null): Promise<void> {
    this.clearSegmentTimer();
    this.stopActivityMonitor();
    this.releaseStream();
    await this.transcriptionQueue;
    if (this.disposed) return;
    this.disposed = true;
    this.resolveStop?.();
    this.resolveStop = null;
    if (failure) this.onError(failure);
  }

  private clearSegmentTimer(): void {
    if (this.segmentTimer === null) return;
    clearTimeout(this.segmentTimer);
    this.segmentTimer = null;
  }

  private releaseStream(): void {
    for (const track of this.stream.getTracks()) track.stop();
  }
}

/** Defense in depth for recognizers that return Whisper's silence sentinel. */
export function normalizeSpeechTranscript(value: string): string {
  const text = value.trim();
  return /^\[\s*BLANK_AUDIO\s*\]$/i.test(text) ? '' : text;
}

/** Keep a word-aligned recent transcript tail for the next Whisper window. */
export function extendRecognitionPrompt(previous: string, transcript: string): string {
  const combined = `${previous.trim()} ${transcript.trim()}`.trim();
  if (combined.length <= MAX_RECOGNITION_PROMPT_CHARS) return combined;

  const tail = combined.slice(-MAX_RECOGNITION_PROMPT_CHARS);
  const firstWhitespace = tail.search(/\s/);
  return (firstWhitespace >= 0 ? tail.slice(firstWhitespace + 1) : tail).trim();
}
