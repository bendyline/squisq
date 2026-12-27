/** Ctrl+C during a render: stop the work and clean up before the program ends. */

let handled = false;

/** Whether a command answers Ctrl+C itself, so the browser it starts must not end the program. */
export function commandHandlesInterrupt(): boolean {
  return handled;
}

/** What a render cancelled with Ctrl+C rejects with. */
export const INTERRUPTED = new Error('Cancelled; no video was written.');

/**
 * Run `render` so that Ctrl+C cancels it and its half-written file is removed.
 * A second Ctrl+C ends the program at once.
 */
export async function cancelOnInterrupt<T>(
  render: (signal: AbortSignal) => Promise<T>,
): Promise<T> {
  const controller = new AbortController();
  const cancel = () => controller.abort(INTERRUPTED);
  process.once('SIGINT', cancel);
  handled = true;
  try {
    return await render(controller.signal);
  } catch (err: unknown) {
    // Ctrl+C also reaches FFmpeg and the browser, whose failures say nothing useful then.
    throw controller.signal.aborted ? INTERRUPTED : err;
  } finally {
    handled = false;
    process.off('SIGINT', cancel);
  }
}
