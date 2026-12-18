import { createMediaTimeMap, parseMediaCuts } from '@bendyline/squisq/mediaEdit';

const DEFAULT_VIDEO_FRAME_TIMEOUT_MS = 2_000;
const VIDEO_FRAME_READINESS_POLL_MS = 16;
/**
 * How long a settled seek waits to hear that its frame was presented before
 * the next paint is taken on trust. A browser with a display reports the
 * frame within a refresh or two. Headless capture (page screenshots, no
 * display) decodes the frame and paints it into the next screenshot, but never
 * reports it presented, so waiting for the report alone failed every clip.
 */
const VIDEO_FRAME_PRESENT_GRACE_MS = 150;
/**
 * How many times a frame seek is issued again when its element turns up idle away from the target
 * without a seek of ours in flight (see `seekVideoByAssignment`).
 */
const MAX_VIDEO_FRAME_RESEEKS = 4;
const VIDEO_TIME_TOLERANCE_SECONDS = 0.01;
const MAX_SEQUENTIAL_CAPTURE_STEP_SECONDS = 0.5;
const SEQUENTIAL_CAPTURE_PLAYBACK_RATE = 1;

/**
 * Whether frame capture, not the layer's own sync effect, positions this
 * element. `captureSequential` elements advance by capture-driven playback
 * steps; `captureDecoded` elements are never moved at all because capture
 * draws decoded source frames in their place. Either way a layer seek would
 * only cost a pipeline seek and fight the capture clock.
 */
export function isCaptureDrivenVideo(video: HTMLMediaElement): boolean {
  return video.dataset.captureSequential === 'true' || video.dataset.captureDecoded === 'true';
}

/**
 * The source time a block's `<video>` shows `blockElapsed` seconds into its
 * block, from the `data-*` attributes VideoLayer sets: it holds at the
 * in-point until `data-start-at`, then advances by the played time — mapped
 * through `data-cuts` so a cut clip skips its removed sections — and stops at
 * the out-point.
 */
export function blockVideoSourceTime(video: HTMLVideoElement, blockElapsed: number): number {
  const clipStart = parseFloat(video.dataset.clipStart || '0');
  const clipEnd = parseFloat(video.dataset.clipEnd || '0');
  const played = Math.max(0, blockElapsed - parseFloat(video.dataset.startAt || '0'));
  const cuts = parseMediaCuts(video.dataset.cuts);
  const source = cuts
    ? createMediaTimeMap({ clipStart, cuts }).playedToSource(played)
    : clipStart + played;
  return Math.min(source, clipEnd);
}

function formatMediaTime(time: number): string {
  return Number.isFinite(time) ? `${time.toFixed(3)}s` : String(time);
}

function reachableMediaTime(video: HTMLVideoElement, targetTime: number): number {
  const duration = video.duration;
  if (!Number.isFinite(duration)) return targetTime;
  return Math.max(0, Math.min(targetTime, duration));
}

function isAtReachableMediaTime(video: HTMLVideoElement, targetTime: number): boolean {
  return (
    Math.abs(video.currentTime - reachableMediaTime(video, targetTime)) <=
    VIDEO_TIME_TOLERANCE_SECONDS
  );
}

function isVisiblyPresented(video: HTMLVideoElement): boolean {
  if (!video.isConnected) return false;
  const view = video.ownerDocument.defaultView;
  if (!view) return false;
  for (let element: Element | null = video; element; element = element.parentElement) {
    const style = view.getComputedStyle(element);
    if (
      style.display === 'none' ||
      style.visibility === 'hidden' ||
      style.visibility === 'collapse' ||
      Number.parseFloat(style.opacity || '1') <= 0
    ) {
      return false;
    }
  }
  return true;
}

interface CaptureWatchdog {
  /** (Re)start the budget, but only while the capture document is serviced. */
  arm: () => void;
  /** Stop the budget without failing, e.g. while suspended or once settled. */
  clear: () => void;
}

/**
 * A frame-readiness budget that runs only while the capture document is
 * visible.
 *
 * A backgrounded window can have its media pipeline suspended for far longer
 * than any per-frame budget. That idle wall-clock is not evidence that a source
 * cannot produce the requested frame, so it must never fail an export; the
 * budget restarts when the browser services the document again.
 */
