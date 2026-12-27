/**
 * Coverage sweep across the function families the primary semantics suite
 * doesn't reach — every family's remaining functions get behavior + error
 * cases here.
 */

import { beforeAll, describe, expect, it } from 'vitest';
import { createInHouseEngine } from '../engine.js';
import { isCalcError } from '../errors.js';
import type { CalcEngine, CalcScalar, CalcValue } from '../types.js';

let engine: CalcEngine;

beforeAll(async () => {
  engine = createInHouseEngine({ now: () => new Date(2026, 8, 2, 9, 30, 45) });
  await engine.loadWorkbook({
    sheets: [
      {
        name: 'D',
        cells: [
          // A            B             C
          [{ value: 4 }, { value: 'Ann' }, { value: 2 }, { value: 16 }],
          [{ value: 9 }, { value: 'bob' }, { value: 4 }, { value: 8 }],
          [{ value: 16 }, { value: 'Cy' }, { value: 8 }, { value: 4 }],
          [{ value: 25 }, { value: '' }, { value: 16 }],
        ],
      },
    ],
  });
});

const evalF = (formula: string): Promise<CalcValue> =>
  engine.evaluateFormula(formula, { sheet: 'D', row: 0, col: 9 });
const errCode = (value: CalcValue): string | null => (isCalcError(value) ? value.code : null);

describe('info family', () => {
  it('type observers', async () => {
    expect(await evalF('=ISTEXT(B1)')).toBe(true);
    expect(await evalF('=ISTEXT(A1)')).toBe(false);
    expect(await evalF('=ISNONTEXT(A1)')).toBe(true);
    expect(await evalF('=ISLOGICAL(TRUE)')).toBe(true);
    expect(await evalF('=ISLOGICAL(1)')).toBe(false);
  });

  it('error observers distinguish #N/A from the rest', async () => {
    expect(await evalF('=ISERR(1/0)')).toBe(true);
    expect(await evalF('=ISERR(#N/A)')).toBe(false);
    expect(await evalF('=ISERROR(#N/A)')).toBe(true);
    expect(errCode(await evalF('=NA()'))).toBe('#N/A');
  });

  it('parity checks coerce, and reject non-numbers as #VALUE!', async () => {
    expect(await evalF('=ISEVEN(4.9)')).toBe(true); // truncates first
    expect(await evalF('=ISODD(-3)')).toBe(true);
    expect(errCode(await evalF('=ISEVEN("x")'))).toBe('#VALUE!');
  });

  it('N and T convert by type', async () => {
    expect(await evalF('=N(TRUE)')).toBe(1);
    expect(await evalF('=N("text")')).toBe(0);
    expect(await evalF('=T(B1)')).toBe('Ann');
    expect(await evalF('=T(A1)')).toBe('');
  });
});

describe('text family', () => {
  it('CONCAT walks ranges where CONCATENATE takes scalars', async () => {
    expect(await evalF('=CONCAT(B1:B3)')).toBe('AnnbobCy');
    expect(await evalF('=CONCAT(B1:B3,"-",A1)')).toBe('AnnbobCy-4');
  });

  it('TEXTJOIN honors the delimiter and empty handling', async () => {
    expect(await evalF('=TEXTJOIN(",",TRUE,B1:B4)')).toBe('Ann,bob,Cy');
    expect(await evalF('=TEXTJOIN("|",FALSE,B1:B4)')).toBe('Ann|bob|Cy|');
  });

  it('PROPER, REPT, EXACT, CHAR, CODE', async () => {
    expect(await evalF('=PROPER("hello world-two")')).toBe('Hello World-Two');
    expect(await evalF('=REPT("ab",3)')).toBe('ababab');
    expect(errCode(await evalF('=REPT("x",40000)'))).toBe('#VALUE!'); // 32,767-char cap
    expect(await evalF('=EXACT("Ann",B1)')).toBe(true);
    expect(await evalF('=EXACT("ann",B1)')).toBe(false); // EXACT is the case-sensitive one
    expect(await evalF('=CHAR(65)')).toBe('A');
    expect(errCode(await evalF('=CHAR(0)'))).toBe('#VALUE!');
    expect(await evalF('=CODE("A")')).toBe(65);
    expect(errCode(await evalF('=CODE("")'))).toBe('#VALUE!');
  });

  it('REPLACE and VALUE', async () => {
    expect(await evalF('=REPLACE("squisq",3,2,"UI")')).toBe('sqUIsq');
    expect(errCode(await evalF('=REPLACE("x",0,1,"y")'))).toBe('#VALUE!');
    expect(await evalF('=VALUE(" 20% ")')).toBe(0.2);
    expect(errCode(await evalF('=VALUE("abc")'))).toBe('#VALUE!');
    expect(errCode(await evalF('=VALUE(TRUE)'))).toBe('#VALUE!');
  });

  it('slicing defaults and bounds', async () => {
    expect(await evalF('=LEFT("abc")')).toBe('a'); // count defaults to 1
    expect(await evalF('=RIGHT("abc")')).toBe('c');
    expect(await evalF('=RIGHT("abc",0)')).toBe('');
    expect(errCode(await evalF('=MID("abc",0,1)'))).toBe('#VALUE!');
    expect(errCode(await evalF('=FIND("a","abc",9)'))).toBe('#VALUE!'); // start past end
  });
});

