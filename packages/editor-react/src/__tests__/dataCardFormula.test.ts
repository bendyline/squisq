/**
 * XLSX formula editing end-to-end at the data-card layer: ingest a
 * workbook carrying a formula, boot the calc-engine session, edit formulas
 * (recalc updates, validation errors, budget discipline), and save through
 * the in-place patcher — then re-ingest and see the new formula.
 */

import { describe, expect, it, vi } from 'vitest';
import { markdownDocToXlsx, patchXlsxCellValues } from '@bendyline/squisq-formats/xlsx';
import { parseMarkdown } from '@bendyline/squisq/markdown';
import { EditJournal } from '@bendyline/squisq-grid-react';
import { ingestSidecarBytes } from '../dataCard/ingestAdapters';
import { createXlsxFormulaSession } from '../dataCard/formulaSupport';
import { saveXlsxEdits } from '../dataCard/gridSave';
import { savingMediaProvider } from './savingMediaProvider';

/** Values workbook + one real formula cell (B4 = B2+B3, cached 350). */
async function workbookBytes(): Promise<ArrayBuffer> {
  const markdown = [
    '## Sales {[dataTable sheet=Sales anchor=A1]}',
    '',
    '| Region | Revenue |',
    '| --- | --- |',
    '| West | 100 |',
    '| East | 250 |',
    '| Total | 0 |',
  ].join('\n');
  const values = await markdownDocToXlsx(parseMarkdown(markdown));
  return patchXlsxCellValues(values, [
    { sheet: 'Sales', ref: 'B4', formula: 'B2+B3', cachedValue: 350 },
  ]);
}

