/** Writes and reads the ZIP packages that the format tests work on. */
import JSZip from 'jszip';

/** A ZIP of the files, by path. */
export async function makeZip(
  files: Record<string, string | Uint8Array>,
  compression: 'STORE' | 'DEFLATE' = 'DEFLATE',
): Promise<Uint8Array> {
  const zip = new JSZip();
  for (const [path, data] of Object.entries(files)) zip.file(path, data);
  return zip.generateAsync({ type: 'uint8array', compression });
}

/** The text of one file, which must be there. */
export async function zipPart(bytes: ArrayBuffer | Uint8Array, path: string): Promise<string> {
  return (await JSZip.loadAsync(bytes)).file(path)!.async('string');
}

/** The text of every file whose path matches, in the order of their paths. */
export async function zipText(bytes: ArrayBuffer | Uint8Array, paths: RegExp): Promise<string> {
  const zip = await JSZip.loadAsync(bytes);
  const names = Object.keys(zip.files).filter((name) => paths.test(name));
  return (await Promise.all(names.sort().map((name) => zip.file(name)!.async('string')))).join(
    '\n',
  );
}