describe('math + aggregates', () => {
  it('PRODUCT, MEDIAN, and the deviation family', async () => {
    expect(await evalF('=PRODUCT(C1:C3)')).toBe(64);
    expect(await evalF('=MEDIAN(A1:A3)')).toBe(9);
    expect(await evalF('=MEDIAN(A1:A4)')).toBe(12.5); // even count averages
    expect(await evalF('=VAR(C1:C3)')).toBeCloseTo(9.3333, 3);
    expect(await evalF('=VARP(C1:C3)')).toBeCloseTo(6.2222, 3);
    expect(await evalF('=STDEV(C1:C3)')).toBeCloseTo(Math.sqrt(9.3333), 3);
    expect(await evalF('=STDEV.P(C1:C3)')).toBeCloseTo(Math.sqrt(6.2222), 3);
    expect(errCode(await evalF('=VAR(A1)'))).toBe('#DIV/0!'); // sample needs n≥2
  });

  it('SUMPRODUCT multiplies pairwise and rejects shape mismatches', async () => {
    expect(await evalF('=SUMPRODUCT(A1:A3,C1:C3)')).toBe(4 * 2 + 9 * 4 + 16 * 8);
    expect(errCode(await evalF('=SUMPRODUCT(A1:A3,C1:C2)'))).toBe('#VALUE!');
  });

  it('CEILING/FLOOR follow the Excel sign rules', async () => {
    expect(await evalF('=CEILING(6.1,2)')).toBe(8);
    expect(await evalF('=FLOOR(6.9,2)')).toBe(6);
    expect(await evalF('=CEILING(-6.1,-2)')).toBe(-8);
    expect(errCode(await evalF('=CEILING(6.1,-2)'))).toBe('#NUM!'); // mixed signs refuse
    expect(await evalF('=CEILING(5,0)')).toBe(0);
    expect(errCode(await evalF('=FLOOR(5,0)'))).toBe('#DIV/0!');
  });

  it('log/root domain errors and friends', async () => {
    expect(await evalF('=SQRT(A3)')).toBe(4);
    expect(errCode(await evalF('=SQRT(-1)'))).toBe('#NUM!');
    expect(await evalF('=LN(EXP(2))')).toBeCloseTo(2);
    expect(errCode(await evalF('=LN(0)'))).toBe('#NUM!');
    expect(await evalF('=LOG10(1000)')).toBeCloseTo(3);
    expect(await evalF('=LOG(8,2)')).toBeCloseTo(3);
    expect(errCode(await evalF('=LOG(8,1)'))).toBe('#NUM!');
    expect(await evalF('=SIGN(-9)')).toBe(-1);
    expect(await evalF('=INT(-1.5)')).toBe(-2); // floor, not truncation
    expect(await evalF('=TRUNC(-1.57,1)')).toBe(-1.5);
    expect(errCode(await evalF('=POWER(-1,0.5)'))).toBe('#NUM!');
    expect(errCode(await evalF('=MOD(5,0)'))).toBe('#DIV/0!');
    expect(await evalF('=PI()')).toBeCloseTo(Math.PI);
  });

  it('RAND/RANDBETWEEN stay in range and are marked volatile', async () => {
    const r = await evalF('=RAND()');
    expect(typeof r === 'number' && r >= 0 && r < 1).toBe(true);
    const rb = await evalF('=RANDBETWEEN(5,7)');
    expect(typeof rb === 'number' && rb >= 5 && rb <= 7 && Number.isInteger(rb)).toBe(true);
    expect(errCode(await evalF('=RANDBETWEEN(7,5)'))).toBe('#NUM!');
    expect(engine.capabilities.volatileFunctions).toContain('RAND');
  });

  it('AVERAGEIF with a separate average range', async () => {
    expect(await evalF('=AVERAGEIF(A1:A3,">5",C1:C3)')).toBe(6); // rows 2,3 → (4+8)/2
    expect(errCode(await evalF('=AVERAGEIF(A1:A3,">99")'))).toBe('#DIV/0!');
  });

  it('SUBTOTAL codes across the table', async () => {
    expect(await evalF('=SUBTOTAL(4,A1:A4)')).toBe(25);
    expect(await evalF('=SUBTOTAL(5,A1:A4)')).toBe(4);
    expect(await evalF('=SUBTOTAL(6,C1:C3)')).toBe(64);
    expect(await evalF('=SUBTOTAL(7,C1:C3)')).toBeCloseTo(Math.sqrt(9.3333), 3);
    expect(await evalF('=SUBTOTAL(10,C1:C3)')).toBeCloseTo(9.3333, 3);
    expect(await evalF('=SUBTOTAL(111,C1:C3)')).toBeCloseTo(6.2222, 3);
    expect(errCode(await evalF('=SUBTOTAL(0,A1:A2)'))).toBe('#VALUE!');
  });

  it('MAXIFS/MINIFS with no match return 0', async () => {
    expect(await evalF('=MAXIFS(A1:A3,B1:B3,"zzz")')).toBe(0);
    expect(await evalF('=MINIFS(A1:A3,B1:B3,"zzz")')).toBe(0);
  });
});

