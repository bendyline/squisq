/**
 * Multi-provider review orchestration, without React.
 *
 * Framework-free on purpose: the interesting behaviour here is scheduling —
 * when a pass starts, what cancels it, and which results are still worth
 * showing — and all of it is far easier to pin down against a fake clock than
 * through a rendered component.
 *
 * The scheduling contract mirrors proofing's, with one difference that is the
 * whole point of review: **each provider is scheduled independently**. A
 * spellchecker re-running 450 ms after a keystroke and a model that takes
 * seconds cannot share a cadence, and a single shared timer would have to be
 * wrong for one of them.
 *
 * Per provider: one debounced single-flight pass at a time. A change aborts the
 * pass in flight and restarts the delay, so a burst of edits ends in exactly
 * one trailing pass, and results are discarded when the document moved under
 * them.
 */

import type { ReviewBlockInput, ReviewFinding, ReviewRequest } from '@bendyline/squisq/review';
import { changedBlockKeys } from './buildRequest.js';
import { DEFAULT_REVIEW_DEBOUNCE_MS, type ReviewProvider } from './types.js';

export type ReviewProviderPhase = 'idle' | 'preparing' | 'running' | 'ready' | 'error';

export interface ReviewProviderStatus {
  id: string;
  label: string;
  phase: ReviewProviderPhase;
  /**
   * What the latest pass has found so far, or the previous pass's findings
   * until it finds something. Ids are prefixed with the provider's own.
   */
  findings: readonly ReviewFinding[];
  /** Set when the provider's last pass failed. */
  error: string | null;
  /** False when the provider has no `dismissFinding`, so a dismissal cannot last. */
  canDismiss?: boolean;
}

export interface ReviewSnapshot {
  /** Every provider's findings, in provider order, each in the order it reported them. */
  findings: readonly ReviewFinding[];
  providers: readonly ReviewProviderStatus[];
  /** True while any provider has a pass in flight. */
  running: boolean;
}

/** What the runner needs to build a request. Called fresh for every pass. */
export type ReviewRequestSource = () => ReviewRequest | null;

export interface ReviewRunnerOptions {
  /**
   * Read again for every pass, so an entry may be replaced with another
   * provider of the same id. The runner never disposes them: whoever made them
   * does.
   */
  providers: readonly ReviewProvider[];
  /** Builds the request for a pass, and reports the document revision. */
  buildRequest: ReviewRequestSource;
  /**
   * Monotonic document revision. A pass whose revision no longer matches at
   * completion is discarded: its findings are about text that has since
   * changed, and drawing them would put a mark on an unrelated word.
   */
  revision: () => number;
  onChange: (snapshot: ReviewSnapshot) => void;
  setTimer?: (fn: () => void, ms: number) => unknown;
  clearTimer?: (handle: unknown) => void;
}

interface ProviderRuntime {
  /** Where its provider stands in the options. */
  index: number;
  status: ReviewProviderStatus;
  timer: unknown;
  controller: AbortController | null;
  /** The next pass came due while an aborted one was still stopping. */
  dirty: boolean;
  /** The provider that has been set up. */
  ready: ReviewProvider | null;
  /** The blocks of its last completed pass. */
  reviewed: readonly ReviewBlockInput[] | null;
}

export class ReviewRunner {
  private readonly runtimes: ProviderRuntime[];
  private readonly options: ReviewRunnerOptions;
  private readonly setTimer: (fn: () => void, ms: number) => unknown;
  private readonly clearTimer: (handle: unknown) => void;
  private disposed = false;

  constructor(options: ReviewRunnerOptions) {
    this.options = options;
    this.setTimer = options.setTimer ?? ((fn, ms) => setTimeout(fn, ms));
    this.clearTimer = options.clearTimer ?? ((handle) => clearTimeout(handle as never));
    this.runtimes = options.providers.map((provider, index) => ({
      index,
      status: {
        id: provider.id,
        label: provider.label,
        phase: 'idle',
        findings: [],
        error: null,
        canDismiss: provider.dismissFinding !== undefined,
      },
      timer: null,
      controller: null,
      dirty: false,
      ready: null,
      reviewed: null,
    }));
  }

  /** The document changed. Reschedule every provider. */
  schedule(): void {
    if (this.disposed) return;
    for (const runtime of this.runtimes) this.scheduleOne(runtime);
  }

  /** Run now, skipping the debounce — the user asked for a review. */
  runNow(): void {
    if (this.disposed) return;
    for (const runtime of this.runtimes) {
      if (runtime.timer !== null) {
        this.clearTimer(runtime.timer);
        runtime.timer = null;
      }
      void this.runPass(runtime);
    }
  }

