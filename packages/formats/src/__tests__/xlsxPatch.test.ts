/**
 * patchXlsxCellValues guardrails.
 *
 * The patcher's whole promise is surgical scope: only the touched worksheet
 * parts (plus the workbook calc flag) change, everything else in the archive
 * survives byte-for-byte, and any cell it cannot patch honestly refuses the
 * WHOLE batch. These tests hold each clause:
 */

import JSZip from 'jszip';
import { describe, expect, it } from 'vitest';
import { stringifyMarkdown } from '@bendyline/squisq/markdown';
import { NS_R, NS_SML, REL_OFFICE_DOCUMENT } from '../ooxml/namespaces';
import { createPackage } from '../ooxml/writer';
import { xmlDeclaration } from '../ooxml/xmlUtils';
import { xlsxToMarkdownDoc, xlsxToCellGrids } from '../xlsx/import';
import { formatCellRef } from '../xlsx/cells';
import { patchXlsxCellValues, XlsxPatchRefusal } from '../xlsx/patch';

const REL_WORKSHEET =
  'http://schemas.openxmlformats.org/officeDocument/2006/relationships/worksheet';

const str = (ref: string, text: string) =>
  `<c r="${ref}" t="inlineStr"><is><t>${text}</t></is></c>`;

/**
 * Two sheets + styles + shared strings: a shared-formula column (master D5,
 * follower D6), a date-styled cell (E5, style 1 = builtin numFmt 14), a
 * shared-string cell (A6, t="s"), and a second sheet the patches never touch.
 */
async function buildFixture(): Promise<ArrayBuffer> {
  const pkg = createPackage();
  pkg.addPart(
    'xl/workbook.xml',
    `${xmlDeclaration()}<workbook xmlns="${NS_SML}" xmlns:r="${NS_R}"><sheets>` +
      `<sheet name="Sales" sheetId="1" r:id="rId1"/>` +
      `<sheet name="Notes" sheetId="2" r:id="rId2"/>` +
      `</sheets><definedNames/><extLst/></workbook>`,
    'application/xml',
  );
  pkg.addPart(
    'xl/styles.xml',
    `${xmlDeclaration()}<styleSheet xmlns="${NS_SML}">` +
      `<cellXfs count="2">` +
      `<xf numFmtId="0" fontId="0" fillId="0" borderId="0"/>` +
      `<xf numFmtId="14" fontId="0" fillId="0" borderId="0" applyNumberFormat="1"/>` +
      `</cellXfs></styleSheet>`,
    'application/xml',
  );
  pkg.addPart(
    'xl/sharedStrings.xml',
    `${xmlDeclaration()}<sst xmlns="${NS_SML}" count="1" uniqueCount="1">` +
      `<si><t>Pooled</t></si></sst>`,
    'application/xml',
  );
  pkg.addPart(
    'xl/worksheets/sheet1.xml',
    `${xmlDeclaration()}<worksheet xmlns="${NS_SML}"><sheetData>` +
      `<row r="4">${str('A4', 'Region')}${str('B4', 'Qty')}${str('C4', 'Price')}` +
      `${str('D4', 'Total')}${str('E4', 'Date')}</row>` +
      `<row r="5">${str('A5', 'North')}<c r="B5"><v>3</v></c><c r="C5"><v>10</v></c>` +
      `<c r="D5"><f t="shared" si="0" ref="D5:D6">B5*C5</f><v>30</v></c>` +
      `<c r="E5" s="1"><v>45000</v></c></row>` +
      `<row r="6"><c r="A6" t="s"><v>0</v></c><c r="B6"><v>2</v></c><c r="C6"><v>8</v></c>` +
      `<c r="D6"><f t="shared" si="0"/><v>16</v></c></row>` +
      `</sheetData></worksheet>`,
    'application/xml',
  );
  pkg.addPart(
    'xl/worksheets/sheet2.xml',
    `${xmlDeclaration()}<worksheet xmlns="${NS_SML}"><sheetData>` +
      `<row r="1">${str('A1', 'Topic')}${str('B1', 'Owner')}</row>` +
      `<row r="2">${str('A2', 'Pricing')}${str('B2', 'Dana')}</row>` +
      `</sheetData></worksheet>`,
    'application/xml',
  );
  pkg.addRelationship('xl/workbook.xml', {
    id: 'rId1',
    type: REL_WORKSHEET,
    target: 'worksheets/sheet1.xml',
  });
  pkg.addRelationship('xl/workbook.xml', {
    id: 'rId2',
    type: REL_WORKSHEET,
    target: 'worksheets/sheet2.xml',
  });
  pkg.addRelationship('', { id: 'rId1', type: REL_OFFICE_DOCUMENT, target: 'xl/workbook.xml' });
  return pkg.toArrayBuffer();
}