describe('logical family', () => {
  it('IFS picks the first true branch, else #N/A', async () => {
    expect(await evalF('=IFS(FALSE,1,TRUE,2,TRUE,3)')).toBe(2);
    expect(errCode(await evalF('=IFS(FALSE,1)'))).toBe('#N/A');
  });

  it('NOT, XOR, and constant functions', async () => {
    expect(await evalF('=NOT(0)')).toBe(true);
    expect(await evalF('=XOR(TRUE,TRUE,TRUE)')).toBe(true);
    expect(await evalF('=XOR(TRUE,TRUE)')).toBe(false);
    expect(await evalF('=TRUE()')).toBe(true);
    expect(await evalF('=FALSE()')).toBe(false);
  });

  it('errors propagate through AND/OR/IF conditions', async () => {
    expect(errCode(await evalF('=AND(TRUE,1/0)'))).toBe('#DIV/0!');
    expect(errCode(await evalF('=OR(FALSE,#REF!)'))).toBe('#REF!');
    expect(errCode(await evalF('=IF(1/0,1,2)'))).toBe('#DIV/0!');
  });
});

describe('lookup extras', () => {
  it('HLOOKUP mirrors VLOOKUP along rows', async () => {
    // The FIRST ROW is the lookup vector: [4, 'Ann', 2].
    expect(await evalF('=HLOOKUP(4,A1:C2,2,FALSE)')).toBe(9);
    expect(await evalF('=HLOOKUP(3,A1:C2,2)')).toBe(4); // approx: last ≤ 3 is col C
    expect(errCode(await evalF('=HLOOKUP(9,A1:C2,2,FALSE)'))).toBe('#N/A');
    expect(errCode(await evalF('=HLOOKUP(4,A1:C2,3,FALSE)'))).toBe('#REF!');
  });

  it('LOOKUP maps through the result vector', async () => {
    expect(await evalF('=LOOKUP(9,A1:A3,B1:B3)')).toBe('bob');
    expect(await evalF('=LOOKUP(20,A1:A3)')).toBe(16);
    expect(errCode(await evalF('=LOOKUP(1,A1:A3)'))).toBe('#N/A');
  });

  it('CHOOSE bounds and OFFSET/INDIRECT failure modes', async () => {
    expect(errCode(await evalF('=CHOOSE(0,"a")'))).toBe('#VALUE!');
    expect(errCode(await evalF('=CHOOSE(5,"a","b")'))).toBe('#VALUE!');
    expect(errCode(await evalF('=OFFSET(A1,-1,0)'))).toBe('#REF!');
    expect(errCode(await evalF('=OFFSET(A1,0,0,0,1)'))).toBe('#REF!');
    expect(errCode(await evalF('=INDIRECT("B2",FALSE)'))).toBe('#REF!'); // R1C1 unsupported
    expect(errCode(await evalF('=INDIRECT("SUM(1)")'))).toBe('#REF!'); // not a reference
  });

  it('array literals are aggregate-only — range positions refuse them', async () => {
    // Aggregates walk array nodes; range-typed args (MATCH, VLOOKUP…) need
    // real references. Pinned as the CURRENT contract (zero corpus usage);
    // an ArrayView would lift it if that ever changes.
    expect(await evalF('=SUM({1,2;3,4})')).toBe(10);
    expect(errCode(await evalF('=MATCH(9,{16;8;4},-1)'))).toBe('#VALUE!');
  });

  it('MATCH -1 walks descending data', async () => {
    // D holds descending 16,8,4: the smallest value ≥ 9 is 16, position 1.
    expect(await evalF('=MATCH(9,D1:D3,-1)')).toBe(1);
    expect(await evalF('=MATCH(4,D1:D3,-1)')).toBe(3);
    expect(errCode(await evalF('=MATCH(99,D1:D3,-1)'))).toBe('#N/A');
  });

  it('XLOOKUP wildcard mode', async () => {
    expect(await evalF('=XLOOKUP("b*",B1:B3,A1:A3,,2)')).toBe(9);
  });
});

