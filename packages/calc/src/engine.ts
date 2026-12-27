/**
 * The in-house engine tier: `createInHouseEngine()`.
 *
 * Evaluation is BATCH, never per-cell request/response (per-cell feeding
 * measured ~10× overhead): `evaluateAll` walks the
 * dirty set with an EXPLICIT-STACK topological DFS — no JS recursion, so a
 * 100k-row running-total chain cannot blow the call stack — and the
 * interpreter then reads only already-settled values.
 *
 * Structural choices worth knowing:
 *  - Precedent lookup memoizes by DISTINCT rect: real INDEX/MATCH sheets
 *    have thousands of formulas referencing the SAME whole-column ranges,
 *    so the expensive rect→formula-cells scan runs once per rect, not once
 *    per formula.
 *  - Dynamic references (OFFSET/INDIRECT results) are not in the static
 *    graph; those functions are volatile, so their cells recompute every
 *    batch and read whatever is currently stored — the standard trade.
 *  - Cycles: under `cyclePolicy: 'error'` every cell on a cycle becomes
 *    `#CALC!` and the batch reports `cycle-error`; under `'iterate'` the
 *    engine runs Gauss-Seidel passes until `iterateMaxChange`/
 *    `iterateMaxIterations` (Excel defaults 0.001 / 100).
 *  - A budget stop is honest: `dirtyRemaining` lists what did not settle,
 *    and already-settled cells keep their fresh values.
 */

import { visitExpr, type Expr } from './ast.js';
import { CALC_ERROR, NAME_ERROR } from './errors.js';
import {
  BudgetExceededSignal,
  BudgetTracker,
  evaluateExpr,
  toScalar,
  type CalcFunctionDef,
  type EvalContext,
} from './evaluate.js';
import { buildFunctionRegistry, volatileFunctionNames } from './functions/registry.js';
import { CalcParseError } from './lexer.js';
import { collectReferences, parseFormula } from './parser.js';
import { DependencyIndex, dependencyComponents } from './dependencyGraph.js';
import type {
  CalcBudgets,
  CalcCellAddress,
  CalcCellState,
  CalcEngine,
  CalcEngineCapabilities,
  CalcEngineConfig,
  CalcEvaluationResult,
  CalcRangeAddress,
  CalcScalar,
  CalcValue,
  CalcWorkbookSeed,
} from './types.js';
import {
  SheetData,
  WorkbookData,
  packKey,
  unpackCol,
  unpackRow,
  workbookFromSeed,
  type CellSlot,
} from './workbook.js';

const DEFAULT_ITERATE_MAX_ITERATIONS = 100;
const DEFAULT_ITERATE_MAX_CHANGE = 0.001;

interface FormulaEdge {
  range: CalcRangeAddress;
  /** Owning formula cell. */
  sheetLower: string;
  key: number;
}

const cellId = (sheetLower: string, key: number): string => `${sheetLower}\u0000${key}`;

function rectContains(range: CalcRangeAddress, row: number, col: number): boolean {
  return (
    row >= range.startRow && row <= range.endRow && col >= range.startCol && col <= range.endCol
  );
}

function callsAny(expr: Expr, test: (name: string) => boolean): boolean {
  let found = false;
  visitExpr(expr, (node) => {
    if (node.type === 'call') found ||= test(node.name);
  });
  return found;
}

class InHouseEngine implements CalcEngine {
  readonly capabilities: CalcEngineCapabilities;

  private workbook = new WorkbookData();
  private readonly functions: Map<string, CalcFunctionDef>;
  private readonly config: CalcEngineConfig;
  private readonly now: () => Date;
  private edges: FormulaEdge[] = [];
  private dependencyIndex: DependencyIndex<FormulaEdge> | null = null;
  private allFormulasDirty = false;
  private readonly parseCache = new Map<string, Expr | null>();
  private disposed = false;

  constructor(config: CalcEngineConfig = {}) {
    this.config = config;
    this.now = config.now ?? (() => new Date());
    this.functions = buildFunctionRegistry();
    this.capabilities = {
      functions: [...this.functions.keys()].sort(),
      dynamicArrays: false,
      iterativeCalc: true,
      externalRefs: false,
      leapYear1900Bug: true,
      volatileFunctions: volatileFunctionNames(this.functions),
    };
  }

  // ── Loading + mutation ─────────────────────────────────────────────

