/**
 * IronCalc adapter behind the CalcEngine contract, against the REAL wasm
 * (a devDependency here; an optional peer for consumers). Node cannot
 * fetch `file:` URLs, so the wasm bytes are read off disk and passed
 * through the adapter's `wasmSource` option — exactly what a Node host
 * must do.
 */

import { readFileSync } from 'node:fs';
import { createRequire } from 'node:module';
import { beforeAll, describe, expect, it } from 'vitest';
import { isCalcError } from '../errors.js';
import type { CalcCellSeed, CalcEngine } from '../types.js';
import {
  createIronCalcEngine,
  isIronCalcAvailable,
  type IronCalcEngineOptions,
} from '../ironcalc/adapter.js';

const require = createRequire(import.meta.url);

function wasmBytes(): Uint8Array {
  const jsPath = require.resolve('@ironcalc/wasm');
  return readFileSync(jsPath.replace(/wasm\.js$/, 'wasm_bg.wasm'));
}

/** An engine holding one sheet `S`. */
async function engineWith(
  cells: (CalcCellSeed | null)[][],
  options: IronCalcEngineOptions = {},
): Promise<CalcEngine> {
  const created = await createIronCalcEngine({ wasmSource: wasmBytes(), ...options });
  await created.loadWorkbook({ sheets: [{ name: 'S', cells }] });
  return created;
}

const at = (row: number, col: number) => ({ sheet: 'S', row, col });

let engine: CalcEngine;
/** Created in the same tick as `engine`, as two data cards in one document do. */
let sibling: CalcEngine;

beforeAll(async () => {
  expect(await isIronCalcAvailable()).toBe(true);
  [sibling, engine] = await Promise.all([
    engineWith([[{ value: 1000 }, { formula: 'A1+1' }]]),
    createIronCalcEngine({ wasmSource: wasmBytes() }),
  ]);
  await engine.loadWorkbook({
    sheets: [
      {
        name: 'Data',
        cells: [
          [{ value: 10 }, { value: 'alpha' }, { formula: 'A1*2' }],
          [{ value: 20 }, { value: '123' }, { formula: 'SUM(A1:A2)' }],
          [{ value: true }, { value: '=danger' }, { formula: 'B1&"!"' }],
          [null, null, { formula: '1/0' }],
        ],
      },
      {
        name: 'Q3 Notes',
        cells: [[{ formula: "Data!A1+'Q3 Notes'!B1" }, { value: 5 }]],
      },
    ],
    // IronCalc defined names must be sheet-qualified absolute REFERENCES
    // (constants/expressions are refused — see the adapter's note).
    definedNames: { FirstAmount: 'Data!$A$1' },
  });
});

