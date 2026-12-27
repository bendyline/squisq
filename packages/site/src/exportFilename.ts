/**
 * Filename and save helpers for export downloads.
 *
 * Derives a stable, filesystem-safe filename from the document's title
 * (frontmatter `title` → first H1/H2 → fallback `document`), suffixed
 * with the current ISO date so repeated exports stay distinguishable
 * (e.g. `welcome-to-docblocks-2026-05-17.docx`).
 */

import { inferDocumentTitle, parseMarkdown } from '@bendyline/squisq/markdown';

/**
 * Slugify an arbitrary title string into a path-safe filename stem.
 * Strips characters Windows/macOS/Linux reject in filenames, replaces
 * whitespace with hyphens, collapses runs, lowercases, and caps the
 * length so OSes that limit path components don't get punished by a
 * 300-char doc title. Returns `document` when the slugify reduces to
 * the empty string (title was only unsafe chars).
 */
export function slugifyTitle(raw: string): string {
  const slug = raw
    // Decompose accented Latin letters, then strip the combining marks —
    // turns "Café résumé" into "cafe-resume" instead of "café-résumé"
    // (some download paths transcode poorly). Marks in other scripts are part
    // of their letters and stay.
    .normalize('NFKD')
    .replace(/(\p{Script=Latin})[\u0300-\u036f]+/gu, '$1')
    .normalize('NFC')
    .replace(/[\s_]+/g, '-')
    // Keep letters, digits, hyphens and dots: no control characters, no
    // punctuation a file system reserves.
    .replace(/[^\p{L}\p{M}\p{N}\-.]/gu, '')
    .replace(/-+/g, '-')
    .toLowerCase();
  // By character, so the cut never splits a surrogate pair.
  const stem = [...slug]
    .slice(0, 60)
    .join('')
    .replace(/^[-.]+|[-.]+$/g, '');
  return stem || 'document';
}

/**
 * Build a download filename for the given markdown source and file
 * extension. The extension is appended verbatim (callers handle
 * compound extensions like `html.zip` themselves).
 */
export function buildExportFilename(markdownSource: string, ext: string): string {
  const title = inferDocumentTitle(parseMarkdown(markdownSource));
  const slug = slugifyTitle(title ?? 'document');
  const ts = new Date().toISOString().slice(0, 10);
  return `${slug}-${ts}.${ext}`;
}

/** Save a blob as a browser download. */
export function downloadBlob(blob: Blob, filename: string) {
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = filename;
  document.body.appendChild(a);
  a.click();
  document.body.removeChild(a);
  URL.revokeObjectURL(url);
}
