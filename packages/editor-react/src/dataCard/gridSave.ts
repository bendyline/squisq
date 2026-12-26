/**
 * Grid save orchestration for CSV/TSV sidecars: journal → serialized bytes
 * → in-place overwrite, with a `.versions/data/` pre-save backup.
 *
 * Order of operations and their whys:
 *  1. Serialize from the latest persisted bytes with a snapshot of this
 *     region's journal, preserving saves made by other regions of the file.
 *     Formula neutralization applies ONLY to journal-edited, non-numeric
 *     cells (`serializeCsvRows` defaults `preserve`; blanket escaping would
 *     corrupt every negative number in a re-saved file).
 *  2. BACKUP the persisted bytes (`buildDataBackupPath`, the newest 3 kept
 *     per sidecar) — the only cross-save undo the grid offers. It waits for
 *     the new bytes, so a save that cannot be serialized spends no backup.
 *     No container = no backup; the result says so rather than hiding it.
 *  3. `addMedia(samePath)` with FORK DETECTION: `addMedia` returns the path
 *     the host actually used, and a collision-renaming provider would
 *     silently fork the document's reference — surface it instead.
 *  4. Acknowledge only the saved snapshot. The caller refreshes the formula
 *     baseline and bumps mediaRevision so previews re-resolve on success.
 */

import type { MediaProvider } from '@bendyline/squisq/schemas';
import type { ContentContainer } from '@bendyline/squisq/storage';
import {
  DATA_BACKUP_PREFIX,
  buildDataBackupPath,
  formatVersionTimestamp,
  parseVersionTimestamp,
} from '@bendyline/squisq/versions';
import type { EditJournal } from '@bendyline/squisq-grid-react';
import type { CsvSourceMeta, XlsxSourceMeta } from './ingestAdapters';
import type { FormulaEditRecord } from './formulaSupport';
import { withDataSave } from './saveSession';

const BACKUPS_KEPT_PER_SIDECAR = 3;
const FORMULA_PREFIX = /^[\t\r\n \uFEFF]*[=+\-@]/;

export interface GridSaveResult {
  ok: boolean;
  /** Path actually written (differs from requested on a host fork). */
  savedPath?: string;
  /** Human-readable caveats: fork detected, backup skipped, … */
  notices: string[];
  error?: string;
  /** Persisted baseline for subsequent saves, including other regions' edits. */
  bytes?: ArrayBuffer;
}

function renderCell(value: string | number | boolean | null): string {
  if (value === null) return '';
  if (typeof value === 'boolean') return value ? 'true' : 'false';
  return String(value);
}

/** Neutralize a formula-looking EDITED cell unless it's really a number. */
function neutralizeEdited(text: string): string {
  if (!FORMULA_PREFIX.test(text)) return text;
  if (text.trim() !== '' && Number.isFinite(Number(text.trim()))) return text;
  return `'${text}`;
}

interface DataBackup {
  path: string;
  size: number;
  stamp: string;
  /** Position among the backups of one second, as `buildDataBackupPath` takes it. */
  collision: number;
}

/** The backups of exactly this sidecar, newest first. */
async function listBackups(
  container: ContentContainer,
  path: string,
  now: Date,
): Promise<DataBackup[]> {
  // The names around the stamp come from the builder: `q3.csv` must not claim
  // the backups of `q3.final.csv` or `q3.xlsx`.
  const sample = buildDataBackupPath(path, now);
  const stampAt = sample.lastIndexOf(formatVersionTimestamp(now));
  const head = sample.slice(0, stampAt);
  const tail = sample.slice(stampAt + formatVersionTimestamp(now).length);
  const backups: DataBackup[] = [];
  for (const entry of await container.listFiles(DATA_BACKUP_PREFIX)) {
    if (!entry.path.startsWith(head) || !entry.path.endsWith(tail)) continue;
    const [stamp = '', suffix, ...rest] = entry.path
      .slice(head.length, entry.path.length - tail.length)
      .split('-');
    const position = suffix === undefined ? 1 : Number(suffix);
    if (rest.length > 0 || !Number.isInteger(position) || !parseVersionTimestamp(stamp)) continue;
    backups.push({ path: entry.path, size: entry.size, stamp, collision: position - 1 });
  }
  return backups.sort((a, b) =>
    a.stamp === b.stamp ? b.collision - a.collision : a.stamp < b.stamp ? 1 : -1,
  );
}

function sameBytes(a: ArrayBuffer, b: ArrayBuffer): boolean {
  if (a.byteLength !== b.byteLength) return false;
  const left = new Uint8Array(a);
  const right = new Uint8Array(b);
  return left.every((byte, index) => byte === right[index]);
}

async function backupOriginal(
  container: ContentContainer,
  path: string,
  original: ArrayBuffer,
  mime: string,
): Promise<void> {
  const now = new Date();
  const backups = await listBackups(container, path, now);
  const newest = backups[0];
  // A retried save would otherwise push the older versions out with copies.
  if (newest && newest.size === original.byteLength) {
    const kept = await container.readFile(newest.path);
    if (kept && sameBytes(kept, original)) return;
  }
  const stamp = formatVersionTimestamp(now);
  const sameSecond = backups.find((backup) => backup.stamp === stamp);
  const collision = sameSecond ? sameSecond.collision + 1 : 0;
  await container.writeFile(buildDataBackupPath(path, now, collision), original, mime);
  for (const stale of backups.slice(BACKUPS_KEPT_PER_SIDECAR - 1)) {
    await container.removeFile(stale.path);
  }
}

export interface SaveCsvEditsOptions {
  path: string;
  originalBytes: ArrayBuffer;
  csv: CsvSourceMeta;
  journal: EditJournal;
  mediaProvider: MediaProvider;
  container: ContentContainer | null;
}

