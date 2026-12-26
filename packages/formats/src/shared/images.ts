/**
 * Shared extension → MIME-type mapping for embedded media.
 */

/** Union of every extension→MIME entry the format modules need. */
const EXT_TO_MIME: Record<string, string> = {
  // Raster / vector images
  png: 'image/png',
  jpg: 'image/jpeg',
  jpeg: 'image/jpeg',
  gif: 'image/gif',
  webp: 'image/webp',
  bmp: 'image/bmp',
  svg: 'image/svg+xml',
  tiff: 'image/tiff',
  tif: 'image/tiff',
  ico: 'image/x-icon',
  avif: 'image/avif',
  // Office vector formats (docx/pptx embedded metafiles)
  emf: 'image/emf',
  wmf: 'image/wmf',
  // Audio / video (html export inlines these as data URIs)
  mp3: 'audio/mpeg',
  wav: 'audio/wav',
  ogg: 'audio/ogg',
  oga: 'audio/ogg',
  opus: 'audio/ogg',
  m4a: 'audio/mp4',
  aac: 'audio/aac',
  flac: 'audio/flac',
  mp4: 'video/mp4',
  m4v: 'video/mp4',
  // Browsers refuse `video/quicktime` but play the H.264 inside as MP4.
  mov: 'video/mp4',
  webm: 'video/webm',
  ogv: 'video/ogg',
  // Sidecar data files (`{[dataTable src=…]}` references)
  csv: 'text/csv',
  tsv: 'text/tab-separated-values',
  xlsx: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
  parquet: 'application/vnd.apache.parquet',
};

/**
 * Map a file extension to its MIME type. Tolerates a leading dot and any
 * casing (`.PNG`, `png`, `.png` all resolve). Returns
 * `application/octet-stream` for unknown extensions.
 */
export function extToMime(ext: string): string {
  const key = ext.replace(/^\./, '').toLowerCase();
  return EXT_TO_MIME[key] ?? 'application/octet-stream';
}

/** The size of an EMF or WMF, which is in physical units, at 96 pixels an inch. */
function metafileDimensions(view: DataView): { width: number; height: number } | null {
  let width = 0;
  let height = 0;
  let unitsPerInch = 1;
  if (view.byteLength >= 44 && view.getUint32(40, true) === 0x464d4520) {
    unitsPerInch = 2540;
    width = view.getInt32(32, true) - view.getInt32(24, true);
    height = view.getInt32(36, true) - view.getInt32(28, true);
  } else if (view.getUint32(0, true) === 0x9ac6cdd7) {
    // The optional header of a WMF; one without it does not say how large it is.
    unitsPerInch = view.getUint16(14, true) || 1440;
    width = view.getInt16(10, true) - view.getInt16(6, true);
    height = view.getInt16(12, true) - view.getInt16(8, true);
  }
  if (width <= 0 || height <= 0) return null;
  const pixels = (units: number) => Math.max(1, Math.round((units / unitsPerInch) * 96));
  return { width: pixels(width), height: pixels(height) };
}

/** The size of a TIFF's first picture, from the tags of its directory. */
function tiffDimensions(view: DataView): { width: number; height: number } | null {
  const byteOrder = view.getUint16(0);
  if (byteOrder !== 0x4949 && byteOrder !== 0x4d4d) return null;
  const littleEndian = byteOrder === 0x4949;
  const directory = view.getUint32(4, littleEndian);
  if (view.getUint16(2, littleEndian) !== 42 || directory + 2 > view.byteLength) return null;
  const size = new Map<number, number>();
  const count = view.getUint16(directory, littleEndian);
  for (let index = 0; index < count; index++) {
    const entry = directory + 2 + index * 12;
    if (entry + 12 > view.byteLength) break;
    const isShort = view.getUint16(entry + 2, littleEndian) === 3;
    size.set(
      view.getUint16(entry, littleEndian),
      isShort ? view.getUint16(entry + 8, littleEndian) : view.getUint32(entry + 8, littleEndian),
    );
  }
  const width = size.get(256);
  const height = size.get(257);
  return width && height ? { width, height } : null;
}