  snapshot(): ReviewSnapshot {
    const providers = this.runtimes.map((runtime) => runtime.status);
    return {
      findings: providers.flatMap((status) => status.findings),
      providers,
      running: providers.some(
        (status) => status.phase === 'running' || status.phase === 'preparing',
      ),
    };
  }

  /**
   * Dismiss a finding: drop it from the visible set without re-running
   * anything, and have its provider remember that where it can.
   */
  removeFinding(findingId: string): void {
    for (const runtime of this.runtimes) {
      const next = runtime.status.findings.filter((finding) => finding.id !== findingId);
      if (next.length !== runtime.status.findings.length) {
        this.update(runtime, { findings: next });
        void this.providerOf(runtime)
          .dismissFinding?.(findingId.slice(runtime.status.id.length + 1))
          .catch((error: unknown) => {
            console.warn('squisq review: dismiss failed', messageOf(error));
          });
        return;
      }
    }
  }

  dispose(): void {
    this.disposed = true;
    for (const runtime of this.runtimes) {
      if (runtime.timer !== null) this.clearTimer(runtime.timer);
      runtime.timer = null;
      runtime.controller?.abort();
    }
  }

  private providerOf(runtime: ProviderRuntime): ReviewProvider {
    return this.options.providers[runtime.index];
  }

  private scheduleOne(runtime: ProviderRuntime): void {
    // A pass in flight is about text that has just changed.
    runtime.controller?.abort();
    if (runtime.timer !== null) this.clearTimer(runtime.timer);
    const delay = this.providerOf(runtime).debounceMs ?? DEFAULT_REVIEW_DEBOUNCE_MS;
    runtime.timer = this.setTimer(() => {
      runtime.timer = null;
      void this.runPass(runtime);
    }, delay);
  }

  private async runPass(runtime: ProviderRuntime): Promise<void> {
    if (this.disposed) return;
    if (runtime.controller) {
      runtime.dirty = runtime.controller.signal.aborted;
      return;
    }
    const built = this.options.buildRequest();
    if (!built) return;
    const request: ReviewRequest = runtime.reviewed
      ? { changedBlockKeys: changedBlockKeys(runtime.reviewed, built.blocks), ...built }
      : built;

    const provider = this.providerOf(runtime);
    const startedAt = this.options.revision();
    const controller = new AbortController();
    runtime.controller = controller;
    // Once the document moves, findings describe text that no longer exists.
    const isStale = () => controller.signal.aborted || this.options.revision() !== startedAt;
    let found = false;
    let failure: string | null = null;

    try {
      if (provider.setup && runtime.ready !== provider) {
        this.update(runtime, { phase: 'preparing' });
        await provider.setup();
        runtime.ready = provider;
      }
      if (!isStale()) {
        this.update(runtime, { phase: 'running' });
        for await (const event of provider.review(request, controller.signal)) {
          if (isStale()) break;
          if (event.type === 'findings') {
            if (event.findings.length === 0) continue;
            const batch = event.findings.map((finding) => ({
              ...finding,
              id: `${runtime.status.id}:${finding.id}`,
            }));
            this.update(runtime, {
              findings: found ? [...runtime.status.findings, ...batch] : batch,
            });
            found = true;
          } else if (event.type === 'error') failure = event.message;
        }
      }
    } catch (error) {
      // One provider failing is not a broken editor: report it and leave the
      // others running.
      failure = messageOf(error);
    }

    runtime.controller = null;
    if (this.disposed) return;

    if (isStale()) {
      this.update(runtime, { phase: 'idle' });
      if (runtime.dirty) {
        runtime.dirty = false;
        void this.runPass(runtime);
      } else if (runtime.timer === null) this.scheduleOne(runtime);
    } else if (failure !== null) {
      this.update(runtime, { phase: 'error', error: failure });
    } else {
      runtime.reviewed = request.blocks;
      this.update(runtime, {
        phase: 'ready',
        error: null,
        ...(found ? {} : { findings: [] }),
      });
    }
  }

  private update(runtime: ProviderRuntime, change: Partial<ReviewProviderStatus>): void {
    runtime.status = { ...runtime.status, ...change };
    this.emit();
  }

  private emit(): void {
    if (!this.disposed) this.options.onChange(this.snapshot());
  }
}

function messageOf(error: unknown): string {
  return error instanceof Error ? error.message : String(error);
}