export async function saveCsvEdits(options: SaveCsvEditsOptions): Promise<GridSaveResult> {
  const { path, csv, journal, mediaProvider, container } = options;
  const snapshot = journal.entries();
  return withDataSave(options, async (originalBytes): Promise<GridSaveResult> => {
    const notices: string[] = [];
    const mime = path.toLowerCase().endsWith('.tsv') ? 'text/tab-separated-values' : 'text/csv';

    try {
      // Copy the parse baseline; splat journal edits (journal rowIds are BODY
      // row indices — offset past the header row when present).
      const { SIDECAR_CSV_LIMITS, parseCsv, serializeCsvRows } =
        await import('@bendyline/squisq-formats/csv');
      const rows = parseCsv(
        new TextDecoder().decode(originalBytes),
        csv.delimiter,
        SIDECAR_CSV_LIMITS,
      );
      const offset = csv.hasHeader ? 1 : 0;
      for (const entry of snapshot) {
        const targetRow = entry.rowId + offset;
        while (rows.length <= targetRow) rows.push([]);
        const row = rows[targetRow]!;
        while (row.length <= entry.col) row.push('');
        row[entry.col] = neutralizeEdited(renderCell(entry.next));
      }

      const text = serializeCsvRows(rows, {
        delimiter: csv.delimiter,
        newline: csv.newline,
        trailingNewline: csv.trailingNewline,
        formulaHandling: 'preserve',
      });
      const bytes = new TextEncoder().encode(csv.bom ? `\uFEFF${text}` : text)
        .buffer as ArrayBuffer;

      if (container) {
        await backupOriginal(container, path, originalBytes, mime);
      } else {
        notices.push('no workspace container — saved without a backup copy');
      }

      const savedPath = await mediaProvider.addMedia(path, bytes, mime);
      if (savedPath !== path) {
        return {
          ok: false,
          savedPath,
          notices,
          error: `the host saved a copy at "${savedPath}" instead of overwriting "${path}" — the document still references the original`,
        };
      }

      journal.acknowledge(snapshot);
      return { ok: true, savedPath, notices, bytes };
    } catch (err: unknown) {
      return {
        ok: false,
        notices,
        error: err instanceof Error ? err.message : String(err),
      };
    }
  }).catch((error: unknown) => ({
    ok: false,
    notices: [],
    error: error instanceof Error ? error.message : String(error),
  }));
}

export interface SaveXlsxEditsOptions {
  path: string;
  originalBytes: ArrayBuffer;
  xlsx: XlsxSourceMeta;
  journal: EditJournal;
  /** Formula edits from the calc-engine session, keyed `"row:col"`. */
  formulaEdits?: ReadonlyMap<string, FormulaEditRecord>;
  mediaProvider: MediaProvider;
  container: ContentContainer | null;
}

const XLSX_MIME = 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet';

/**
 * Save journal edits into an XLSX sidecar via in-place cell patching.
 *
 * Journal rowIds are BODY row indices within the region; the region's
 * anchor (+ header offset) maps them back to sheet addresses. The patcher
 * is all-or-nothing — a refused cell (formula/date, which the grid's lock
 * predicate should have prevented) fails the whole save with its reason.
 */
export async function saveXlsxEdits(options: SaveXlsxEditsOptions): Promise<GridSaveResult> {
  const { path, xlsx, journal, mediaProvider, container } = options;
  const snapshot = journal.entries();
  const formulaEdits = new Map(options.formulaEdits);
  return withDataSave(options, async (originalBytes): Promise<GridSaveResult> => {
    const notices: string[] = [];

    try {
      const { patchXlsxCellValues, formatCellRef } = await import('@bendyline/squisq-formats/xlsx');
      const bodyTop = xlsx.anchorRow + (xlsx.hasHeader ? 1 : 0);
      const patches: import('@bendyline/squisq-formats/xlsx').XlsxCellPatch[] = snapshot
        .filter((entry) => !formulaEdits.has(`${entry.rowId}:${entry.col}`))
        .map((entry) => ({
          sheet: xlsx.sheet,
          ref: formatCellRef(bodyTop + entry.rowId, xlsx.anchorCol + entry.col),
          value: entry.next,
        }));
      for (const [key, record] of formulaEdits ?? []) {
        const [row, col] = key.split(':').map(Number) as [number, number];
        patches.push({
          sheet: xlsx.sheet,
          ref: formatCellRef(bodyTop + row, xlsx.anchorCol + col),
          ...(record.formula === null
            ? { value: record.value ?? null, removeFormula: true }
            : { formula: record.formula }),
          ...(record.cachedValue !== undefined ? { cachedValue: record.cachedValue } : {}),
        });
      }
      const bytes = await patchXlsxCellValues(originalBytes, patches);

      if (container) {
        await backupOriginal(container, path, originalBytes, XLSX_MIME);
      } else {
        notices.push('no workspace container — saved without a backup copy');
      }

      const savedPath = await mediaProvider.addMedia(path, bytes, XLSX_MIME);
      if (savedPath !== path) {
        return {
          ok: false,
          savedPath,
          notices,
          error: `the host saved a copy at "${savedPath}" instead of overwriting "${path}" — the document still references the original`,
        };
      }

      journal.acknowledge(snapshot);
      return { ok: true, savedPath, notices, bytes };
    } catch (err: unknown) {
      return {
        ok: false,
        notices,
        error: err instanceof Error ? err.message : String(err),
      };
    }
  }).catch((error: unknown) => ({
    ok: false,
    notices: [],
    error: error instanceof Error ? error.message : String(error),
  }));
}