describe('IronCalc adapter', () => {
  it('loads, evaluates, and reads typed values back', async () => {
    const cellC1 = { sheet: 'Data', row: 0, col: 2 };
    expect((await engine.getCell(cellC1)).staleness).toBe('neverEvaluated');
    const result = await engine.evaluateAll();
    expect(result.status).toBe('complete');
    expect(result.evaluatedCells).toBe(5);

    expect(await engine.getCell(cellC1)).toMatchObject({
      value: 20,
      staleness: 'current',
      formula: 'A1*2',
    });
    expect((await engine.getCell({ sheet: 'Data', row: 1, col: 2 })).value).toBe(30);
    expect((await engine.getCell({ sheet: 'Data', row: 2, col: 2 })).value).toBe('alpha!');
    expect((await engine.getCell({ sheet: 'Q3 Notes', row: 0, col: 0 })).value).toBe(15);
  });

  it('preserves seeded value types: numeric strings and =text stay text', async () => {
    expect((await engine.getCell({ sheet: 'Data', row: 1, col: 1 })).value).toBe('123');
    expect((await engine.getCell({ sheet: 'Data', row: 2, col: 1 })).value).toBe('=danger');
    expect((await engine.getCell({ sheet: 'Data', row: 2, col: 0 })).value).toBe(true);
    expect((await engine.getCell({ sheet: 'Data', row: 3, col: 0 })).value).toBeNull();
  });

  it('maps engine errors into the branded error space', async () => {
    const value = (await engine.getCell({ sheet: 'Data', row: 3, col: 2 })).value;
    expect(isCalcError(value) && value.code === '#DIV/0!').toBe(true);
  });

  it('recomputes after edits, with staleness tracked adapter-side', async () => {
    engine.setCellValue({ sheet: 'Data', row: 0, col: 0 }, 100);
    expect((await engine.getCell({ sheet: 'Data', row: 0, col: 2 })).staleness).toBe('dirty');
    const result = await engine.evaluateAll();
    expect(result.status).toBe('complete');
    expect((await engine.getCell({ sheet: 'Data', row: 0, col: 2 })).value).toBe(200);
    expect((await engine.getCell({ sheet: 'Data', row: 1, col: 2 })).value).toBe(120);
    // Restore for the other tests.
    engine.setCellValue({ sheet: 'Data', row: 0, col: 0 }, 10);
    await engine.evaluateAll();
  });

  it('supports formula edits and reference-shaped defined names', async () => {
    engine.setCellFormula({ sheet: 'Data', row: 3, col: 0 }, 'FirstAmount*0.25');
    await engine.evaluateAll();
    expect((await engine.getCell({ sheet: 'Data', row: 3, col: 0 })).value).toBeCloseTo(2.5);
    engine.clearCell({ sheet: 'Data', row: 3, col: 0 });
    await engine.evaluateAll();
    expect((await engine.getCell({ sheet: 'Data', row: 3, col: 0 })).value).toBeNull();
  });

  it('enforces the pre-flight work budget without starting the wasm call', async () => {
    engine.setCellValue({ sheet: 'Data', row: 0, col: 0 }, 11);
    const refused = await engine.evaluateAll({ maxWorkUnits: 1 });
    expect(refused.status).toBe('budget-exceeded');
    expect(refused.evaluatedCells).toBe(0);
    expect(refused.dirtyRemaining.length).toBeGreaterThan(1);
    // Dirty cells are still dirty; a real budget then completes the batch.
    const finished = await engine.evaluateAll();
    expect(finished.status).toBe('complete');
    expect((await engine.getCell({ sheet: 'Data', row: 0, col: 2 })).value).toBe(22);
    engine.setCellValue({ sheet: 'Data', row: 0, col: 0 }, 10);
    await engine.evaluateAll();
  });

  it('evaluates one-off formulas via the scratch cell', async () => {
    expect(await engine.evaluateFormula('SUM(Data!A1:A2)+1')).toBe(31);
    expect(await engine.evaluateFormula('Data!B1&"?"')).toBe('alpha?');
    const bad = await engine.evaluateFormula('NOSUCHFN(1)');
    expect(isCalcError(bad) && bad.code === '#NAME?').toBe(true);
  });

  it('answers graph queries from the parser (IronCalc has no graph API)', async () => {
    const precedents = await engine.precedentsOf({ sheet: 'Data', row: 1, col: 2 });
    expect(precedents).toEqual([{ sheet: 'Data', startRow: 0, startCol: 0, endRow: 1, endCol: 0 }]);
    const dependents = await engine.dependentsOf({ sheet: 'Data', row: 0, col: 0 });
    expect(dependents).toContainEqual({ sheet: 'Data', row: 0, col: 2 });
    expect(dependents).toContainEqual({ sheet: 'Data', row: 1, col: 2 });
    expect(dependents).toContainEqual({ sheet: 'Q3 Notes', row: 0, col: 0 });
  });

  it('keeps the workbooks of engines created at the same time apart', async () => {
    await engine.evaluateAll();
    await sibling.evaluateAll();
    expect((await sibling.getCell(at(0, 1))).value).toBe(1001);
    expect((await engine.getCell({ sheet: 'Data', row: 0, col: 2 })).value).toBe(20);
  });

  it('only stores input until evaluateAll runs', async () => {
    const model = await engineWith([[{ value: 10 }, { formula: 'A1*2' }]]);
    expect(await model.getCell(at(0, 1))).toMatchObject({
      value: null,
      staleness: 'neverEvaluated',
    });
    await model.evaluateAll();
    model.setCellValue(at(0, 0), 11);
    expect((await model.evaluateAll({ maxWorkUnits: 0 })).status).toBe('budget-exceeded');
    expect(await model.getCell(at(0, 1))).toMatchObject({ value: 20, staleness: 'dirty' });
    await model.evaluateAll();
    expect((await model.getCell(at(0, 1))).value).toBe(22);
  });

  it.each([
    ['DATE(2024,3,5)', 45356],
    ['DATE(2024,3,1)-DATE(2024,2,1)', 29],
    ['PMT(0.05,12,1000)', -112.825410020815],
    ['1/7', 0.142857142857143],
    ['123456789000+12', 123456789012],
    ['1.23456E-7*1', 1.23456e-7],
    ['1E+300*1', 1e300],
    ['999999999999999', 999999999999999],
    ['1-1E-15', 0.999999999999999],
    ['1-1', 0],
  ])('reads %s back as the number itself, not its display text', async (formula, expected) => {
    const model = await engineWith([[{ formula }]]);
    await model.evaluateAll();
    expect((await model.getCell(at(0, 0))).value).toBe(expected);
  });

  it('returns a stored number exactly as it was seeded or set', async () => {
    const model = await engineWith([[{ value: 1 / 3 }, { value: 123456789012 }]]);
    model.setCellValue(at(0, 2), Number.MAX_VALUE);
    const states = await model.getCells([at(0, 0), at(0, 1), at(0, 2)]);
    expect(states.map((state) => state.value)).toEqual([1 / 3, 123456789012, Number.MAX_VALUE]);
  });

  it('reads numbers as numbers in a cell that held a date formula', async () => {
    const model = await engineWith([[{ value: 10 }, { formula: 'DATE(2024,3,5)' }]]);
    await model.evaluateAll();
    model.setCellFormula(at(0, 1), 'A1*2');
    await model.evaluateAll();
    expect((await model.getCell(at(0, 1))).value).toBe(20);
    model.setCellValue(at(0, 1), 7);
    expect((await model.getCell(at(0, 1))).value).toBe(7);
    expect(await model.evaluateFormula('DATE(2024,3,5)')).toBe(45356);
    expect(await model.evaluateFormula('1+1')).toBe(2);
  });

  it('refuses the workbooks it would calculate wrongly', async () => {
    await expect(engineWith([[]], { date1904: true })).rejects.toThrow(/1904/);
    const model = await createIronCalcEngine({ wasmSource: wasmBytes() });
    await expect(model.loadWorkbook({ date1904: true, sheets: [] })).rejects.toThrow(/1904/);
    await expect(engineWith([[]], { locale: 'de' })).rejects.toThrow(/locale/);
  });

  it('has no 1900-02-29, and says so', async () => {
    expect(await engine.evaluateFormula('DAY(60)')).toBe(28);
    expect(engine.capabilities.leapYear1900Bug).toBe(false);
  });

  it('tells the cells of a spilled result apart', async () => {
    const model = await engineWith([[{ formula: 'SEQUENCE(2)/3' }], [], [{ formula: '1+1' }]]);
    await model.evaluateAll();
    const states = await model.getCells([at(0, 0), at(1, 0), at(2, 0), at(3, 0)]);
    expect(states.map((state) => state.spillRole)).toEqual(['anchor', 'member', 'none', 'none']);
    expect(states[1]!.value).toBeCloseTo(2 / 3, 12);
  });

  it('recomputes volatile formulas in every batch', async () => {
    const model = await engineWith([
      [{ formula: 'RAND()' }, { formula: 'A1' }, { formula: '"RAND()"' }],
    ]);
    await model.evaluateAll();
    const before = await model.getCells([at(0, 0), at(0, 1), at(0, 2)]);
    expect(before.map((state) => state.volatile)).toEqual([true, false, false]);
    await model.evaluateAll();
    const after = await model.getCells([at(0, 0), at(0, 1)]);
    expect(after[0]!.value).not.toBe(before[0]!.value);
    expect(after[1]!.value).toBe(after[0]!.value);
  });

  it('reports a cycle only for a circular reference', async () => {
    const empty = await engineWith([[{ value: 1 }, { formula: 'FILTER(A1:A1,A1:A1>100)' }]]);
    expect(await empty.evaluateAll()).toMatchObject({ status: 'complete', cycleCells: [] });
    const circular = await engineWith([[{ formula: 'B1' }, { formula: 'A1' }]]);
    expect(await circular.evaluateAll()).toMatchObject({
      status: 'cycle-error',
      cycleCells: [at(0, 0), at(0, 1)],
    });
  });

  it('evaluates a one-off formula as if it stood in the context cell', async () => {
    const model = await engineWith([3, 4, 5, 6].map((value) => [{ value }]));
    expect(await model.evaluateFormula('ROW()*100+column( )', at(4, 1))).toBe(502);
    expect(await model.evaluateFormula('"ROW()"', at(4, 1))).toBe('ROW()');
    expect(await model.evaluateFormula('A1:A4*2')).toBe(6);
    expect(await model.evaluateFormula('SEQUENCE(3)')).toBe(1);
    expect(await model.evaluateFormula('SUM(A:A)')).toBe(18);
  });
});
