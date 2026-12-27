import { resolveFfmpegWasmLoad, type FfmpegWasmLoadConfig } from '@bendyline/squisq-video';

/**
 * Why ffmpeg.wasm cannot run on this page, as a sentence for the user, or null
 * when it can. `@ffmpeg/core` is single-threaded and runs on any page. Only a
 * multithreaded core, which a host configures with a `workerURL`, needs
 * `SharedArrayBuffer`.
 */
export function ffmpegWasmProblem(
  config: FfmpegWasmLoadConfig | undefined,
  context: string,
): string | null {
  try {
    resolveFfmpegWasmLoad(config, context);
  } catch (err: unknown) {
    return err instanceof Error ? err.message : String(err);
  }
  if (config?.workerURL && typeof SharedArrayBuffer === 'undefined') {
    return (
      `${context} is set up with a multithreaded ffmpeg.wasm core (workerURL), which needs ` +
      'SharedArrayBuffer: serve the page with cross-origin isolation headers (COOP and COEP), ' +
      'or use the single-threaded @ffmpeg/core without a workerURL.'
    );
  }
  return null;
}
