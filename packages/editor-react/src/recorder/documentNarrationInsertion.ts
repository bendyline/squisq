/**
 * documentNarrationInsertion — turn a recorder save into a **document
 * narration**: the recording that runs alongside the whole document rather
 * than one block's worth of it.
 *
 * Capture is identical to an ordinary "Record media" insert (same dialog,
 * same `MediaProvider` write). Only the resulting markdown differs, in two
 * ways:
 *
 * 1. **Placement in the source** — the tag lands at the top of the document's
 *    FIRST block (immediately after its heading), not at the caret. An
 *    unlocked HTML video with no authored `data-squisq-video-start-at` is
 *    document-timed from its owning block's start (`markdownToDoc`), so
 *    living in the first block is what makes it begin at t=0, when playback
 *    starts.
 * 2. **Scheduling** — video is emitted as an `overlay` clip with
 *    `data-squisq-video-lock-to-block="false"`, which `htmlVideoClip` reads
 *    as `anchor: 'document'`. The take therefore plays across every block for
 *    its full length instead of being clipped to the block that hosts the tag.
 *
 * A `'screen+camera'` take reuses {@link buildDualClipInsertion} verbatim —
 * that pair (screen overlay + camera picture-in-picture) is already unlocked
 * and document-anchored, so the only thing this module changes for it is
 * where the two tags are written.
 *
 * An audio-only take has no overlay to place: its document-spanning form is
 * the `{[audio … anchor=document]}` annotation the teleprompter's narration
 * pipeline also writes, so we emit exactly that.
 *
 * ## Replacing a previous narration
 *
 * Like `insertNarrationPreamble`, a re-record replaces the previous take
 * rather than stacking a second document-anchored track. Matching is by ROLE
 * (an unlocked scheduled `<video>`, or a document-anchored `{[audio …]}`) and
 * confined to the blank-padded run at the insertion point — the region this
 * module owns. Tags the user wrote elsewhere are never touched.
 */

import type { RecorderSaveResult } from './RecorderModal.js';
import { parseMarkdown } from '@bendyline/squisq/markdown';
import { buildDualClipInsertion } from './dualClipInsertion.js';
import {
  isNarrationLine,
  narrationAnnotationLine,
} from '../teleprompter/recording/insertPreamble.js';

/** Preview width for the full-frame overlay clip, matching the dual-clip screen tag. */
const OVERLAY_WIDTH = 480;

/** Round seconds to 2 dp for a time attribute (`parseTimeSeconds` takes unsigned decimals). */
function fmtSeconds(n: number): string {
  return String(Math.round(Math.max(0, n) * 100) / 100);
}

/**
 * The `<video>` tag for a solo document narration: full-frame overlay,
 * unlocked from its host block, capped at the take's own length.
 *
 * Attribute order matches `serializeMediaTag` in `tiptapBridge.ts` (and
 * `dualClipInsertion`), so the same clip re-serializes byte-identically after
 * a WYSIWYG round-trip.
 */
export function documentNarrationVideoTag(src: string, duration: number): string {
  return (
    `<video src="${src}" controls width="${OVERLAY_WIDTH}"` +
    ` data-squisq-video-placement="overlay"` +
    ` data-squisq-video-lock-to-block="false"` +
    ` data-squisq-video-clip-end="${fmtSeconds(duration)}"></video>`
  );
}

/**
 * The markdown line(s) a save contributes, in emission order. Multiple lines
 * are written blank-separated so each is its own markdown block (which is what
 * `extractMediaFromContents` requires to lift them into clips).
 */
export function buildDocumentNarrationTags(result: RecorderSaveResult): string[] {
  const dual = buildDualClipInsertion(result);
  // Screen first: DOM order is z-order, so the camera bubble sits on top.
  if (dual) return [dual.screenTag, dual.cameraTag];
  if (result.mediaKind === 'audio') return [narrationAnnotationLine(result.relativePath)];
  return [documentNarrationVideoTag(result.relativePath, result.duration)];
}

// ── Source placement ───────────────────────────────────────────────