  async loadWorkbook(seed: CalcWorkbookSeed): Promise<void> {
    this.assertLive();
    this.workbook = workbookFromSeed(seed);
    if (this.config.date1904 !== undefined) this.workbook.date1904 = this.config.date1904;
    this.edges = [];
    this.dependencyIndex = null;
    this.allFormulasDirty = false;
    for (const { sheet, row, col, slot } of this.workbook.allCells()) {
      if (slot.formula !== undefined) this.attachFormula(sheet, row, col, slot);
    }
  }

  setCellValue(address: CalcCellAddress, value: CalcScalar | null): void {
    this.assertLive();
    const sheet = this.workbook.ensureSheet(address.sheet);
    const existing = sheet.get(address.row, address.col);
    if (existing?.formula !== undefined) this.detachFormula(sheet, address.row, address.col);
    sheet.set(address.row, address.col, {
      value,
      staleness: 'current',
      volatile: false,
    });
    this.markDependentsDirty(sheet.name, address.row, address.col);
  }

  setCellFormula(address: CalcCellAddress, formula: string): void {
    this.assertLive();
    const sheet = this.workbook.ensureSheet(address.sheet);
    const existing = sheet.get(address.row, address.col);
    if (existing?.formula !== undefined) this.detachFormula(sheet, address.row, address.col);
    const slot: CellSlot = {
      value: existing?.value ?? null,
      formula,
      staleness: 'neverEvaluated',
      volatile: false,
    };
    sheet.set(address.row, address.col, slot);
    this.attachFormula(sheet, address.row, address.col, slot);
    this.markDependentsDirty(sheet.name, address.row, address.col);
  }

  clearCell(address: CalcCellAddress): void {
    this.assertLive();
    const sheet = this.workbook.sheet(address.sheet);
    if (!sheet) return;
    if (sheet.get(address.row, address.col)?.formula !== undefined) {
      this.detachFormula(sheet, address.row, address.col);
    }
    sheet.delete(address.row, address.col);
    this.markDependentsDirty(sheet.name, address.row, address.col);
  }

  async getCell(address: CalcCellAddress): Promise<CalcCellState> {
    return this.getCellSync(address);
  }

  async getCells(addresses: readonly CalcCellAddress[]): Promise<CalcCellState[]> {
    return addresses.map((address) => this.getCellSync(address));
  }

  private getCellSync(address: CalcCellAddress): CalcCellState {
    this.assertLive();
    const slot = this.workbook.sheet(address.sheet)?.get(address.row, address.col);
    if (!slot) {
      return { value: null, staleness: 'current', spillRole: 'none', volatile: false };
    }
    const state: CalcCellState = {
      value: slot.value,
      staleness:
        this.allFormulasDirty && slot.formula !== undefined && slot.staleness === 'current'
          ? 'dirty'
          : slot.staleness,
      spillRole: 'none',
      volatile: slot.volatile,
    };
    if (slot.formula !== undefined) state.formula = slot.formula;
    return state;
  }

  // ── Formula bookkeeping ────────────────────────────────────────────

  private parse(source: string): Expr | null {
    let cached = this.parseCache.get(source);
    if (cached === undefined) {
      try {
        cached = parseFormula(source);
      } catch (err: unknown) {
        if (!(err instanceof CalcParseError)) throw err;
        cached = null;
      }
      if (this.parseCache.size > 50_000) this.parseCache.clear();
      this.parseCache.set(source, cached);
    }
    return cached;
  }

  private attachFormula(sheet: SheetData, row: number, col: number, slot: CellSlot): void {
    const ast = this.parse(slot.formula!);
    if (!ast) {
      slot.parseFailed = true;
      return;
    }
    slot.ast = ast;
    const { ranges, names } = collectReferences(ast, sheet.name);
    const seenNames = new Set<string>();
    let volatile = this.astIsVolatile(ast);
    for (let i = 0; i < names.length; i++) {
      const name = names[i]!;
      if (seenNames.has(name.toLowerCase())) continue;
      seenNames.add(name.toLowerCase());
      const source = this.workbook.definedNames.get(name.toLowerCase());
      if (source) {
        const nameAst = this.parse(source);
        if (nameAst) {
          const refs = collectReferences(nameAst, sheet.name);
          ranges.push(...refs.ranges);
          names.push(...refs.names);
          volatile ||= this.astIsVolatile(nameAst);
        }
      }
    }
    slot.refs = ranges;
    slot.volatile = volatile;
    slot.subtotal = callsAny(ast, (name) => name === 'SUBTOTAL' || name === 'AGGREGATE');
    this.dependencyIndex = null;
    const sheetLower = sheet.name.toLowerCase();
    const key = packKey(row, col);
    for (const range of ranges) {
      this.edges.push({ range, sheetLower, key });
    }
  }