describe('XLSX formula session', () => {
  it('ingests formulas, edits with live recalc, and saves through the patcher', async () => {
    const bytes = await workbookBytes();
    const ingested = await ingestSidecarBytes(bytes, 'xlsx', {});
    expect(ingested.xlsx).toBeDefined();
    // The imported formula rides the metadata (body row 2 = sheet row 4).
    expect(ingested.xlsx!.formulas.get('2:1')).toBe('B2+B3');

    const session = (await createXlsxFormulaSession(ingested.xlsx!))!;
    expect(session).not.toBeNull();
    expect(session.getFormula(2, 1)).toBe('B2+B3');
    expect(session.isCellLocked(2, 1)).toBe(false); // formulas edit now
    expect(session.dirtyCount).toBe(0);

    // Edit the formula: the update for the edited cell comes back.
    const commit = await session.commitFormula(2, 1, 'B2*B3');
    expect(commit.ok).toBe(true);
    expect(commit.updates).toContainEqual({ rowId: 2, col: 1, value: 25_000 });
    expect(session.getFormula(2, 1)).toBe('B2*B3');
    expect(session.dirtyCount).toBe(1);

    // A value edit feeds the engine AND returns the live dependent updates.
    const liveUpdates = await session.noteValueEdit(0, 1, 200);
    expect(liveUpdates).toContainEqual({ rowId: 2, col: 1, value: 200 * 250 });
    const recommit = await session.commitFormula(2, 1, 'SUM(B2:B3)');
    expect(recommit.ok).toBe(true);
    expect(recommit.updates).toContainEqual({ rowId: 2, col: 1, value: 450 });

    // Validation: a broken formula reports instead of committing.
    const bad = await session.commitFormula(2, 1, 'SUM(');
    expect(bad.ok).toBe(false);
    expect(bad.error).toBeTruthy();
    expect(session.getFormula(2, 1)).toBe('SUM(B2:B3)');

    // Save: value edit via the journal, formula via the session.
    const journal = new EditJournal();
    journal.commit([{ rowId: 0, col: 1, prev: 100, next: 200 }]);
    const provider = savingMediaProvider();
    const result = await saveXlsxEdits({
      path: 'r_files/data/book.xlsx',
      originalBytes: bytes,
      xlsx: ingested.xlsx!,
      journal,
      formulaEdits: session.formulaEdits(),
      mediaProvider: provider,
      container: null,
    });
    expect(result.ok).toBe(true);

    const reingested = await ingestSidecarBytes(provider.saved[0]!.bytes, 'xlsx', {});
    expect(reingested.xlsx!.formulas.get('2:1')).toBe('SUM(B2:B3)');
    expect(reingested.ingest.cells[0]![1]).toBe(200);
    expect(reingested.ingest.cells[2]![1]).toBe(450); // the saved cachedValue

    session.dispose();
  });

  it('discard reverts formulas and reports the display updates to undo', async () => {
    const bytes = await workbookBytes();
    const ingested = await ingestSidecarBytes(bytes, 'xlsx', {});
    const session = (await createXlsxFormulaSession(ingested.xlsx!))!;

    const commit = await session.commitFormula(2, 1, 'B2*B3');
    expect(commit.ok).toBe(true);
    expect(session.dirtyCount).toBe(1);

    const updates = await session.discard();
    expect(session.dirtyCount).toBe(0);
    expect(session.getFormula(2, 1)).toBe('B2+B3');
    expect(updates).toContainEqual({ rowId: 2, col: 1, value: 350 });
    session.dispose();
  });

  it('has nothing to save once undo gives a cell its own formula back', async () => {
    const bytes = await workbookBytes();
    const ingested = await ingestSidecarBytes(bytes, 'xlsx', {});
    const session = (await createXlsxFormulaSession(ingested.xlsx!))!;

    await session.noteValueEdit(2, 1, 5);
    expect(session.formulaEdits().get('2:1')).toEqual({ formula: null, value: 5 });
    const restored = await session.commitFormula(2, 1, 'B2+B3');
    expect(restored).toMatchObject({ ok: true, updates: [{ rowId: 2, col: 1, value: 350 }] });
    expect(session.dirtyCount).toBe(0);

    // The formula is live again, and its new result is saved with it.
    await session.noteValueEdit(0, 1, 111);
    expect(session.formulaEdits().get('2:1')).toEqual({ formula: 'B2+B3', cachedValue: 361 });
    await session.noteValueEdit(0, 1, 100);
    expect(session.dirtyCount).toBe(0);
    session.dispose();
  });

  it('restores a formula only the file understands, with the result the file holds', async () => {
    const bytes = await patchXlsxCellValues(await workbookBytes(), [
      { sheet: 'Sales', ref: 'B4', formula: 'NOSUCHFN(B2)', cachedValue: 42 },
    ]);
    const ingested = await ingestSidecarBytes(bytes, 'xlsx', {});
    const session = (await createXlsxFormulaSession(ingested.xlsx!))!;

    await session.noteValueEdit(2, 1, 5);
    const restored = await session.commitFormula(2, 1, 'NOSUCHFN(B2)');
    expect(restored).toEqual({ ok: true, updates: [{ rowId: 2, col: 1, value: 42 }] });
    expect(session.dirtyCount).toBe(0);
    session.dispose();
  });

  it('keeps an undo made while the replaced formula was being saved', async () => {
    const bytes = await workbookBytes();
    const ingested = await ingestSidecarBytes(bytes, 'xlsx', {});
    const session = (await createXlsxFormulaSession(ingested.xlsx!))!;

    await session.noteValueEdit(2, 1, 5);
    const saving = session.formulaEdits();
    await session.commitFormula(2, 1, 'B2+B3');
    session.markSaved(saving);
    // The file now holds the constant, so the formula is an edit again.
    expect(session.formulaEdits().get('2:1')).toEqual({ formula: 'B2+B3', cachedValue: 350 });
    session.dispose();
  });

  it('adding a formula to a plain value cell works and records for save', async () => {
    const bytes = await workbookBytes();
    const ingested = await ingestSidecarBytes(bytes, 'xlsx', {});
    const session = (await createXlsxFormulaSession(ingested.xlsx!))!;

    // "West"'s revenue becomes a formula.
    const commit = await session.commitFormula(0, 1, '40*5');
    expect(commit.ok).toBe(true);
    expect(commit.updates).toContainEqual({ rowId: 0, col: 1, value: 200 });
    expect(session.getFormula(0, 1)).toBe('40*5');
    // The dependent total recalculates too.
    expect(commit.updates).toContainEqual({ rowId: 2, col: 1, value: 450 });
    const record = session.formulaEdits().get('0:1')!;
    expect(record).toMatchObject({ formula: '40*5', cachedValue: 200 });
    session.dispose();
  });

  it('uses an injected engine factory, falling back to in-house on failure', async () => {
    const bytes = await workbookBytes();
    const ingested = await ingestSidecarBytes(bytes, 'xlsx', {});
    const { createInHouseEngine } = await import('@bendyline/squisq-calc');

    // Injected factory: same contract, provenance tracked.
    const configs: Parameters<typeof createInHouseEngine>[0][] = [];
    const session = (await createXlsxFormulaSession(ingested.xlsx!, {
      engineFactory: async (config) => {
        configs.push(config);
        return createInHouseEngine(config);
      },
    }))!;
    expect(configs).toMatchObject([{ date1904: false }]);
    const commit = await session.commitFormula(2, 1, 'B2*2');
    expect(commit.ok).toBe(true);
    expect(commit.updates).toContainEqual({ rowId: 2, col: 1, value: 200 });
    session.dispose();

    // A factory that cannot boot must not cost the user formula editing.
    const fallback = (await createXlsxFormulaSession(ingested.xlsx!, {
      engineFactory: async () => {
        throw new Error('wasm unavailable');
      },
    }))!;
    expect(fallback).not.toBeNull();
    const viaFallback = await fallback.commitFormula(2, 1, 'B2+B3');
    expect(viaFallback.ok).toBe(true);
    fallback.dispose();
  });

  it('an over-budget commit reverts the engine instead of leaving it half-dirty', async () => {
    const bytes = await workbookBytes();
    const ingested = await ingestSidecarBytes(bytes, 'xlsx', {});
    const { createInHouseEngine } = await import('@bendyline/squisq-calc');

    const engine = createInHouseEngine();
    const session = (await createXlsxFormulaSession(ingested.xlsx!, {
      engineFactory: async () => engine,
    }))!;

    // Only the commit's own evaluation runs out; the revert after it evaluates normally.
    vi.spyOn(engine, 'evaluateAll').mockResolvedValueOnce({
      status: 'budget-exceeded',
      evaluatedCells: 0,
      dirtyRemaining: [],
      workUnits: 0,
      elapsedMs: 0,
      cycleCells: [],
    });
    const commit = await session.commitFormula(2, 1, 'B2*B3');
    expect(commit.ok).toBe(false);
    expect(commit.error).toMatch(/budget/);
    // The session reverted: the original formula still stands and computes.
    expect(session.getFormula(2, 1)).toBe('B2+B3');
    expect(session.dirtyCount).toBe(0);
    const retry = await session.commitFormula(2, 1, 'B2*B3');
    expect(retry.ok).toBe(true);
    expect(retry.updates).toContainEqual({ rowId: 2, col: 1, value: 25_000 });
    session.dispose();
  });

  it('#NAME? shows honestly on the edited cell but never overwrites cached neighbors', async () => {
    const bytes = await workbookBytes();
    const ingested = await ingestSidecarBytes(bytes, 'xlsx', {});
    const session = (await createXlsxFormulaSession(ingested.xlsx!))!;

    const commit = await session.commitFormula(2, 1, 'NOSUCHFN(B2)');
    expect(commit.ok).toBe(true);
    expect(commit.updates).toContainEqual({ rowId: 2, col: 1, value: '#NAME?' });
    // Recorded for save WITHOUT a cachedValue (the engine has no result).
    expect(session.formulaEdits().get('2:1')).toEqual({ formula: 'NOSUCHFN(B2)' });

    // A later value edit must not push the #NAME? cell as a "dependent
    // update" over its display either.
    const liveUpdates = await session.noteValueEdit(0, 1, 500);
    expect(liveUpdates.find((u) => u.rowId === 2 && u.col === 1)).toBeUndefined();
    session.dispose();
  });

  it('a value patch aimed at a formula cell surfaces the patch refusal on save', async () => {
    const bytes = await workbookBytes();
    const ingested = await ingestSidecarBytes(bytes, 'xlsx', {});
    // Bypass the grid's lock: a raw journal value-edit on the formula cell
    // (body row 2, col 1 = sheet B4) must be refused by the patcher and
    // surface as an error result — all-or-nothing, nothing written.
    const journal = new EditJournal();
    journal.commit([{ rowId: 2, col: 1, prev: 350, next: 999 }]);
    const provider = savingMediaProvider();
    const result = await saveXlsxEdits({
      path: 'r_files/data/book.xlsx',
      originalBytes: bytes,
      xlsx: ingested.xlsx!,
      journal,
      formulaEdits: new Map(),
      mediaProvider: provider,
      container: null,
    });
    expect(result.ok).toBe(false);
    expect(result.error).toMatch(/formula/i);
    expect(provider.saved).toHaveLength(0);
  });
});
