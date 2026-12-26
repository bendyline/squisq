/**
 * XLSX formula editing in the data card: an in-house calc-engine session
 * behind the grid's `FormulaSupport` seam.
 *
 * The engine seeds from the ENTIRE workbook (`XlsxWorkbookGrids`) — region
 * formulas routinely reference cells outside the region — with formula
 * cells seeded as formulas and value cells as values (date cells converted
 * back to serials, since the importer normalized them to ISO strings).
 *
 * Display discipline: the store keeps showing the file's CACHED values
 * until an edit actually changes something. After each committed edit the
 * session diffs the region's formula cells against its own previous engine
 * values and returns only the CHANGES as `TableCellEdit`s — and a cell
 * whose engine value is `#NAME?` (a function this tier doesn't implement)
 * never overwrites its cached display.
 *
 * Edit discipline: a cell that is back to the formula and result its file
 * holds is not an edit, so undoing leaves nothing to save.
 *
 * `@bendyline/squisq-calc` is a regular dependency reached only via
 * dynamic `import()` (the grid-react pattern) — code-split, and a load
 * failure just means formula cells stay locked.
 */

import type { TableCellEdit, TableCellValue } from '@bendyline/squisq/table';
import type {
  CalcEngine,
  CalcEngineConfig,
  CalcValue,
  CalcWorkbookSeed,
} from '@bendyline/squisq-calc';
import type { XlsxSourceMeta } from './ingestAdapters';

type CalcModule = typeof import('@bendyline/squisq-calc');

/**
 * Builds the engine a formula session runs on. The default is the in-house
 * tier; a host may inject any `CalcEngine` backend (e.g. IronCalc via
 * `@bendyline/squisq-calc/ironcalc`) — the session only speaks the
 * contract. A factory failure falls back to the in-house tier.
 */
export type CalcEngineFactory = (config: CalcEngineConfig) => Promise<CalcEngine>;

export interface FormulaSessionOptions {
  engineFactory?: CalcEngineFactory;
  /** Caller-owned edits, which can outlive the session. */
  edits?: Map<string, FormulaEditRecord>;
}

/**
 * Generous now that evaluation runs OFF the UI thread by default (the
 * whole-graph corpus oracle clocks the NHS stress workbook at ~31ms, so
 * these bounds only catch genuinely pathological workbooks). The
 * main-thread fallback shares them: an over-budget batch still degrades
 * to value-only editing rather than hanging.
 */
const SESSION_BUDGETS = { maxWorkUnits: 100_000_000, maxEvalTimeMs: 15_000 };

export interface FormulaEditRecord {
  /** null explicitly removes a formula. */
  formula: string | null;
  value?: TableCellValue;
  /** Engine result, when scalar — persisted as the cached `<v>`. */
  cachedValue?: number | boolean | string;
}

function isSameEdit(a: FormulaEditRecord | undefined, b: FormulaEditRecord): boolean {
  return a?.formula === b.formula && a.value === b.value && a.cachedValue === b.cachedValue;
}

export interface XlsxFormulaSession {
  getFormula(bodyRow: number, col: number): string | undefined;
  /** Date cells, shared-formula masters + array ranges stay locked; formulas edit. */
  isCellLocked(bodyRow: number, col: number): boolean;
  commitFormula(
    bodyRow: number,
    col: number,
    formula: string,
  ): Promise<{ ok: boolean; error?: string; updates?: TableCellEdit[] }>;
  /**
   * Mirror a plain value edit into the engine and return the recalculated
   * dependent updates (region formula cells whose values changed) — the
   * live-recalc half of "edit Units, watch Revenue follow".
   */
  noteValueEdit(bodyRow: number, col: number, value: TableCellValue): Promise<TableCellEdit[]>;
  readonly dirtyCount: number;
  /** Unsaved formula edits, keyed `"row:col"` (body coordinates). */
  formulaEdits(): ReadonlyMap<string, FormulaEditRecord>;
  /** Revert to the loaded workbook; returns the display updates to re-apply. */
  discard(): Promise<TableCellEdit[]>;
  /** Forget the edits after a successful save (values stay current). */
  markSaved(snapshot?: ReadonlyMap<string, FormulaEditRecord>, baseline?: XlsxSourceMeta): void;
  /** Wait for mutations already submitted to this session. */
  flush(): Promise<void>;
  dispose(): void;
}