  private detachFormula(sheet: SheetData, row: number, col: number): void {
    this.dependencyIndex = null;
    const sheetLower = sheet.name.toLowerCase();
    const key = packKey(row, col);
    this.edges = this.edges.filter((edge) => !(edge.sheetLower === sheetLower && edge.key === key));
  }

  private astIsVolatile(expr: Expr): boolean {
    return callsAny(expr, (name) => this.functions.get(name)?.volatile === true);
  }

  /** Transitively mark formulas reading (sheet,row,col) dirty. */
  private markDependentsDirty(sheetName: string, row: number, col: number): void {
    if (this.allFormulasDirty) return;
    const budget = new BudgetTracker(this.config.budgets);
    try {
      if (!this.dependencyIndex) budget.charge(this.edges.length);
      this.dependencyIndex ??= new DependencyIndex(this.edges);
      const dirtied = new Set<string>();
      const queue: { sheetLower: string; row: number; col: number }[] = [
        { sheetLower: sheetName.toLowerCase(), row, col },
      ];

      while (queue.length > 0) {
        const at = queue.pop()!;
        for (const edge of this.dependencyIndex.at(at.sheetLower, at.row, at.col, () =>
          budget.charge(1),
        )) {
          // The edge's RANGE names the referenced sheet; the edge's owner may
          // live anywhere.
          const id = cellId(edge.sheetLower, edge.key);
          if (dirtied.has(id)) continue;
          dirtied.add(id);
          const depSheet = this.workbook.sheet(edge.sheetLower);
          const depRow = unpackRow(edge.key);
          const depCol = unpackCol(edge.key);
          const slot = depSheet?.get(depRow, depCol);
          if (slot && slot.formula !== undefined && slot.staleness === 'current') {
            slot.staleness = 'dirty';
          }
          if (depSheet) queue.push({ sheetLower: edge.sheetLower, row: depRow, col: depCol });
        }
      }
    } catch (error: unknown) {
      if (!(error instanceof BudgetExceededSignal)) throw error;
      // Mutation has a synchronous contract. Defer the remaining graph work
      // to the budgeted evaluation and conservatively expose every formula
      // as stale, without walking the workbook on this mutation path.
      this.allFormulasDirty = true;
    }
  }

  // ── Evaluation ─────────────────────────────────────────────────────

  private buildContext(
    budget: BudgetTracker,
    sheetName: string,
    row: number,
    col: number,
  ): EvalContext {
    const ctx: EvalContext = {
      workbook: this.workbook,
      currentSheet: sheetName,
      currentRow: row,
      currentCol: col,
      budget,
      date1904: this.workbook.date1904,
      now: this.now,
      functions: this.functions,
      readCell: (sheet, r, c) => sheet.get(r, c)?.value ?? null,
      definedName: (name) => this.workbook.definedNames.get(name.toLowerCase()),
      parseSubFormula: (source) => this.parse(source),
      evaluate: (expr) => evaluateExpr(expr, ctx),
    };
    return ctx;
  }

  private evaluateSlot(
    sheet: SheetData,
    row: number,
    col: number,
    slot: CellSlot,
    budget: BudgetTracker,
  ): CalcValue {
    if (slot.parseFailed || !slot.ast) return NAME_ERROR;
    const ctx = this.buildContext(budget, sheet.name, row, col);
    return this.evaluateTop(slot.ast, ctx);
  }

  /** A whole formula's value. */
  private evaluateTop(ast: Expr, ctx: EvalContext): CalcValue {
    try {
      // A formula whose RESULT dereferences an empty cell displays 0 in
      // Excel (`=D7` with D7 blank is 0, not blank) — the conversion happens
      // only here at the top level, so inner blank semantics (ISBLANK,
      // comparisons against "") are untouched.
      return toScalar(evaluateExpr(ast, ctx), ctx) ?? 0;
    } catch (err: unknown) {
      // Nested deeper than the stack: this cell fails, not the whole batch.
      if (err instanceof RangeError) return CALC_ERROR;
      throw err;
    }
  }