function createCaptureWatchdog(
  ownerDocument: Document,
  timeoutMs: number,
  expire: () => void,
): CaptureWatchdog {
  let timeout: ReturnType<typeof setTimeout> | null = null;
  const clear = (): void => {
    if (timeout === null) return;
    clearTimeout(timeout);
    timeout = null;
  };
  return {
    arm: (): void => {
      clear();
      if (ownerDocument.visibilityState !== 'visible') return;
      timeout = setTimeout(expire, timeoutMs);
    },
    clear,
  };
}

function seekVideoByAssignment(
  video: HTMLVideoElement,
  targetTime: number,
  timeoutMs = DEFAULT_VIDEO_FRAME_TIMEOUT_MS,
): Promise<void> {
  video.pause();
  return new Promise<void>((resolve, reject) => {
    let settled = false;
    let videoFrameRequest: number | null = null;
    let presentGrace: ReturnType<typeof setTimeout> | null = null;
    let reseeks = 0;
    const ownerDocument = video.ownerDocument;
    const isInactive = (): boolean => ownerDocument.visibilityState !== 'visible';

    const cleanup = (): void => {
      watchdog.clear();
      clearInterval(readinessPoll);
      if (presentGrace !== null) clearTimeout(presentGrace);
      video.removeEventListener('seeked', handleMediaReady);
      video.removeEventListener('loadeddata', handleMediaReady);
      video.removeEventListener('canplay', handleMediaReady);
      ownerDocument.removeEventListener('visibilitychange', handleVisibilityChange);
      if (videoFrameRequest !== null && typeof video.cancelVideoFrameCallback === 'function') {
        video.cancelVideoFrameCallback(videoFrameRequest);
      }
    };
    const finish = (): void => {
      if (settled) return;
      settled = true;
      cleanup();
      resolve();
    };
    const fail = (): void => {
      if (settled) return;
      settled = true;
      cleanup();
      reject(
        new Error(
          `Video frame did not become ready at ${formatMediaTime(targetTime)} ` +
            `within ${timeoutMs}ms ` +
            `(currentTime=${formatMediaTime(video.currentTime)}, ` +
            `reachableTime=${formatMediaTime(reachableMediaTime(video, targetTime))}, ` +
            `duration=${formatMediaTime(video.duration)}, readyState=${video.readyState}, ` +
            `seeking=${String(video.seeking)}, visible=${String(isVisiblyPresented(video))}).`,
        ),
      );
    };
    const requestPresentedFrame = (): void => {
      if (
        settled ||
        video.seeking ||
        video.readyState < HTMLMediaElement.HAVE_CURRENT_DATA ||
        !isAtReachableMediaTime(video, targetTime)
      ) {
        return;
      }
      if (typeof video.requestVideoFrameCallback !== 'function' || !isVisiblyPresented(video)) {
        finish();
        return;
      }
      if (videoFrameRequest !== null) return;
      videoFrameRequest = video.requestVideoFrameCallback(() => {
        videoFrameRequest = null;
        // This callback was registered only after `seeked` and
        // HAVE_CURRENT_DATA, so it represents the newly presented target
        // frame rather than the pre-seek frame.
        finish();
      });
      // The seek has settled on the target with its frame decoded. If no
      // presentation is reported (headless capture never reports one), the
      // frame is still what the next paint draws: let two animation frames
      // pass so that paint has happened, then go on.
      presentGrace ??= setTimeout(() => {
        if (
          settled ||
          isInactive() ||
          video.seeking ||
          video.readyState < HTMLMediaElement.HAVE_CURRENT_DATA ||
          !isAtReachableMediaTime(video, targetTime)
        ) {
          presentGrace = null;
          return;
        }
        const view = ownerDocument.defaultView;
        if (view && typeof view.requestAnimationFrame === 'function') {
          view.requestAnimationFrame(() => view.requestAnimationFrame(() => finish()));
        } else {
          finish();
        }
      }, VIDEO_FRAME_PRESENT_GRACE_MS);
    };
    function handleMediaReady(): void {
      requestPresentedFrame();
    }
    const watchdog = createCaptureWatchdog(ownerDocument, timeoutMs, fail);
    const assignTargetTime = (): boolean => {
      try {
        video.currentTime = reachableMediaTime(video, targetTime);
        // Some engines complete an in-buffer seek synchronously without firing
        // another event. The microtask observes the final seeking/readyState.
        queueMicrotask(requestPresentedFrame);
        return true;
      } catch (error) {
        settled = true;
        cleanup();
        reject(error);
        return false;
      }
    };
    function handleVisibilityChange(): void {
      if (settled) return;
      if (isInactive()) {
        watchdog.clear();
        return;
      }
      // The seek may have completed while the document was hidden, or Chromium
      // may have dropped it when it suspended the pipeline. Take the finished
      // frame if there is one, otherwise re-issue the seek on the resumed
      // browser and give it a full budget to present it.
      requestPresentedFrame();
      if (settled) return;
      if (!video.seeking && !isAtReachableMediaTime(video, targetTime) && !assignTargetTime()) {
        return;
      }
      watchdog.arm();
    }

    // Chromium can complete an in-buffer seek without dispatching another
    // media readiness event, particularly when the export player lives under
    // an opacity-zero capture root. Polling is only a missed-event fallback:
    // ordinary seeks still settle immediately from `seeked`, while a decoded
    // hidden frame no longer waits until the hard timeout.
    //
    // The poll also notices a seek that was lost: the element idle (not seeking,
    // metadata loaded) away from the target. A block's clip mounts before its
    // MediaProvider URL resolves, and loading the resolved source resets the
    // element to 0 after the first assignment; nothing else asked again, so the
    // first frame of a clip whose block had just mounted timed out at
    // currentTime 0 with readyState 4. The seek is issued again a few times.
    const pollReadiness = (): void => {
      requestPresentedFrame();
      if (
        settled ||
        isInactive() ||
        video.seeking ||
        video.readyState < HTMLMediaElement.HAVE_METADATA ||
        isAtReachableMediaTime(video, targetTime) ||
        reseeks >= MAX_VIDEO_FRAME_RESEEKS
      ) {
        return;
      }
      reseeks += 1;
      assignTargetTime();
    };
    const readinessPoll = setInterval(pollReadiness, VIDEO_FRAME_READINESS_POLL_MS);
    video.addEventListener('seeked', handleMediaReady);
    video.addEventListener('loadeddata', handleMediaReady);
    video.addEventListener('canplay', handleMediaReady);
    ownerDocument.addEventListener('visibilitychange', handleVisibilityChange);

    watchdog.arm();
    assignTargetTime();
  });
}