/** The size of a BMP, or of the largest picture in an ICO. */
function bitmapDimensions(view: DataView): { width: number; height: number } | null {
  if (view.getUint16(0) === 0x424d && view.byteLength >= 26) {
    // A negative height says that the rows run from the top down.
    const width = view.getInt32(18, true);
    const height = Math.abs(view.getInt32(22, true));
    return width > 0 && height > 0 ? { width, height } : null;
  }
  if (view.getUint32(0) !== 0x00000100) return null;
  let largest: { width: number; height: number } | null = null;
  for (let index = 0; index < view.getUint16(4, true); index++) {
    const entry = 6 + index * 16;
    if (entry + 2 > view.byteLength) break;
    // One byte a side, where 0 stands for 256.
    const width = view.getUint8(entry) || 256;
    const height = view.getUint8(entry + 1) || 256;
    if (!largest || width > largest.width) largest = { width, height };
  }
  return largest;
}

/** Pixel size from a PNG, JPEG, GIF, BMP, ICO, TIFF, EMF or WMF header, or null when unrecognized. */
export function readImageDimensions(
  data: ArrayBuffer | Uint8Array,
): { width: number; height: number } | null {
  const bytes = data instanceof Uint8Array ? data : new Uint8Array(data);
  if (bytes.length < 24) return null;

  // PNG: signature 0x89504E47, IHDR chunk at byte 16
  if (bytes[0] === 0x89 && bytes[1] === 0x50 && bytes[2] === 0x4e && bytes[3] === 0x47) {
    const width = (bytes[16] << 24) | (bytes[17] << 16) | (bytes[18] << 8) | bytes[19];
    const height = (bytes[20] << 24) | (bytes[21] << 16) | (bytes[22] << 8) | bytes[23];
    return { width, height };
  }

  // JPEG: search for SOF0 (0xFFC0) or SOF2 (0xFFC2) marker
  if (bytes[0] === 0xff && bytes[1] === 0xd8) {
    let offset = 2;
    while (offset < bytes.length - 9) {
      if (bytes[offset] !== 0xff) break;
      const marker = bytes[offset + 1];
      if (marker === 0xc0 || marker === 0xc2) {
        const height = (bytes[offset + 5] << 8) | bytes[offset + 6];
        const width = (bytes[offset + 7] << 8) | bytes[offset + 8];
        return { width, height };
      }
      const segLen = (bytes[offset + 2] << 8) | bytes[offset + 3];
      offset += 2 + segLen;
    }
  }

  // GIF: width at bytes 6-7, height at bytes 8-9 (little-endian)
  if (bytes[0] === 0x47 && bytes[1] === 0x49 && bytes[2] === 0x46) {
    const width = bytes[6] | (bytes[7] << 8);
    const height = bytes[8] | (bytes[9] << 8);
    return { width, height };
  }

  const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  return metafileDimensions(view) ?? tiffDimensions(view) ?? bitmapDimensions(view);
}

/**
 * The largest size with the same aspect ratio as `width` × `height` that fits
 * inside `maxWidth` × `maxHeight`, never enlarging the original.
 */
export function fitWithin(
  width: number,
  height: number,
  maxWidth: number,
  maxHeight: number,
): { width: number; height: number } {
  if (width <= 0 || height <= 0) return { width: 0, height: 0 };
  const scale = Math.min(1, maxWidth / width, maxHeight / height);
  return { width: width * scale, height: height * scale };
}

/** The display size an author gave an image (a resized `<img width height>`). */
interface AuthoredSize {
  width?: number;
  height?: number;
}

/**
 * ` width="…" height="…"` for the sides an author sized, else `''`. The
 * values are parsed numbers, so they need no escaping.
 */
export function imageSizeAttributes(image: AuthoredSize): string {
  return (
    (image.width !== undefined ? ` width="${image.width}"` : '') +
    (image.height !== undefined ? ` height="${image.height}"` : '')
  );
}

/**
 * The display size, in CSS pixels, an author gave an image, with a side they
 * left out completed from the picture's own proportions. Undefined when they
 * set no size, or set one side of a picture whose proportions are unknown.
 */
export function authoredImageSize(
  image: AuthoredSize,
  intrinsic: { width: number; height: number } | null | undefined,
): { width: number; height: number } | undefined {
  const { width, height } = image;
  if (width !== undefined && height !== undefined) return { width, height };
  if (!intrinsic || intrinsic.width <= 0 || intrinsic.height <= 0) return undefined;
  if (width !== undefined) return { width, height: (width * intrinsic.height) / intrinsic.width };
  if (height !== undefined) return { width: (height * intrinsic.width) / intrinsic.height, height };
  return undefined;
}