describe('date/time family', () => {
  it('TIME and the clock accessors', async () => {
    expect(await evalF('=TIME(6,0,0)')).toBeCloseTo(0.25);
    expect(await evalF('=HOUR(TIME(13,45,30))')).toBe(13);
    expect(await evalF('=MINUTE(TIME(13,45,30))')).toBe(45);
    expect(await evalF('=SECOND(TIME(13,45,30))')).toBe(30);
    expect(await evalF('=MINUTE(NOW())')).toBe(30); // injected clock
  });

  it('WEEKDAY modes', async () => {
    // 2026-09-02 is a Wednesday.
    expect(await evalF('=WEEKDAY(DATE(2026,9,2))')).toBe(4);
    expect(await evalF('=WEEKDAY(DATE(2026,9,2),2)')).toBe(3);
    expect(await evalF('=WEEKDAY(DATE(2026,9,2),3)')).toBe(2);
    expect(errCode(await evalF('=WEEKDAY(DATE(2026,9,2),9)'))).toBe('#NUM!');
  });

  it('DAYS, EDATE and EOMONTH going backwards', async () => {
    expect(await evalF('=DAYS(DATE(2026,9,10),DATE(2026,9,2))')).toBe(8);
    expect(await evalF('=EDATE(DATE(2026,3,31),-1)')).toBe(await evalF('=DATE(2026,2,28)'));
    expect(await evalF('=EOMONTH(DATE(2026,3,15),-2)')).toBe(await evalF('=DATE(2026,1,31)'));
  });

  it('DATE treats small years as 1900-relative', async () => {
    expect(await evalF('=YEAR(DATE(26,1,1))')).toBe(1926);
  });
});

type Rows = (CalcScalar | null)[][];

/** An evaluator over its own sheet `S`; text that starts with `=` is a formula. */
async function sheetOf(
  rows: Rows,
  definedNames: Record<string, string> = {},
): Promise<(formula: string) => Promise<CalcScalar | string | null>> {
  const own = createInHouseEngine();
  await own.loadWorkbook({
    sheets: [
      {
        name: 'S',
        cells: rows.map((row) =>
          row.map((value) => {
            if (value === null) return null;
            const isFormula = typeof value === 'string' && value.startsWith('=');
            return isFormula ? { formula: value } : { value };
          }),
        ),
      },
    ],
    definedNames,
  });
  await own.evaluateAll();
  return async (formula) => {
    const value = await own.evaluateFormula(formula, { sheet: 'S', row: 0, col: 7 });
    return isCalcError(value) ? value.code : value;
  };
}

type Case = [formula: string, expected: CalcScalar];

async function expectAll(rows: Rows, cases: Case[], names?: Record<string, string>): Promise<void> {
  const value = await sheetOf(rows, names);
  const actual = await Promise.all(cases.map(async ([formula]) => [formula, await value(formula)]));
  expect(actual).toEqual(cases);
}