/** A one-sheet workbook ("S") around the given `<sheetData>` XML. */
async function buildSheet(
  sheetData: string,
  parts: { calcChain?: string } = {},
): Promise<ArrayBuffer> {
  const pkg = createPackage();
  pkg.addPart(
    'xl/workbook.xml',
    `${xmlDeclaration()}<workbook xmlns="${NS_SML}" xmlns:r="${NS_R}"><sheets>` +
      `<sheet name="S" sheetId="1" r:id="rId1"/></sheets></workbook>`,
    'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet.main+xml',
  );
  pkg.addPart(
    'xl/worksheets/sheet1.xml',
    `${xmlDeclaration()}<worksheet xmlns="${NS_SML}"><sheetData>${sheetData}</sheetData></worksheet>`,
    'application/vnd.openxmlformats-officedocument.spreadsheetml.worksheet+xml',
  );
  pkg.addRelationship('xl/workbook.xml', {
    id: 'rId1',
    type: REL_WORKSHEET,
    target: 'worksheets/sheet1.xml',
  });
  if (parts.calcChain) {
    pkg.addPart(
      'xl/calcChain.xml',
      `${xmlDeclaration()}<calcChain xmlns="${NS_SML}">${parts.calcChain}</calcChain>`,
      'application/vnd.openxmlformats-officedocument.spreadsheetml.calcChain+xml',
    );
    pkg.addRelationship('xl/workbook.xml', {
      id: 'rId2',
      type: 'http://schemas.openxmlformats.org/officeDocument/2006/relationships/calcChain',
      target: 'calcChain.xml',
    });
  }
  pkg.addRelationship('', { id: 'rId1', type: REL_OFFICE_DOCUMENT, target: 'xl/workbook.xml' });
  return pkg.toArrayBuffer();
}

async function refusalOf(
  bytes: ArrayBuffer,
  patch: Parameters<typeof patchXlsxCellValues>[1][number],
): Promise<XlsxPatchRefusal | null> {
  try {
    await patchXlsxCellValues(bytes, [patch]);
    return null;
  } catch (err: unknown) {
    if (err instanceof XlsxPatchRefusal) return err;
    throw err;
  }
}

async function memberText(bytes: ArrayBuffer, path: string): Promise<string | null> {
  const zip = await JSZip.loadAsync(bytes);
  const file = zip.file(path);
  return file ? file.async('text') : null;
}

function cellAt(grids: Awaited<ReturnType<typeof xlsxToCellGrids>>, row: number, col: number) {
  return grids.sheets[0]!.cells[row]?.[col];
}