  async evaluateAll(budgets?: CalcBudgets): Promise<CalcEvaluationResult> {
    this.assertLive();
    const budget = new BudgetTracker(budgets ?? this.config.budgets);
    const cycleCells: CalcCellAddress[] = [];
    let evaluatedCells = 0;

    // Volatile cells recompute every batch.
    const targets: { sheet: SheetData; row: number; col: number; slot: CellSlot }[] = [];
    for (const entry of this.workbook.allCells()) {
      if (entry.slot.formula === undefined) continue;
      if (entry.slot.volatile && entry.slot.staleness === 'current') {
        entry.slot.staleness = 'dirty';
        this.markDependentsDirty(entry.sheet.name, entry.row, entry.col);
      }
    }
    for (const entry of this.workbook.allCells()) {
      if (entry.slot.formula === undefined) continue;
      if (this.allFormulasDirty && entry.slot.staleness === 'current')
        entry.slot.staleness = 'dirty';
      if (entry.slot.staleness !== 'current') targets.push(entry);
    }
    this.allFormulasDirty = false;

    // Memoized rect → precedent formula cells (the INDEX/MATCH sheets
    // reference the same columns thousands of times).
    const rectCache = new Map<string, { sheet: SheetData; row: number; col: number }[]>();
    const precedentFormulaCells = (
      range: CalcRangeAddress,
    ): { sheet: SheetData; row: number; col: number }[] => {
      const sheet = this.workbook.sheet(range.sheet);
      if (!sheet) return [];
      const clampedEndRow = Math.min(range.endRow, sheet.maxRow);
      const clampedEndCol = Math.min(range.endCol, sheet.maxCol);
      const cacheKey = `${range.sheet.toLowerCase()}:${range.startRow},${range.startCol},${clampedEndRow},${clampedEndCol}`;
      const cached = rectCache.get(cacheKey);
      if (cached) return cached;
      const out: { sheet: SheetData; row: number; col: number }[] = [];
      const area = (clampedEndRow - range.startRow + 1) * (clampedEndCol - range.startCol + 1);
      budget.charge(Math.max(0, Math.min(area, sheet.cells.size)));
      if (area <= sheet.cells.size) {
        for (let r = range.startRow; r <= clampedEndRow; r++) {
          for (let c = range.startCol; c <= clampedEndCol; c++) {
            if (sheet.get(r, c)?.formula !== undefined) out.push({ sheet, row: r, col: c });
          }
        }
      } else {
        for (const [key, slot] of sheet.cells) {
          if (slot.formula === undefined) continue;
          const r = unpackRow(key);
          const c = unpackCol(key);
          if (rectContains(range, r, c)) out.push({ sheet, row: r, col: c });
        }
      }
      rectCache.set(cacheKey, out);
      return out;
    };

    try {
      const components = dependencyComponents(
        targets,
        (node) => cellId(node.sheet.name.toLowerCase(), packKey(node.row, node.col)),
        (node) =>
          (node.slot.refs ?? []).flatMap((range) =>
            precedentFormulaCells(range).flatMap((precedent) => {
              const slot = precedent.sheet.get(precedent.row, precedent.col)!;
              return slot.staleness === 'current' ? [] : [{ ...precedent, slot }];
            }),
          ),
        () => budget.charge(1),
      );
      for (const component of components) {
        if (component.cyclic) {
          const addresses = component.members.map(({ sheet, row, col }) => ({
            sheet: sheet.name,
            row,
            col,
          }));
          cycleCells.push(...addresses);
          // Settle each cycle BEFORE any downstream formula can read it.
          this.settleCycles(addresses, budget);
          evaluatedCells += addresses.length;
        } else {
          const { sheet, row, col, slot } = component.members[0]!;
          slot.value = this.evaluateSlot(sheet, row, col, slot, budget);
          slot.staleness = 'current';
          evaluatedCells++;
        }
      }
    } catch (err: unknown) {
      if (err instanceof BudgetExceededSignal) {
        const dirtyRemaining: CalcCellAddress[] = [];
        for (const { sheet, row, col, slot } of this.workbook.allCells()) {
          if (slot.formula !== undefined && slot.staleness !== 'current') {
            dirtyRemaining.push({ sheet: sheet.name, row, col });
          }
        }
        return {
          status: 'budget-exceeded',
          evaluatedCells,
          workUnits: budget.workUnits,
          elapsedMs: budget.elapsedMs,
          dirtyRemaining,
          cycleCells: dedupeAddresses(cycleCells),
        };
      }
      throw err;
    }

    return {
      status:
        cycleCells.length > 0 && (this.config.cyclePolicy ?? 'error') === 'error'
          ? 'cycle-error'
          : 'complete',
      evaluatedCells,
      workUnits: budget.workUnits,
      elapsedMs: budget.elapsedMs,
      dirtyRemaining: [],
      cycleCells: dedupeAddresses(cycleCells),
    };
  }