/** A standalone `<video …></video>` line carrying an explicit scheduled placement. */
const SCHEDULED_VIDEO_LINE = /^<video\s[^>]*data-squisq-video-placement="[^"]+"[^>]*><\/video>\s*$/;
/** The unlock flag that makes a scheduled video document-anchored. */
const UNLOCKED = /\bdata-squisq-video-lock-to-block="(?:false|0)"/;

/**
 * Whether `line` is a tag this module owns — i.e. one a previous document
 * narration wrote. Deliberately path-agnostic: `MediaProvider.addMedia` may
 * rename or relocate the file, so a path-shaped matcher would miss the very
 * tag it wrote and let the next take stack a second document track.
 */
function isDocumentNarrationLine(line: string): boolean {
  return isNarrationLine(line) || (SCHEDULED_VIDEO_LINE.test(line) && UNLOCKED.test(line));
}

/**
 * Line index (0-based) where the first block's body begins: just after the
 * heading a document opens with. Text before the first heading is a block of
 * its own, so any other document starts right after the frontmatter.
 */
export function firstBlockBodyLine(lines: string[]): number {
  const [first] = parseMarkdown(lines.join('\n')).children;
  return first?.type === 'heading' ? first.position!.end.line : frontmatterEndLine(lines);
}

function frontmatterEndLine(lines: string[]): number {
  if (lines[0]?.trim() !== '---') return 0;
  return lines.findIndex((line, i) => i > 0 && line.trim() === '---') + 1;
}

/** The date and time that the recorder puts in a file's name. */
const RECORDER_FILE_NAME = /-\d{8}-\d{6}\b/;

/** Drop the run of narration lines at `at`, leaving one blank line before what follows it. */
function removeNarrationRun(
  lines: string[],
  at: number,
  isNarration = isDocumentNarrationLine,
): void {
  let scan = at;
  let removeEnd = at;
  for (;;) {
    while (scan < lines.length && lines[scan].trim() === '') scan++;
    if (scan >= lines.length || !isNarration(lines[scan])) break;
    scan++;
    removeEnd = scan;
  }
  if (removeEnd === at) return;
  while (removeEnd < lines.length && lines[removeEnd].trim() === '') removeEnd++;
  lines.splice(at, removeEnd - at, ...(removeEnd < lines.length ? [''] : []));
}

/**
 * Write `tags` at the top of the document's first block, replacing whatever
 * previous document narration occupies that slot.
 *
 * Pure string → string; the caller composes it into a single
 * `setMarkdownSource` write (the single-write rule).
 */
export function insertDocumentNarration(source: string, tags: string[]): string {
  if (tags.length === 0) return source;
  const lines = source.split('\n');
  const insertAt = firstBlockBodyLine(lines);
  const headings = parseMarkdown(source).children.filter((node) => node.type === 'heading');
  const [heading] = headings;
  // Older versions did not see an underlined title, and wrote the take under
  // the first `#` heading. A sound of the author's can be there too, so only a
  // recording goes.
  const marked = headings.find(({ position }) => /^#/.test(lines[position!.start.line - 1]!));
  if (marked && marked !== heading) {
    removeNarrationRun(
      lines,
      marked.position!.end.line,
      (line) => isDocumentNarrationLine(line) && RECORDER_FILE_NAME.test(line),
    );
  }
  // The previous take still follows the first heading when text was added above it.
  if (heading) removeNarrationRun(lines, heading.position!.end.line);
  removeNarrationRun(lines, insertAt);

  const inserted: string[] = [];
  for (const tag of tags) {
    if (inserted.length > 0) inserted.push('');
    inserted.push(tag);
  }

  const before = lines.slice(0, insertAt);
  const after = lines.slice(insertAt);
  // Blank-line separation on both sides, so the tags are their own markdown
  // blocks rather than being folded into the heading or the prose below.
  if (before.length > 0 && before[before.length - 1].trim() !== '') before.push('');
  if (after.length > 0 && after[0].trim() !== '') inserted.push('');

  return [...before, ...inserted, ...after].join('\n');
}