describe('lookup against Excel', () => {
  it('VLOOKUP and HLOOKUP take 0, an empty argument and a blank cell as FALSE', async () => {
    const table: Rows = [
      [10, 'ten', 'pear', 1],
      [20, 'twenty', 'apple', 2],
      [30, 'thirty', 'fig', 3],
    ];
    await expectAll(table, [
      ['=VLOOKUP(25,A1:B3,2,0)', '#N/A'],
      ['=VLOOKUP(25,A1:B3,2,)', '#N/A'],
      ['=VLOOKUP(25,A1:B3,2,F9)', '#N/A'],
      ['=VLOOKUP(25,A1:B3,2,"FALSE")', '#N/A'],
      ['=VLOOKUP("pear",C1:D3,2,0)', 1],
      ['=VLOOKUP(25,A1:B3,2,1)', 'twenty'],
      ['=VLOOKUP(25,A1:B3,2)', 'twenty'],
      ['=VLOOKUP(25,A1:B3,2,"abc")', '#VALUE!'],
      ['=VLOOKUP(25,A1:B3,2,NA())', '#N/A'],
    ]);
    await expectAll(
      [
        [10, 20, 30],
        ['a', 'b', 'c'],
      ],
      [
        ['=HLOOKUP(25,A1:C2,2,0)', '#N/A'],
        ['=HLOOKUP(25,A1:C2,2,)', '#N/A'],
        ['=HLOOKUP(20,A1:C2,2,0)', 'b'],
        ['=HLOOKUP(25,A1:C2,2,1)', 'b'],
        ['=HLOOKUP(25,A1:C2,2,"abc")', '#VALUE!'],
      ],
    );
  });

  it('takes an empty argument as 0, not as the default', async () => {
    await expectAll(
      [[1], [3], [2]],
      [
        ['=MATCH(2,A1:A3,)', 3],
        ['=MATCH(9,A1:A3,)', '#N/A'],
        ['=IF(TRUE,,5)', 0],
        ['=IF(FALSE,1,)', 0],
        ['=IF(TRUE,,5)&""', ''],
        ['=LEFT("abc",)', ''],
        ['=RIGHT("abc",)', ''],
        ['=SUBSTITUTE("aa","a","b",)', '#VALUE!'],
        ['=FIND("a","ba",)', '#VALUE!'],
        ['=LOG(100,)', '#NUM!'],
        ['=WEEKDAY(45000,)', '#NUM!'],
        ['=CEILING(5,)', 0],
        ['=OFFSET(A1,1,0,,)', 3],
      ],
    );
  });

  it('XLOOKUP follows its match and search modes', async () => {
    const rows: Rows = [
      ['What?', 1, 'x', 10],
      ['Whatever', 2, 'y', 20],
      ['x~y', 3, 'x', 30],
      ['beta', 4, 'z', 40],
    ];
    await expectAll(rows, [
      ['=XLOOKUP("x",C1:C4,D1:D4)', 10],
      ['=XLOOKUP("x",C1:C4,D1:D4,,0,-1)', 30],
      ['=XLOOKUP("x",C1:C4,D1:D4,,0,-2)', 30],
      ['=XLOOKUP("x",C1:C4,D1:D4,,0,)', 10],
      ['=XLOOKUP("x",C1:C4,D1:D4,,0,0)', '#VALUE!'],
      ['=XLOOKUP("x",C1:C4,D1:D4,,0,3)', '#VALUE!'],
      ['=XLOOKUP("x",C1:C4,D1:D4,,5)', '#VALUE!'],
      ['=XLOOKUP("Wha*",A1:A4,B1:B4,"none")', 'none'],
      ['=XLOOKUP("What?",A1:A4,B1:B4)', 1],
      ['=XLOOKUP("x~y",A1:A4,B1:B4)', 3],
      ['=XLOOKUP("Wha*",A1:A4,B1:B4,"none",2)', 1],
      ['=XLOOKUP("Wha*",A1:A4,B1:B4,"none",2,-1)', 2],
      ['=XLOOKUP(25,D1:D4,B1:B4,,-1)', 2],
      ['=XLOOKUP(25,D1:D4,B1:B4,,1)', 3],
      ['=XLOOKUP("yy",C1:C4,B1:B4,,-1,-1)', 2],
      ['=XLOOKUP("xx",C1:C4,D1:D4,,-1,-1)', 30],
      ['=XLOOKUP(40,D1:D4,B1:B2)', '#VALUE!'],
      ['=XLOOKUP(40,D1:D4,A1:D1)', '#VALUE!'],
      ['=XLOOKUP(NA(),D1:D4,B1:B4,"none")', '#N/A'],
    ]);
  });

  it('INDIRECT resolves a name that stands for a range', async () => {
    await expectAll(
      [[1], [2], [3]],
      [
        ['=SUM(INDIRECT("Sales"))', 6],
        ['=INDIRECT("Rate")', '#REF!'],
        ['=INDIRECT("Nothing")', '#REF!'],
        ['=INDIRECT("A2",0)', '#REF!'],
        ['=INDIRECT("A2",)', '#REF!'],
        ['=INDIRECT("A2",1)', 2],
      ],
      { Sales: '=S!$A$1:$A$3', Rate: '=0.2' },
    );
  });
});