  /** Resolve cycle members per policy: #CALC! error, or iterate to a fixpoint. */
  private settleCycles(cycleCells: CalcCellAddress[], budget: BudgetTracker): void {
    const policy = this.config.cyclePolicy ?? 'error';
    const members = dedupeAddresses(cycleCells);

    if (policy === 'error') {
      for (const address of members) {
        const slot = this.workbook.sheet(address.sheet)?.get(address.row, address.col);
        if (slot) {
          slot.value = CALC_ERROR;
          slot.staleness = 'current';
        }
      }
      return;
    }

    const maxIterations = this.config.iterateMaxIterations ?? DEFAULT_ITERATE_MAX_ITERATIONS;
    const maxChange = this.config.iterateMaxChange ?? DEFAULT_ITERATE_MAX_CHANGE;
    // Cycle members start from 0, Excel's convention for uncalculated
    // circular cells; Gauss-Seidel passes then converge in place.
    for (const address of members) {
      const slot = this.workbook.sheet(address.sheet)?.get(address.row, address.col);
      if (slot && typeof slot.value !== 'number') slot.value = 0;
    }
    for (let iteration = 0; iteration < maxIterations; iteration++) {
      let biggestChange = 0;
      for (const address of members) {
        const sheet = this.workbook.sheet(address.sheet);
        const slot = sheet?.get(address.row, address.col);
        if (!sheet || !slot || slot.formula === undefined) continue;
        const previous = slot.value;
        const next = this.evaluateSlot(sheet, address.row, address.col, slot, budget);
        slot.value = next;
        if (typeof previous === 'number' && typeof next === 'number') {
          biggestChange = Math.max(biggestChange, Math.abs(next - previous));
        } else if (previous !== next) {
          biggestChange = Number.POSITIVE_INFINITY;
        }
      }
      if (biggestChange <= maxChange) break;
    }
    for (const address of members) {
      const slot = this.workbook.sheet(address.sheet)?.get(address.row, address.col);
      if (slot) slot.staleness = 'current';
    }
  }

  async evaluateFormula(formula: string, context?: CalcCellAddress): Promise<CalcValue> {
    this.assertLive();
    let ast: Expr | null;
    try {
      ast = parseFormula(formula);
    } catch (err: unknown) {
      if (err instanceof CalcParseError) return NAME_ERROR;
      throw err;
    }
    const sheetName = context?.sheet ?? this.workbook.firstSheetName();
    const budget = new BudgetTracker(this.config.budgets);
    const ctx = this.buildContext(budget, sheetName, context?.row ?? 0, context?.col ?? 0);
    try {
      return this.evaluateTop(ast, ctx);
    } catch (err: unknown) {
      if (err instanceof BudgetExceededSignal) return CALC_ERROR;
      throw err;
    }
  }

  // ── Graph queries ──────────────────────────────────────────────────

  async precedentsOf(address: CalcCellAddress): Promise<CalcRangeAddress[]> {
    this.assertLive();
    const slot = this.workbook.sheet(address.sheet)?.get(address.row, address.col);
    return slot?.refs ? [...slot.refs] : [];
  }

  async dependentsOf(address: CalcCellAddress): Promise<CalcCellAddress[]> {
    this.assertLive();
    const sheetLower = address.sheet.toLowerCase();
    const out: CalcCellAddress[] = [];
    const seen = new Set<string>();
    this.dependencyIndex ??= new DependencyIndex(this.edges);
    for (const edge of this.dependencyIndex.at(sheetLower, address.row, address.col)) {
      const id = cellId(edge.sheetLower, edge.key);
      if (seen.has(id)) continue;
      seen.add(id);
      const sheet = this.workbook.sheet(edge.sheetLower);
      if (!sheet) continue;
      out.push({ sheet: sheet.name, row: unpackRow(edge.key), col: unpackCol(edge.key) });
    }
    return out;
  }

  dispose(): void {
    this.disposed = true;
    this.edges = [];
    this.dependencyIndex = null;
    this.parseCache.clear();
    this.workbook = new WorkbookData();
  }

  private assertLive(): void {
    if (this.disposed) throw new Error('CalcEngine used after dispose()');
  }
}

function dedupeAddresses(addresses: CalcCellAddress[]): CalcCellAddress[] {
  const seen = new Set<string>();
  const out: CalcCellAddress[] = [];
  for (const address of addresses) {
    const id = `${address.sheet.toLowerCase()}!${address.row},${address.col}`;
    if (seen.has(id)) continue;
    seen.add(id);
    out.push(address);
  }
  return out;
}

/** Create the pure-TS in-house engine tier. */
export function createInHouseEngine(config: CalcEngineConfig = {}): CalcEngine {
  return new InHouseEngine(config);
}
