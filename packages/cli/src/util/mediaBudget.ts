/**
 * Media budget for the headless render path.
 *
 * `squisq video` base64-embeds every referenced image/audio/video asset into a
 * single render HTML document. Base64 inflates bytes by ~4/3, and a page past
 * the longest string JavaScript can hold (about 512 million characters) fails
 * with an opaque error rather than a message the user can act on. These limits
 * fail earlier, naming the asset.
 */

export const MAX_RENDER_MEDIA_TOTAL_BYTES = 256 * 1024 * 1024;
/** Matches `MAX_EXPORT_MEDIA_FILES` in video-react's `useVideoExport`. */
export const MAX_RENDER_MEDIA_FILES = 256;

export interface MediaBudget {
  /**
   * Admit one asset, or throw with an actionable message.
   *
   * @param path - Asset path, used in the error message.
   * @param data - Asset bytes.
   */
  admit(path: string, data: ArrayBuffer | Uint8Array): void;
}

/** A byte count as whole megabytes, for messages. */
export function mib(bytes: number): string {
  return `${Math.round(bytes / (1024 * 1024))} MB`;
}

/** Create a budget enforcing the render path's media caps. */
export function createMediaBudget(): MediaBudget {
  let totalBytes = 0;
  let fileCount = 0;

  return {
    admit(path: string, data: ArrayBuffer | Uint8Array): void {
      if (fileCount + 1 > MAX_RENDER_MEDIA_FILES) {
        throw new Error(
          `Document references more than ${MAX_RENDER_MEDIA_FILES} media files, which ` +
            `exceeds the limit for video rendering (adding "${path}").`,
        );
      }
      if (totalBytes + data.byteLength > MAX_RENDER_MEDIA_TOTAL_BYTES) {
        throw new Error(
          `Total embedded media exceeds the ${mib(MAX_RENDER_MEDIA_TOTAL_BYTES)} limit for ` +
            `video rendering (adding "${path}" would reach ` +
            `${mib(totalBytes + data.byteLength)}). Reduce the document's media.`,
        );
      }
      totalBytes += data.byteLength;
      fileCount += 1;
    },
  };
}