function advanceSequentialCaptureVideo(
  video: HTMLVideoElement,
  targetTime: number,
  timeoutMs: number,
): Promise<void> {
  return new Promise<void>((resolve, reject) => {
    let settled = false;
    const ownerDocument = video.ownerDocument;
    const isInactive = (): boolean => ownerDocument.visibilityState !== 'visible';
    const cleanup = (): void => {
      watchdog.clear();
      clearInterval(readinessPoll);
      video.removeEventListener('timeupdate', check);
      video.removeEventListener('loadeddata', check);
      video.removeEventListener('canplay', check);
      video.removeEventListener('error', fail);
      ownerDocument.removeEventListener('visibilitychange', handleVisibilityChange);
    };
    const finish = (): void => {
      if (!settled) {
        settled = true;
        cleanup();
        resolve();
      }
    };
    const fallbackToSeek = (): void => {
      if (settled) return;
      settled = true;
      video.pause();
      cleanup();
      // Autoplay policy or an engine-specific playback failure must not make
      // an otherwise seekable source unusable.
      void seekVideoByAssignment(video, targetTime, timeoutMs).then(resolve, reject);
    };
    const fail = (): void => {
      if (settled) return;
      settled = true;
      video.pause();
      cleanup();
      reject(
        new Error(
          `Video frame did not advance to ${formatMediaTime(targetTime)} ` +
            `within ${timeoutMs}ms (currentTime=${formatMediaTime(video.currentTime)}, ` +
            `readyState=${video.readyState}).`,
        ),
      );
    };
    function check(): void {
      if (
        video.readyState >= HTMLMediaElement.HAVE_CURRENT_DATA &&
        video.currentTime >= reachableMediaTime(video, targetTime)
      ) {
        // Hold this decoded source frame stable while html2canvas rasterizes
        // and the encoder consumes it. Wall-clock capture time must never
        // advance an embedded video's document-timeline position.
        video.pause();
        finish();
      }
    }
    const handlePlaybackFailure = (): void => {
      if (settled || isInactive()) return;
      fallbackToSeek();
    };
    const startPlayback = (): void => {
      if (settled || isInactive()) return;
      try {
        video.playbackRate = SEQUENTIAL_CAPTURE_PLAYBACK_RATE;
        if (video.paused) {
          void video.play().catch(handlePlaybackFailure);
        }
      } catch {
        handlePlaybackFailure();
      }
    };
    const watchdog = createCaptureWatchdog(ownerDocument, timeoutMs, fail);
    const pauseWhileInactive = (): void => {
      video.pause();
      watchdog.clear();
    };
    const resumeWhenActive = (): void => {
      if (settled || isInactive()) return;
      // The media clock may have crossed the requested timestamp just before
      // Chromium delivered blur/visibility suspension. Capture that frame
      // without briefly restarting playback and introducing another jump.
      check();
      if (settled) return;
      startPlayback();
      watchdog.arm();
    };
    function handleVisibilityChange(): void {
      if (ownerDocument.visibilityState !== 'visible') {
        pauseWhileInactive();
        return;
      }
      resumeWhenActive();
    }

    const readinessPoll = setInterval(check, VIDEO_FRAME_READINESS_POLL_MS);
    video.addEventListener('timeupdate', check);
    video.addEventListener('loadeddata', check);
    video.addEventListener('canplay', check);
    video.addEventListener('error', fail, { once: true });
    ownerDocument.addEventListener('visibilitychange', handleVisibilityChange);
    // Install every frame and visibility monitor before play(). Each short
    // monotonic playback step ends by pausing at its requested timestamp.
    resumeWhenActive();
  });
}

