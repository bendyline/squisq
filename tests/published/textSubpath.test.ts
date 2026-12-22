/**
 * `@bendyline/squisq-formats/text` is for hosts that inspect files, some of
 * them in a worker that must start quickly. The BUILT entry must load the ZIP
 * and XML readers and nothing else, and pdf.js only for a PDF: no converter,
 * PDF writer or font.
 */

import { existsSync } from 'node:fs';
import { resolve } from 'node:path';
import { pathToFileURL } from 'node:url';
import { describe, expect, it } from 'vitest';
import { loadPublicPackages } from './_packages';
import { reachableFiles } from './_reachable';

const formats = loadPublicPackages().find((p) => p.name === '@bendyline/squisq-formats')!;

describe('@bendyline/squisq-formats/text', () => {
  const exportsEntry = formats.pkg.exports?.['./text'];
  const runtime =
    typeof exportsEntry === 'object' ? (exportsEntry.import ?? exportsEntry.default) : undefined;

  it('is declared in the exports map with runtime and types', () => {
    expect(typeof exportsEntry).toBe('object');
    expect(runtime).toBeDefined();
    if (typeof exportsEntry === 'object') {
      expect(existsSync(resolve(formats.dir, exportsEntry.types!))).toBe(true);
    }
  });

  const packagesOf = (isStaticOnly: boolean) => {
    const { bare } = reachableFiles(resolve(formats.dir, runtime!), formats.dir, { isStaticOnly });
    return [...new Set(bare.map((found) => found.split(' → ')[1]))].sort();
  };

  it('loads only the ZIP and XML readers', () => {
    expect(packagesOf(true)).toEqual(['@xmldom/xmldom', 'jszip']);
  });

  it('reaches nothing but pdf.js beyond them', () => {
    expect(packagesOf(false)).toEqual([
      '@xmldom/xmldom',
      'jszip',
      'pdfjs-dist',
      'pdfjs-dist/legacy/build/pdf.mjs',
      'pdfjs-dist/legacy/build/pdf.worker.mjs',
    ]);
  });

  it('loads and exposes the extractor', async () => {
    const mod = (await import(pathToFileURL(resolve(formats.dir, runtime!)).href)) as Record<
      string,
      unknown
    >;
    expect(Object.keys(mod).sort()).toEqual([
      'ConversionError',
      'DEFAULT_MAX_PAGES',
      'DEFAULT_MAX_PART_BYTES',
      'DEFAULT_MAX_TEXT_LENGTH',
      'DOCUMENT_TEXT_KINDS',
      'ZipSafetyError',
      'extractDocumentText',
    ]);
  });
});