describe('criteria against Excel', () => {
  it('counts by the rules for blanks, text numbers and errors', async () => {
    const rows: Rows = [[5], ['5'], [0], ['done'], ['=""'], [null], ['=1/0'], [true]];
    await expectAll(rows, [
      ['=COUNTIF(A1:A8,F1)', 1],
      ['=COUNTIF(A1:A8,0)', 1],
      ['=COUNTIF(A1:A8,5)', 2],
      ['=COUNTIF(A1:A8,"5")', 2],
      ['=COUNTIF(A1:A8,"<>5")', 7],
      ['=COUNTIF(A1:A8,"<>done")', 7],
      ['=COUNTIF(A1:A8,"<>do*")', 7],
      ['=COUNTIF(A1:A8,"<>TRUE")', 7],
      ['=COUNTIF(A1:A8,"")', 2],
      ['=COUNTIF(A1:A8,"=")', 1],
      ['=COUNTIF(A1:A8,"<>")', 7],
      ['=COUNTIF(A1:A8,">=0")', 2],
      ['=COUNTIF(A1:A8,"#DIV/0!")', 1],
      ['=COUNTIF(A1:A8,"<>#DIV/0!")', 7],
      ['=COUNTIFS(A1:A8,"<>done",A1:A8,"<>")', 6],
    ]);
  });

  it('counts the blank cells past the used area', async () => {
    await expectAll(
      [
        ['a', 1],
        ['', 2],
        [null, 4],
      ],
      [
        ['=COUNTIF(A1:A10,"")', 9],
        ['=COUNTIF(A:A,"<>a")', 1_048_575],
        ['=COUNTIFS(A1:A10,"",B1:B10,"")', 7],
        ['=COUNTIF(A1:A10,"a")', 1],
        ['=SUMIF(A1:A10,"",B1:B10)', 6],
      ],
    );
  });

  it('SUMIF and AVERAGEIF read the sum range in the shape of the criteria range', async () => {
    await expectAll(
      [
        ['x', 'x', 1, 10],
        ['y', 'x', 2, 20],
      ],
      [
        ['=SUMIF(A1:B2,"x",C1)', 31],
        ['=SUMIF(A1:A2,"y",C1:D1)', 2],
        ['=AVERAGEIF(A1:A2,"<>",D1)', 15],
      ],
    );
  });

  it('wildcards match across line breaks, and a last ~ stands for nothing', async () => {
    await expectAll(
      [
        ['Main St\nOslo', 1],
        ['xa*', 2],
        ['xa~', 3],
        ['xa', 4],
      ],
      [
        ['=COUNTIF(A1:A4,"Main*Oslo")', 1],
        ['=VLOOKUP("Main*",A1:B4,2,FALSE)', 1],
        ['=SEARCH("st?os",A1)', 6],
        ['=SEARCH("a~","xa*")', 2],
        ['=SEARCH("a~*","xa*")', 2],
        ['=MATCH("xa~",A1:A4,0)', 4],
        ['=COUNTIF(A1:A4,"xa~~")', 1],
      ],
    );
  });
});