/**
 * Select a video frame and resolve only when it is decodable.
 *
 * Indexed sources use an exact currentTime seek. Capture-marked recorder WebMs
 * advance short monotonic playback steps and pause at each requested frame:
 * those files commonly lack Cues, so assigning currentTime for every output
 * frame becomes progressively slower even when all bytes are locally buffered,
 * while continuous wall-clock playback produces irregular repeated/skipped frames.
 */
export function seekVideoToFrame(
  video: HTMLVideoElement,
  targetTime: number,
  timeoutMs = DEFAULT_VIDEO_FRAME_TIMEOUT_MS,
): Promise<void> {
  if (
    video.readyState >= HTMLMediaElement.HAVE_METADATA &&
    video.videoWidth <= 0 &&
    video.videoHeight <= 0
  ) {
    video.pause();
    return Promise.resolve();
  }
  const reachableTargetTime = reachableMediaTime(video, targetTime);
  const step = reachableTargetTime - video.currentTime;
  if (video.dataset.captureSequential === 'true') {
    if (
      video.readyState >= HTMLMediaElement.HAVE_CURRENT_DATA &&
      step <= VIDEO_TIME_TOLERANCE_SECONDS
    ) {
      // Continuous low-rate playback normally advances less than one source
      // frame during html2canvas. If a slow render lets it get ahead, pause and
      // let the document clock catch up without ever seeking backward.
      if (step < -VIDEO_TIME_TOLERANCE_SECONDS) video.pause();
      return Promise.resolve();
    }
    if (
      step > 0 &&
      step <= MAX_SEQUENTIAL_CAPTURE_STEP_SECONDS &&
      video.readyState >= HTMLMediaElement.HAVE_CURRENT_DATA
    ) {
      return advanceSequentialCaptureVideo(video, targetTime, timeoutMs);
    }
  }

  video.pause();
  const alreadyReady =
    !video.seeking &&
    video.readyState >= HTMLMediaElement.HAVE_CURRENT_DATA &&
    isAtReachableMediaTime(video, targetTime);
  if (alreadyReady) return Promise.resolve();
  return seekVideoByAssignment(video, targetTime, timeoutMs);
}
