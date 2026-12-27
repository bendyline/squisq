/**
 * Image Utilities for HTML Export
 *
 * Browser-compatible helpers for converting image data to base64 data URIs
 * and inferring MIME types from filenames.
 */

import { extToMime } from '../shared/images.js';
import { exportImageBytes } from '../shared/svgIslands.js';

/**
 * The bytes an HTML export ships for an image: an SVG as core's sanitized
 * re-serialization, never as written; anything else unchanged. Null, with a
 * warning, for an SVG that cannot be used, because the page still refers to it.
 */
export function shippedImageBytes(
  path: string,
  data: ArrayBuffer,
  exporter: string,
): ArrayBuffer | null {
  const bytes = exportImageBytes(path, data);
  if (!bytes) {
    console.warn(
      `[squisq] ${exporter}: left out "${path}", an SVG that is malformed or too large — ` +
        'the exported document will have a broken reference to it.',
    );
  }
  return bytes;
}

/**
 * Infer a MIME type from a filename's extension.
 * Returns 'application/octet-stream' for unknown types.
 *
 * Thin wrapper over the shared {@link extToMime} map so html export, docx
 * import, and pptx import all agree on extension → MIME.
 */
export function inferMimeType(filename: string): string {
  return extToMime(filename.split('.').pop() ?? '');
}

/**
 * Convert an ArrayBuffer to a base64-encoded data URI string.
 *
 * @param buffer - The binary image data
 * @param mimeType - MIME type (e.g., 'image/jpeg')
 * @returns A `data:` URI string
 */
export function arrayBufferToBase64DataUrl(buffer: ArrayBuffer, mimeType: string): string {
  const bytes = new Uint8Array(buffer);
  // Keep chunks divisible by three so concatenating their independently
  // encoded results cannot introduce padding in the middle of the stream.
  // This avoids both quadratic string concatenation and one image-sized
  // intermediate binary string for large embedded assets.
  const chunkSize = 3 * 8192;
  const chunks: string[] = [];
  for (let offset = 0; offset < bytes.length; offset += chunkSize) {
    const end = Math.min(offset + chunkSize, bytes.length);
    let binary = '';
    for (let i = offset; i < end; i++) {
      binary += String.fromCharCode(bytes[i]);
    }
    chunks.push(btoa(binary));
  }
  return `data:${mimeType};base64,${chunks.join('')}`;
}

/**
 * Extract the filename from a path or URL (strips directory and query).
 *
 * @example
 *   extractFilename('images/hero.jpg') // 'hero.jpg'
 *   extractFilename('https://example.com/photo.png?v=2') // 'photo.png'
 */
export function extractFilename(path: string): string {
  const clean = path.split('?')[0].split('#')[0];
  const parts = clean.split('/');
  return parts[parts.length - 1] || path;
}