describe('math against Excel', () => {
  it('aggregates ranges too long for a call with one argument per value', async () => {
    const rows: Rows = Array.from({ length: 150_000 }, (_, i) => [i + 1]);
    await expectAll(rows, [
      ['=MAX(A:A)', 150_000],
      ['=MIN(A:A)', 1],
      ['=SUBTOTAL(4,A:A)', 150_000],
      ['=SUBTOTAL(5,A:A)', 1],
    ]);
  });

  it('SUBTOTAL leaves out other subtotals', async () => {
    const rows: Rows = [
      [1],
      [2],
      ['=SUBTOTAL(9,A1:A2)'],
      [4],
      ['=1+SUBTOTAL(9,A4)'],
      ['="SUBTOTAL("'],
    ];
    await expectAll(rows, [
      ['=SUBTOTAL(9,A1:A6)', 7],
      ['=SUBTOTAL(103,A1:A6)', 4],
      ['=SUBTOTAL(2,A1:A6)', 3],
      ['=SUBTOTAL(104,A1:A6)', 4],
      ['=SUM(A1:A6)', 15],
    ]);
  });

  it('works on 15 decimal digits, not on the binary value', async () => {
    await expectAll(
      [],
      [
        ['=INT(LOG(1000))', 3],
        ['=LOG(125,5)', 3],
        ['=LOG(243,3)', 5],
        ['=LOG10(1000)', 3],
        ['=FLOOR(0.3,0.1)', 0.3],
        ['=FLOOR(1.15,0.05)', 1.15],
        ['=FLOOR(19.99,0.01)', 19.99],
        ['=FLOOR(0.299999999999999,0.1)', 0.2],
        ['=FLOOR(-6.1,2)', -8],
        ['=FLOOR(0,0)', 0],
        ['=CEILING(1.1*1.1*100,1)', 121],
        ['=CEILING(-2.5,-2)', -4],
        ['=INT(4.35*100)', 435],
        ['=INT(-4.35*100)', -435],
        ['=TRUNC(4.35*100)', 435],
        ['=INT(1-1E-15)', 0],
        ['=ROUND(1.005,2)', 1.01],
        ['=ROUND(1.005-6E-15,2)', 1],
        ['=INT(3-4E-15)', 3],
        ['=INT(3-6E-15)', 2],
        ['=ROUND(-1250,-2)', -1300],
        ['=ROUNDUP(0.1+0.2,1)', 0.3],
        ['=ROUNDUP(2.0000000000001,0)', 3],
      ],
    );
  });

  it('rounds to any number of digits', async () => {
    await expectAll(
      [],
      [
        ['=ROUND(5,309)', 5],
        ['=TRUNC(5,309)', 5],
        ['=ROUND(1E300,10)', 1e300],
        ['=ROUND(5,-400)', 0],
        ['=ROUNDDOWN(5,-400)', 0],
        ['=ROUNDUP(5,-2)', 100],
        ['=ROUNDUP(5,-20)', 1e20],
        ['=ROUNDUP(5,-400)', '#NUM!'],
      ],
    );
  });

  it('has no infinity, and no value for 0^0', async () => {
    await expectAll(
      [[1e308], [1e308]],
      [
        ['=A1*10', '#NUM!'],
        ['=A1+A2', '#NUM!'],
        ['=-A1-A2', '#NUM!'],
        ['=A1/0.01', '#NUM!'],
        ['=SUM(A1:A2)', '#NUM!'],
        ['=PRODUCT(A1:A2)', '#NUM!'],
        ['=0^0', '#NUM!'],
        ['=POWER(0,0)', '#NUM!'],
        ['=0^-1', '#DIV/0!'],
        ['=POWER(0,-1)', '#DIV/0!'],
      ],
    );
  });
});

describe('text against Excel', () => {
  it('reads thousands separators, and nothing that only looks like them', async () => {
    await expectAll(
      [['1,000']],
      [
        ['=A1+1', 1001],
        ['="1,000.5"*1', 1000.5],
        ['=VALUE("-1,234,567")', -1234567],
        ['=VALUE("1,000%")', 10],
        ['=COUNT("1,000")', 1],
        ...['1,00', '12,34,567', '1,', ',5', '1.5,000', '1,,000', '0,123', '1,234,56'].map(
          (text): Case => [`=VALUE("${text}")`, '#VALUE!'],
        ),
      ],
    );
  });

  it('PROPER, CHAR, CODE and TRIM know the characters Excel knows', async () => {
    await expectAll(
      [["élan o'neil 2nd"], ['a\u00a0 b\t'], ['\u65e5']],
      [
        ['=PROPER("josé garcía")', 'José García'],
        ['=PROPER(A1)', "Élan O'Neil 2Nd"],
        ['=PROPER("straße ß")', 'Straße ß'],
        ['=CHAR(128)', '\u20ac'],
        ['=CHAR(149)', '\u2022'],
        ['=CHAR(160)', '\u00a0'],
        ['=CODE(CHAR(142))', 142],
        ['=CODE(CHAR(129))', 129],
        ['=CODE(A3)', 63],
        ['=TRIM(A2)', 'a\u00a0 b\t'],
        ['=TRIM("  a   b  ")', 'a b'],
      ],
    );
  });

  it('TEXTJOIN takes 0 as FALSE and an empty flag as TRUE', async () => {
    await expectAll(
      [['a', null, 'c']],
      [
        ['=TEXTJOIN("-",0,A1:C1)', 'a--c'],
        ['=TEXTJOIN("-",F1,A1:C1)', 'a--c'],
        ['=TEXTJOIN("-","FALSE",A1:C1)', 'a--c'],
        ['=TEXTJOIN("-",,A1:C1)', 'a-c'],
        ['=TEXTJOIN("-",1,A1:C1)', 'a-c'],
        ['=TEXTJOIN("-","abc",A1:C1)', '#VALUE!'],
      ],
    );
  });

  it('TEXT formats text that reads as a number, and reports a pattern it does not support', async () => {
    await expectAll(
      [],
      [
        ['=TEXT("5","0.00")', '5.00'],
        ['=TEXT("1,234","0.00")', '1234.00'],
        ['=TEXT("50%","0.00")', '0.50'],
        ['=TEXT("abc","0.00")', 'abc'],
        ['=TEXT("TRUE","0.00")', 'TRUE'],
        ['=TEXT(F9,"0.00")', '0.00'],
        ['=TEXT(F9,"# ?/?")', '#NUM!'],
        ['=TEXT(5,"")', ''],
      ],
    );
  });
});