describe('patchXlsxCellValues', () => {
  it('zero-patch output re-imports identically', async () => {
    const original = await buildFixture();
    const patched = await patchXlsxCellValues(original, []);
    expect(stringifyMarkdown(await xlsxToMarkdownDoc(patched))).toBe(
      stringifyMarkdown(await xlsxToMarkdownDoc(original)),
    );
    // No patches → no calc-flag rewrite either.
    expect(await memberText(patched, 'xl/workbook.xml')).toBe(
      await memberText(original, 'xl/workbook.xml'),
    );
  });

  it('rewrites only the touched worksheet; every other member is byte-identical', async () => {
    const original = await buildFixture();
    const patched = await patchXlsxCellValues(original, [{ sheet: 'Sales', ref: 'B5', value: 7 }]);

    const zipBefore = await JSZip.loadAsync(original);
    const zipAfter = await JSZip.loadAsync(patched);
    const pathsBefore = Object.keys(zipBefore.files).sort();
    expect(Object.keys(zipAfter.files).sort()).toEqual(pathsBefore);

    for (const path of pathsBefore) {
      if (zipBefore.files[path]!.dir) continue;
      if (path === 'xl/worksheets/sheet1.xml' || path === 'xl/workbook.xml') continue;
      const before = await zipBefore.file(path)!.async('uint8array');
      const after = await zipAfter.file(path)!.async('uint8array');
      expect(after, path).toEqual(before);
    }
  });

  it('patched values re-import with everything else unchanged', async () => {
    const original = await buildFixture();
    const patched = await patchXlsxCellValues(original, [
      { sheet: 'Sales', ref: 'B5', value: 7 },
      { sheet: 'Sales', ref: 'A5', value: 'Northwest' },
    ]);
    const grids = await xlsxToCellGrids(patched);

    expect(cellAt(grids, 4, 1)?.value).toBe(7);
    expect(cellAt(grids, 4, 1)?.kind).toBe('number');
    expect(cellAt(grids, 4, 0)?.value).toBe('Northwest');
    // Neighbors untouched: the formula column still carries master + follower.
    expect(cellAt(grids, 4, 3)?.formula).toBe('B5*C5');
    expect(cellAt(grids, 5, 3)?.formula).toBe('B6*C6');
    expect(cellAt(grids, 5, 0)?.value).toBe('Pooled');
  });

  it('writes booleans, clears with null, and creates missing rows/cells', async () => {
    const original = await buildFixture();
    const patched = await patchXlsxCellValues(original, [
      { sheet: 'Sales', ref: 'C6', value: true },
      { sheet: 'Sales', ref: 'B6', value: null },
      // F5 has no <c>; row 9 has no <row> — both must be created in place.
      { sheet: 'Sales', ref: 'F5', value: 42 },
      { sheet: 'Sales', ref: 'A9', value: 'appended' },
      // Row 2 goes before row 4, and A2 before C2.
      { sheet: 'Sales', ref: 'C2', value: 'late' },
      { sheet: 'Sales', ref: 'A2', value: 'early' },
    ]);
    const grids = await xlsxToCellGrids(patched);

    expect(cellAt(grids, 5, 2)?.kind).toBe('bool');
    expect(cellAt(grids, 5, 2)?.value).toBe(true);
    expect(cellAt(grids, 5, 1)?.kind).toBe('empty');
    expect(cellAt(grids, 4, 5)?.value).toBe(42);
    expect(cellAt(grids, 8, 0)?.value).toBe('appended');
    // Created rows and cells keep the sheet sorted.
    const sheetXml = (await memberText(patched, 'xl/worksheets/sheet1.xml'))!;
    const refs = (pattern: RegExp) => [...sheetXml.matchAll(pattern)].map((m) => m[1]);
    expect(refs(/<row r="(\d+)"/g)).toEqual(['2', '4', '5', '6', '9']);
    expect(refs(/<c r="([A-Z]+2)"/g)).toEqual(['A2', 'C2']);
  });

  it('replaces a shared-string cell with an inline string, leaving the sst alone', async () => {
    const original = await buildFixture();
    const patched = await patchXlsxCellValues(original, [
      { sheet: 'Sales', ref: 'A6', value: 'Rewritten' },
    ]);
    const grids = await xlsxToCellGrids(patched);
    expect(cellAt(grids, 5, 0)?.value).toBe('Rewritten');
    // sst member untouched (orphaned entries are legal).
    expect(await memberText(patched, 'xl/sharedStrings.xml')).toBe(
      await memberText(original, 'xl/sharedStrings.xml'),
    );
  });

  it('sets fullCalcOnLoad after a real patch, in CT_Workbook sequence', async () => {
    const original = await buildFixture();
    const patched = await patchXlsxCellValues(original, [{ sheet: 'Sales', ref: 'B5', value: 9 }]);
    const grids = await xlsxToCellGrids(patched);
    expect(grids.fullCalcOnLoad).toBe(true);
    const wb = (await memberText(patched, 'xl/workbook.xml'))!;
    const order = [...wb.matchAll(/<(sheets|definedNames|calcPr|extLst)\b/g)].map((m) => m[1]);
    expect(order).toEqual(['sheets', 'definedNames', 'calcPr', 'extLst']);
  });

  it('refuses formula cells, shared followers, date-styled cells, and bad addresses', async () => {
    const original = await buildFixture();
    const refuse = async (patch: Parameters<typeof patchXlsxCellValues>[1][number]) => {
      try {
        await patchXlsxCellValues(original, [patch]);
      } catch (err: unknown) {
        expect(err).toBeInstanceOf(XlsxPatchRefusal);
        return (err as XlsxPatchRefusal).code;
      }
      throw new Error('expected a refusal');
    };

    expect(await refuse({ sheet: 'Sales', ref: 'D5', value: 1 })).toBe('formula-cell');
    expect(await refuse({ sheet: 'Sales', ref: 'D6', value: 1 })).toBe('shared-formula-follower');
    expect(await refuse({ sheet: 'Sales', ref: 'E5', value: 45001 })).toBe(
      'date-value-unsupported',
    );
    expect(await refuse({ sheet: 'Missing', ref: 'A1', value: 1 })).toBe('sheet-missing');
    expect(await refuse({ sheet: 'Sales', ref: 'not-a-ref', value: 1 })).toBe('cell-ref-invalid');
    expect(await refuse({ sheet: 'Sales', ref: 'B5', value: Number.NaN })).toBe(
      'number-not-finite',
    );
  });

  it('is all-or-nothing: one refused patch blocks the valid ones beside it', async () => {
    const original = await buildFixture();
    await expect(
      patchXlsxCellValues(original, [
        { sheet: 'Sales', ref: 'B5', value: 7 },
        { sheet: 'Sales', ref: 'D5', value: 1 },
      ]),
    ).rejects.toBeInstanceOf(XlsxPatchRefusal);
  });

  it('writes formulas with cached values — the grid formula-edit save path', async () => {
    const original = await buildFixture();
    const patched = await patchXlsxCellValues(original, [
      { sheet: 'Sales', ref: 'B6', formula: 'B5*10', cachedValue: 30 },
      { sheet: 'Sales', ref: 'C6', formula: 'A5&"!"', cachedValue: 'North!' },
    ]);
    const grids = await xlsxToCellGrids(patched);
    expect(cellAt(grids, 5, 1)?.formula).toBe('B5*10');
    expect(cellAt(grids, 5, 1)?.value).toBe(30);
    expect(cellAt(grids, 5, 2)?.formula).toBe('A5&"!"');
    expect(cellAt(grids, 5, 2)?.value).toBe('North!');
    // The calc flag tells Excel not to trust those caches.
    expect((await memberText(patched, 'xl/workbook.xml'))!).toContain('fullCalcOnLoad');
  });

  it('replaces a plain formula and a shared FOLLOWER, refusing the shared MASTER', async () => {
    const original = await buildFixture();
    // Follower D6 leaves its share group; master D5 keeps its own formula.
    const patched = await patchXlsxCellValues(original, [
      { sheet: 'Sales', ref: 'D6', formula: 'B6*C6*2', cachedValue: 32 },
    ]);
    const grids = await xlsxToCellGrids(patched);
    expect(cellAt(grids, 5, 3)?.formula).toBe('B6*C6*2');
    expect(cellAt(grids, 4, 3)?.formula).toBe('B5*C5'); // master untouched

    const refusal = await patchXlsxCellValues(original, [
      { sheet: 'Sales', ref: 'D5', formula: 'B5*C5*2' },
    ]).then(
      () => null,
      (err: unknown) => err,
    );
    expect(refusal).toBeInstanceOf(XlsxPatchRefusal);
    expect((refusal as XlsxPatchRefusal).code).toBe('shared-formula-master');
  });

  it('drops the calculation chain only when it stops matching the cells', async () => {
    const original = await buildSheet(
      '<row r="1"><c r="A1"><f>1+1</f><v>2</v></c><c r="B1"><f>A1*2</f><v>4</v></c><c r="C1"><v>3</v></c>' +
        '<c r="D1"><f t="array" ref="D1">SUM(A1:C1*2)</f><v>18</v></c></row>',
      { calcChain: '<c r="B1" i="1"/><c r="A1"/><c r="D1" a="1"/>' },
    );
    // Excel refuses a file whose chain lists a cell without a formula, or an
    // array where the cell holds a plain formula.
    for (const patch of [
      { ref: 'A1', value: 5, removeFormula: true },
      { ref: 'D1', formula: 'A1+1', cachedValue: 3 },
    ]) {
      const patched = await patchXlsxCellValues(original, [{ sheet: 'S', ...patch }]);
      expect(await memberText(patched, 'xl/calcChain.xml')).toBeNull();
      expect(await memberText(patched, 'xl/_rels/workbook.xml.rels')).not.toContain('calcChain');
      expect(await memberText(patched, '[Content_Types].xml')).not.toContain('calcChain');
      expect(cellAt(await xlsxToCellGrids(patched), 0, 1)?.formula).toBe('A1*2');
    }

    const kept = await patchXlsxCellValues(original, [
      { sheet: 'S', ref: 'C1', value: 9 },
      { sheet: 'S', ref: 'B1', formula: 'A1*3', cachedValue: 6 },
    ]);
    for (const path of ['xl/calcChain.xml', 'xl/_rels/workbook.xml.rels', '[Content_Types].xml']) {
      expect(await memberText(kept, path), path).toBe(await memberText(original, path));
    }
  });

  it('refuses to change part of an array formula', async () => {
    const original = await buildSheet(
      '<row r="1"><c r="A1"><f t="array" ref="A1:A2">B1:B2*2</f><v>2</v></c><c r="B1"><v>1</v></c></row>' +
        '<row r="2"><c r="A2"><v>4</v></c><c r="B2"><v>2</v></c>' +
        '<c r="C2"><f t="array" ref="C2">SUM(B1:B2*2)</f><v>6</v></c></row>',
    );
    for (const patch of [
      { ref: 'A2', value: 99 },
      { ref: 'A2', formula: '1+1' },
      { ref: 'A1', value: 99, removeFormula: true },
      { ref: 'A1', formula: 'B1*2' },
    ]) {
      const refusal = await refusalOf(original, { sheet: 'S', ...patch });
      expect(refusal?.code, JSON.stringify(patch)).toBe('formula-cell');
      expect(refusal?.message).toContain('array formula in A1');
    }
    // An array formula that fills only its own cell can be replaced.
    const patched = await patchXlsxCellValues(original, [
      { sheet: 'S', ref: 'C2', value: 7, removeFormula: true },
    ]);
    expect(cellAt(await xlsxToCellGrids(patched), 1, 2)?.value).toBe(7);
  });

  it('marks on import exactly the array and data table cells it refuses', async () => {
    // Column B: an array formula with its followers written out, one of them
    // blank. Column C: one whose followers the writer left out. D3:E4: a data
    // table. E2: an array formula of a single cell, which may be replaced.
    // F5: a data table of a single cell, which shows no formula to replace.
    const bytes = await buildSheet(
      `<row r="1">${['A', 'B', 'C', 'D', 'E'].map((c) => str(`${c}1`, `h${c}`)).join('')}</row>` +
        '<row r="2"><c r="A2"><v>1</v></c><c r="B2"><f t="array" ref="B2:B4">A2:A4*2</f><v>2</v></c>' +
        '<c r="C2"><f t="array" ref="C2:C4">A2:A4*3</f><v>3</v></c>' +
        '<c r="E2"><f t="array" ref="E2">SUM(A2:A4*2)</f><v>12</v></c></row>' +
        '<row r="3"><c r="A3"><v>2</v></c><c r="B3"><v>4</v></c>' +
        '<c r="D3"><f t="dataTable" ref="D3:E4" dt2D="1" dtr="1" r1="A2" r2="A3"/><v>5</v></c>' +
        '<c r="E3"><v>6</v></c></row>' +
        '<row r="4"><c r="A4"><v>3</v></c><c r="B4" t="str"><v></v></c></row>' +
        '<row r="5"><c r="A5"><v>4</v></c>' +
        '<c r="F5"><f t="dataTable" ref="F5" dt2D="0" dtr="0" r1="A2"/><v>7</v></c></row>',
    );
    const grids = await xlsxToCellGrids(bytes);
    const marked: string[] = [];
    const refused: string[] = [];
    for (let row = 0; row < 5; row++) {
      for (let col = 0; col < 6; col++) {
        const ref = formatCellRef(row, col);
        const cell = cellAt(grids, row, col);
        if (cell?.inArrayRange) marked.push(ref);
        // What the grid sends for the cell: it knows only the formulas it was given.
        const patch = { sheet: 'S', ref, value: 99, removeFormula: cell?.formula !== undefined };
        if (await refusalOf(bytes, patch)) refused.push(ref);
      }
    }
    expect(marked).toEqual(['B2', 'C2', 'B3', 'C3', 'D3', 'E3', 'B4', 'C4', 'D4', 'E4', 'F5']);
    expect(marked).toEqual(refused);
    expect(cellAt(grids, 2, 2)).toEqual({ text: '', kind: 'empty', inArrayRange: true });
    expect(cellAt(grids, 2, 1)).toEqual({
      text: '4',
      kind: 'number',
      value: 4,
      inArrayRange: true,
    });
  });

  it('does not let an array range make a sheet larger', async () => {
    const rows = (f: string) =>
      `<row r="1">${str('A1', 'Name')}${str('B1', 'Sum')}</row>` +
      `<row r="2">${str('A2', 'x')}<c r="B2">${f}<v>1</v></c></row><row r="3">${str('A3', 'y')}</row>`;
    const whole = await buildSheet(rows('<f t="array" ref="A1:XFD1048576">D1:D9*2</f>'));
    const plain = await buildSheet(rows('<f>D1:D9*2</f>'));
    const cells = (await xlsxToCellGrids(whole)).sheets[0]!.cells;
    expect(cells.map((row) => row.length)).toEqual([2, 2, 2]);
    expect(cells.flat().every((cell) => cell.inArrayRange)).toBe(true);
    expect(stringifyMarkdown(await xlsxToMarkdownDoc(whole))).toBe(
      stringifyMarkdown(await xlsxToMarkdownDoc(plain)),
    );
  });

  it('writes a new result under an unchanged shared or array formula', async () => {
    const original = await buildFixture();
    const patched = await patchXlsxCellValues(original, [
      { sheet: 'Sales', ref: 'B5', value: 4 },
      { sheet: 'Sales', ref: 'D5', formula: 'B5*C5', cachedValue: 40 },
    ]);
    const grids = await xlsxToCellGrids(patched);
    expect(cellAt(grids, 4, 3)).toMatchObject({ formula: 'B5*C5', value: 40 });
    expect(cellAt(grids, 5, 3)?.formula).toBe('B6*C6'); // the follower still has its master

    const array = await patchXlsxCellValues(
      await buildSheet(
        '<row r="1"><c r="A1"><f t="array" ref="A1:A2">B1:B2*2</f><v>2</v></c><c r="B1"><v>1</v></c></row>',
      ),
      [{ sheet: 'S', ref: 'A1', formula: 'B1:B2*2', cachedValue: 10 }],
    );
    expect(await memberText(array, 'xl/worksheets/sheet1.xml')).toContain(
      '<c r="A1"><f t="array" ref="A1:A2">B1:B2*2</f><v>10</v></c>',
    );
  });

  it('finds rows and cells that carry no r attribute by position', async () => {
    const original = await buildSheet(
      '<row><c t="inlineStr"><is><t>bolt</t></is></c><c><v>3</v></c><c><f>B1*2</f><v>6</v></c></row>' +
        '<row r="2"><c><v>10</v></c><c><v>20</v></c></row>',
    );
    const patched = await patchXlsxCellValues(original, [
      { sheet: 'S', ref: 'B1', value: 9 },
      { sheet: 'S', ref: 'D1', value: 'new' },
      { sheet: 'S', ref: 'A2', value: 11 },
    ]);
    const { cells } = (await xlsxToCellGrids(patched)).sheets[0]!;
    expect(cells.map((row) => row.map((cell) => cell.value))).toEqual([
      ['bolt', 9, 6, 'new'],
      [11, 20],
    ]);
    const xml = (await memberText(patched, 'xl/worksheets/sheet1.xml'))!;
    expect(xml.match(/<row/g)).toHaveLength(2);
    expect(xml.match(/<c[ >]/g)).toHaveLength(6);
    expect((await refusalOf(original, { sheet: 'S', ref: 'C1', value: 1 }))?.code).toBe(
      'formula-cell',
    );
  });

  it('writes only characters XML can hold', async () => {
    const original = await buildFixture();
    const patched = await patchXlsxCellValues(original, [
      { sheet: 'Sales', ref: 'A5', value: 'one\u000btwo\u0001\ud800 \u{1F9F1}' },
      { sheet: 'Sales', ref: 'B5', formula: '"a\u0002"', cachedValue: 'a\u0002' },
    ]);
    const grids = await xlsxToCellGrids(patched);
    expect(cellAt(grids, 4, 0)?.value).toBe('one\ntwo \u{1F9F1}');
    expect(cellAt(grids, 4, 1)).toMatchObject({ formula: '"a"', value: 'a' });
  });

  it('refuses a patch carrying both value and formula, or neither', async () => {
    const original = await buildFixture();
    for (const bad of [
      { sheet: 'Sales', ref: 'B5' },
      { sheet: 'Sales', ref: 'B5', value: 1, formula: 'A1' },
      { sheet: 'Sales', ref: 'B5', formula: '   ' },
    ]) {
      const refusal = await patchXlsxCellValues(original, [bad]).then(
        () => null,
        (err: unknown) => err,
      );
      expect(refusal).toBeInstanceOf(XlsxPatchRefusal);
      expect((refusal as XlsxPatchRefusal).code).toBe('patch-invalid');
    }
  });

  it('clearing a date-styled cell is allowed and keeps the style', async () => {
    const original = await buildFixture();
    const patched = await patchXlsxCellValues(original, [
      { sheet: 'Sales', ref: 'E5', value: null },
    ]);
    const grids = await xlsxToCellGrids(patched);
    expect(cellAt(grids, 4, 4)?.kind).toBe('empty');
    expect(await memberText(patched, 'xl/worksheets/sheet1.xml')).toContain('r="E5" s="1"');
  });
});