function displayValue(calc: CalcModule, value: CalcValue): TableCellValue {
  if (calc.isCalcError(value)) return value.code;
  return value;
}

function buildSeed(calc: CalcModule, meta: XlsxSourceMeta): CalcWorkbookSeed {
  const { grids } = meta;
  return {
    date1904: grids.date1904,
    sheets: grids.sheets.map((sheet) => ({
      name: sheet.name,
      cells: sheet.cells.map((row) =>
        row.map((cell) => {
          if (!cell) return null;
          if (cell.formula !== undefined) return { formula: cell.formula };
          if (cell.value === undefined) return null;
          if (cell.kind === 'date' && typeof cell.value === 'string') {
            const serial = calc.serialFromIso(cell.value, grids.date1904);
            return serial === null ? { value: cell.value } : { value: serial };
          }
          return { value: cell.value };
        }),
      ),
    })),
  };
}

/**
 * Create the engine session, or null when formula editing can't be offered
 * (calc module unavailable, or the workbook blows the interactive budget —
 * the standing NHS-stress-workbook rule: degrade, never hang).
 */
export async function createXlsxFormulaSession(
  meta: XlsxSourceMeta,
  options: FormulaSessionOptions = {},
): Promise<XlsxFormulaSession | null> {
  let calc: CalcModule;
  try {
    calc = await import('@bendyline/squisq-calc');
  } catch {
    return null;
  }

  const engineConfig: CalcEngineConfig = {
    date1904: meta.grids.date1904,
    budgets: SESSION_BUDGETS,
  };
  let engine: CalcEngine;
  let injectedEngine = false;
  if (options.engineFactory) {
    try {
      engine = await options.engineFactory(engineConfig);
      injectedEngine = true;
    } catch {
      // A backend that fails to boot (missing wasm, blocked download) must
      // not cost the user formula editing — fall back to the in-house tier.
      engine = calc.createInHouseEngine(engineConfig);
    }
  } else {
    // Default: the in-house tier BEHIND A WORKER, so no evaluation ever
    // janks the editor; environments without workers (or a host bundler
    // that can't serve the worker asset) fall back to the main thread.
    try {
      engine = await calc.createWorkerCalcEngine(engineConfig);
    } catch {
      engine = calc.createInHouseEngine(engineConfig);
    }
  }
  const initial = await (async () => {
    try {
      await engine.loadWorkbook(buildSeed(calc, meta));
      return await engine.evaluateAll();
    } catch (error: unknown) {
      engine.dispose();
      throw error;
    }
  })();
  if (initial.status === 'budget-exceeded') {
    engine.dispose();
    return null;
  }

  const bodyTop = meta.anchorRow + (meta.hasHeader ? 1 : 0);
  const toAddress = (bodyRow: number, col: number) => ({
    sheet: meta.sheet,
    row: bodyTop + bodyRow,
    col: meta.anchorCol + col,
  });

  /** Live formula map (starts from the file's, tracks edits). */
  const formulas = new Map(meta.formulas);
  const edits = options.edits ?? new Map<string, FormulaEditRecord>();
  /** Values put back over formulas the file does not have, in case a running save writes one. */
  const putBack = new Map<string, TableCellValue>();
  let disposed = false;

  const recordOf = (formula: string, raw: CalcValue): FormulaEditRecord => ({
    formula,
    ...(!calc.isCalcError(raw) && raw !== null ? { cachedValue: raw } : {}),
  });

  /** What the engine makes of the file's own formulas: the state with nothing to save. */
  const inFile = new Map<string, FormulaEditRecord>();
  const fileKeys = [...formulas.keys()];
  const fileStates = await engine.getCells(
    fileKeys.map((key) => {
      const [row, col] = key.split(':').map(Number) as [number, number];
      return toAddress(row, col);
    }),
  );
  fileKeys.forEach((key, index) => {
    inFile.set(key, recordOf(formulas.get(key)!, fileStates[index]!.value));
  });

  /** The result the file stores for a cell, as the grid first showed it. */
  const fileValue = (bodyRow: number, col: number): TableCellValue => {
    const { sheet, row, col: sheetCol } = toAddress(bodyRow, col);
    const cells = meta.grids.sheets.find(({ name }) => name === sheet)?.cells;
    return cells?.[row]?.[sheetCol]?.value ?? null;
  };

  /** Batch-read engine values for a set of body-cell keys — ONE round-trip
   * even when the engine lives in a worker. */
  const readValues = async (keys: readonly string[]): Promise<Map<string, TableCellValue>> => {
    const coords = keys.map((key) => key.split(':').map(Number) as [number, number]);
    const states = await engine.getCells(coords.map(([row, col]) => toAddress(row, col)));
    const out = new Map<string, TableCellValue>();
    keys.forEach((key, index) => out.set(key, displayValue(calc, states[index]!.value)));
    return out;
  };

  const snapshotRegion = (): Promise<Map<string, TableCellValue>> =>
    readValues([...formulas.keys()]);

  const diffAgainst = async (
    before: Map<string, TableCellValue>,
    keys: Iterable<string> = formulas.keys(),
  ): Promise<TableCellEdit[]> => {
    const keyList = [...new Set(keys)];
    const coords = keyList.map((key) => key.split(':').map(Number) as [number, number]);
    const states = await engine.getCells(coords.map(([row, col]) => toAddress(row, col)));
    const updates: TableCellEdit[] = [];
    keyList.forEach((key, index) => {
      const raw = states[index]!.value;
      const formula = formulas.get(key);
      if (
        formula !== undefined &&
        (edits.has(key) || before.get(key) !== displayValue(calc, raw))
      ) {
        const record = recordOf(formula, raw);
        const file = inFile.get(key);
        if (file?.formula === formula && file.cachedValue === record.cachedValue) edits.delete(key);
        else edits.set(key, record);
      }
      // Unsupported-function results never overwrite the cached display.
      if (calc.isCalcError(raw) && raw.code === '#NAME?') return;
      const value = displayValue(calc, raw);
      if (before.get(key) !== value) {
        const [row, col] = coords[index]!;
        updates.push({ rowId: row, col, value });
      }
    });
    return updates;
  };

  let mutationTail: Promise<unknown> = Promise.resolve();
  const serial = <T>(operation: () => Promise<T>): Promise<T> => {
    const result = mutationTail.catch(() => undefined).then(operation);
    mutationTail = result;
    return result;
  };
  const session = {
    getFormula: (bodyRow, col) => formulas.get(`${bodyRow}:${col}`),

    isCellLocked: (bodyRow, col) => {
      const key = `${bodyRow}:${col}`;
      return meta.dateLocked.has(key) || meta.masterLocked.has(key);
    },

    async commitFormula(bodyRow, col, formula) {
      if (disposed) return { ok: false, error: 'session disposed' };
      const key = `${bodyRow}:${col}`;
      // Undo hands back the file's own formula, which may use functions or
      // syntax this engine does not know.
      const isFileFormula = inFile.get(key)?.formula === formula;
      try {
        calc.parseFormula(formula);
      } catch (err: unknown) {
        // Our parser is only the gatekeeper for the in-house tier; an
        // injected backend may accept syntax it doesn't (structured refs,
        // LAMBDA forms) — let that engine judge the formula itself.
        if (!injectedEngine && !isFileFormula) {
          return {
            ok: false,
            error: err instanceof calc.CalcParseError ? err.message : 'invalid formula',
          };
        }
      }

      const address = toAddress(bodyRow, col);
      const previous = await engine.getCell(address);
      const before = await snapshotRegion();
      // The edited cell diffs like any other region formula cell once its
      // formula is registered; seed its "before" from the store-visible value.
      if (!before.has(key)) before.set(key, displayValue(calc, previous.value));

      engine.setCellFormula(address, formula);
      const result = await engine.evaluateAll();
      if (result.status === 'budget-exceeded') {
        // Revert: an interactive edit must not leave the engine half-dirty.
        if (previous.formula !== undefined) {
          engine.setCellFormula(address, previous.formula);
        } else if (previous.value === null || calc.isCalcError(previous.value)) {
          engine.clearCell(address);
        } else {
          engine.setCellValue(address, previous.value);
        }
        await engine.evaluateAll();
        return { ok: false, error: 'formula exceeds the calculation budget' };
      }

      formulas.set(key, formula);
      edits.set(key, { formula }); // diffAgainst fills in the result
      const updates = await diffAgainst(before);
      const selfRaw = (await engine.getCell(address)).value;
      if (calc.isCalcError(selfRaw) && selfRaw.code === '#NAME?') {
        // The engine can't evaluate it — honest error instead of a silent
        // wrong display; the formula itself may still be valid Excel. For the
        // file's own formula the stored result is the better answer.
        updates.push({
          rowId: bodyRow,
          col,
          value: isFileFormula ? fileValue(bodyRow, col) : '#NAME?',
        });
      }
      return { ok: true, updates };
    },

    async noteValueEdit(bodyRow, col, value) {
      if (disposed) return [];
      const key = `${bodyRow}:${col}`;
      formulas.delete(key);
      if (meta.formulas.has(key)) edits.set(key, { formula: null, value });
      else {
        edits.delete(key);
        putBack.set(key, value);
      }
      const before = await snapshotRegion();
      engine.setCellValue(toAddress(bodyRow, col), value);
      const result = await engine.evaluateAll();
      // Over budget: the engine may be part-stale, but the store's own value
      // is already right and cached dependents simply stay put.
      if (result.status === 'budget-exceeded') return [];
      return diffAgainst(before);
    },

    get dirtyCount() {
      return edits.size;
    },

    formulaEdits: () => new Map(edits),

    async discard() {
      const before = await snapshotRegion();
      const staleKeys = new Set(formulas.keys());
      formulas.clear();
      for (const [key, formula] of meta.formulas) formulas.set(key, formula);
      edits.clear();
      await engine.loadWorkbook(buildSeed(calc, meta));
      await engine.evaluateAll();
      // Union: cells that HELD an edited formula (now plain values again)
      // still need their display reverted.
      for (const key of formulas.keys()) staleKeys.add(key);
      const updates = await diffAgainst(before, staleKeys);
      edits.clear();
      return updates;
    },

    markSaved(snapshot = new Map(edits), baseline) {
      if (baseline) meta = baseline;
      for (const [key, record] of snapshot) {
        const live = formulas.get(key);
        if (isSameEdit(edits.get(key), record)) edits.delete(key);
        else if (!edits.has(key)) {
          // Undone during the save: the cell matches the file from before it.
          if (live !== undefined) edits.set(key, { ...inFile.get(key), formula: live });
          else edits.set(key, { formula: null, value: putBack.get(key) ?? null });
        }
        if (record.formula === null) inFile.delete(key);
        else inFile.set(key, record);
      }
      putBack.clear();
    },

    dispose() {
      disposed = true;
      engine.dispose();
    },
    flush: async () => {
      await mutationTail;
    },
  } satisfies XlsxFormulaSession;
  return {
    ...session,
    get dirtyCount() {
      return session.dirtyCount;
    },
    commitFormula: (...args) => serial(() => session.commitFormula(...args)),
    noteValueEdit: (...args) => serial(() => session.noteValueEdit(...args)),
    discard: () => serial(() => session.discard()),
  };
}