describe('logicals and errors against Excel', () => {
  it('AND, OR and XOR read direct "TRUE" and "FALSE" and ignore other text', async () => {
    await expectAll(
      [['TRUE']],
      [
        ['=AND("TRUE",TRUE)', true],
        ['=OR("FALSE","true")', true],
        ['=XOR("TRUE",TRUE)', false],
        ['=AND(TRUE,"abc")', true],
        ['=AND("abc")', '#VALUE!'],
        ['=OR("1")', '#VALUE!'],
        ['=AND(A1)', '#VALUE!'],
      ],
    );
  });

  it('IF and IFS return the range they choose', async () => {
    await expectAll(
      [[1], [2], [3]],
      [
        ['=SUM(IF(TRUE,A1:A3))', 6],
        ['=SUM(IF(FALSE,1,A1:A3))', 6],
        ['=SUM(IFS(FALSE,1,TRUE,A1:A3))', 6],
        ['=ROWS(IF(TRUE,A1:A3))', 3],
        ['=IF(TRUE,A2)', 2],
      ],
    );
  });

  it('ISEVEN and ISODD pass an error on', async () => {
    await expectAll(
      [],
      [
        ['=ISEVEN(NA())', '#N/A'],
        ['=ISODD(1/0)', '#DIV/0!'],
        ['=ISODD("x")', '#VALUE!'],
      ],
    );
  });

  it('reads an error literal it has no value for as #NAME?', async () => {
    await expectAll(
      [['=#GETTING_DATA'], [7]],
      [
        ['=A1', '#NAME?'],
        ['=ISERROR(#GETTING_DATA)', true],
        ['=IFNA(#GETTING_DATA,1)', '#NAME?'],
        ['=A2', 7],
      ],
    );
  });
});

describe('dates against Excel', () => {
  it('rounds to the second before it splits a serial', async () => {
    await expectAll(
      [],
      [
        ['=DAY(45000.999995)', 16],
        ['=DAY(45000.99999)', 15],
        ['=HOUR(45000.999995)', 0],
        ['=TEXT(45000.999995,"yyyy-mm-dd hh:mm:ss")', '2023-03-16 00:00:00'],
        ['=TEXT(45000.99999,"yyyy-mm-dd hh:mm:ss")', '2023-03-15 23:59:59'],
        ['=WEEKDAY(45000.999995)', 5],
        ['=EDATE(45000.999995,0)', 45000],
      ],
    );
  });

  it('knows serial 0 and the ends of the calendar', async () => {
    await expectAll(
      [],
      [
        ['=YEAR(F9)&"/"&MONTH(F9)&"/"&DAY(F9)', '1900/1/0'],
        ['=TEXT(0,"yyyy-mm-dd")', '1900-01-00'],
        ['=DATE(1900,1,0)', 0],
        ['=EOMONTH(0,0)', 31],
        ['=EOMONTH(0,1)', 59],
        ['=EDATE(0,1)', 31],
        ['=EOMONTH(1,-1)', '#NUM!'],
        ['=YEAR(-1)', '#NUM!'],
        ['=HOUR(-0.5)', '#NUM!'],
        ['=YEAR(2958465)', 9999],
        ['=YEAR(2958466)', '#NUM!'],
        ['=DATE(9999,12,32)', '#NUM!'],
      ],
    );
  });

  it('counts weekdays through the phantom 1900-02-29', async () => {
    await expectAll(
      [],
      [
        ['=WEEKDAY(0)', 7],
        ['=WEEKDAY(1)', 1],
        ['=WEEKDAY(59)', 3],
        ['=WEEKDAY(60)', 4],
        ['=WEEKDAY(61)', 5],
        ['=WEEKDAY(45000)', 4],
        ['=TEXT(1,"dddd")', 'Sunday'],
        ['=TEXT(60,"dddd")', 'Wednesday'],
        ['=TEXT(45000,"ddd")', 'Wed'],
      ],
    );
  });
});
