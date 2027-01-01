/**
 * Compares a paged document in our PDF with the same document in Word and in
 * LibreOffice, line by line.
 *
 *   npx tsx scripts/compare-paper.ts [--out <folder>] [--word-only | --libreoffice-only] <file.md>…
 *
 * A developer's tool: it needs one of the two programs, and no test or build
 * runs it. Without files it takes the reference documents the tests use.
 * Exits with 1 when a program breaks a line elsewhere, or sets one more than a
 * point away from where we do.
 */

import { execFile } from 'node:child_process';
import {
  existsSync,
  mkdirSync,
  mkdtempSync,
  readFileSync,
  readdirSync,
  writeFileSync,
} from 'node:fs';
import { createRequire } from 'node:module';
import { tmpdir } from 'node:os';
import { basename, join, resolve } from 'node:path';
import { pathToFileURL } from 'node:url';
import { promisify } from 'node:util';
import { parseMarkdown, type MarkdownDocument } from '@bendyline/squisq/markdown';
import { markdownDocToDocx } from '../packages/formats/src/docx/index.js';
import { layoutPaper } from '../packages/formats/src/layout/layout.js';
import { markdownDocToPdf } from '../packages/formats/src/pdf/index.js';

const run = promisify(execFile);
const require = createRequire(import.meta.url);
const ROOT = resolve(import.meta.dirname, '..');
const REFERENCE = join(ROOT, 'packages/formats/src/__tests__/fixtures/paper');

/** As far as a line may be from ours. */
const TOLERANCE = 1;

interface Line {
  y: number;
  x: number;
  end: number;
  text: string;
}
interface Page {
  lines: Line[];
  numbers: number[];
}

async function readPages(path: string, left: (page: number) => number): Promise<Page[]> {
  const pdfjs = await import('pdfjs-dist/legacy/build/pdf.mjs');
  const fonts = join(require.resolve('pdfjs-dist/package.json'), '../standard_fonts/');
  const pdf = await pdfjs.getDocument({
    data: new Uint8Array(readFileSync(path)),
    standardFontDataUrl: fonts.replace(/\\/g, '/'),
    verbosity: 0,
  }).promise;
  const pages: Page[] = [];
  for (let number = 1; number <= pdf.numPages; number++) {
    const page = await pdf.getPage(number);
    const height = page.getViewport({ scale: 1 }).height;
    const lines: Array<{ y: number; parts: Array<{ x: number; end: number; text: string }> }> = [];
    const numbers: number[] = [];
    for (const item of (await page.getTextContent()).items) {
      if (!('str' in item) || !item.str.trim()) continue;
      const x = item.transform[4] as number;
      const y = height - (item.transform[5] as number);
      if (x < left(number - 1) - 4) {
        numbers.push(y);
        continue;
      }
      const part = { x, end: x + item.width, text: item.str };
      // Raised numbers belong to the line they stand over.
      const near = lines.find((line) => Math.abs(line.y - y) < 0.4);
      if (near) near.parts.push(part);
      else lines.push({ y, parts: [part] });
    }
    lines.sort((a, b) => a.y - b.y);
    const raised = lines.filter(
      ({ parts }) => parts.every(({ text }) => /^\d{1,3}$/.test(text.trim())) && lines.length > 1,
    );
    for (const line of raised) {
      const under = lines.find((other) => other.y - line.y > 0.4 && other.y - line.y < 6);
      if (!under || !/^\d+$/.test(line.parts[0]!.text.trim())) continue;
      under.parts.push(...line.parts);
      lines.splice(lines.indexOf(line), 1);
    }
    pages.push({
      numbers,
      lines: lines.map(({ y, parts }) => {
        parts.sort((a, b) => a.x - b.x);
        return {
          y,
          x: parts[0]!.x,
          end: Math.max(...parts.map((part) => part.end)),
          // Dots that lead to page numbers differ in number, not in meaning.
          text: parts
            .map((part) => part.text)
            .join('')
            .replace(/\s+|\.{3,}/g, ''),
        };
      }),
    });
  }
  return pages;
}

function compare(name: string, ours: readonly Page[], theirs: readonly Page[]): boolean {
  let same = 0;
  let total = 0;
  let worst = { off: 0, where: '' };
  let side = { off: 0, where: '' };
  let level = 0;
  const differences: string[] = [];
  ours.forEach((page, index) => {
    const other = theirs[index];
    page.lines.forEach((line, at) => {
      total++;
      // The nearest, for a text such as `}` can stand on many lines.
      const match = other?.lines
        .filter(({ text, y }) => text === line.text && Math.abs(y - line.y) < 40)
        .sort((one, two) => Math.abs(one.y - line.y) - Math.abs(two.y - line.y))[0];
      const where = `page ${index + 1}, line ${at + 1} "${line.text.slice(0, 30)}"`;
      if (!match) {
        differences.push(
          `${where}: ${JSON.stringify(other?.lines[at]?.text.slice(0, 60) ?? 'nothing')}`,
        );
        return;
      }
      same++;
      const off = Math.abs(match.y - line.y);
      if (off > worst.off) worst = { off, where };
      const aside = Math.max(Math.abs(match.x - line.x), Math.abs(match.end - line.end));
      if (aside > side.off) side = { off: aside, where };
      // A line that is level with a number here must be level with one there.
      const near = (numbers: readonly number[], y: number): number =>
        Math.min(...numbers.map((number) => Math.abs(number - y)));
      if (page.numbers.length > 0 && near(page.numbers, line.y) < 0.1) {
        level = Math.max(level, near(other!.numbers, match.y));
      }
    });
  });
  const hasNumbers = ours.some((page) => page.numbers.length > 0);
  console.log(
    `  ${name.padEnd(12)} ${theirs.length} of ${ours.length} pages; ${same} of ${total} lines the same; ` +
      `at worst ${worst.off.toFixed(2)} pt up or down (${worst.where}), ` +
      `${side.off.toFixed(2)} pt to the side (${side.where})` +
      (hasNumbers ? `, ${level.toFixed(2)} pt from its margin number` : ''),
  );
  for (const difference of differences.slice(0, 8)) console.log(`      differs: ${difference}`);
  return (
    theirs.length === ours.length && same === total && worst.off <= TOLERANCE && level <= TOLERANCE
  );
}

const WORD_SCRIPT = `param([string]$Folder)
# A Word of its own, and only that one is closed.
$word = New-Object -ComObject Word.Application
$word.Visible = $false; $word.DisplayAlerts = 0
try {
  foreach ($file in Get-ChildItem "$Folder/*.docx") {
    $doc = $word.Documents.Open($file.FullName, $false, $true, $false)
    $doc.ExportAsFixedFormat("$Folder/word/$($file.BaseName).pdf", 17)
    $doc.Close($false)
  }
} finally { $word.Quit(); [void][Runtime.InteropServices.Marshal]::ReleaseComObject($word) }
`;

async function throughWord(folder: string): Promise<void> {
  const script = join(folder, 'word.ps1');
  writeFileSync(script, WORD_SCRIPT);
  mkdirSync(join(folder, 'word'), { recursive: true });
  await run('powershell', [
    '-NoProfile',
    '-ExecutionPolicy',
    'Bypass',
    '-File',
    script,
    '-Folder',
    folder,
  ]);
}

function libreOffice(): string | null {
  const places = [
    process.env.LIBREOFFICE,
    'C:/Program Files/LibreOffice/program/soffice.exe',
    '/Applications/LibreOffice.app/Contents/MacOS/soffice',
    '/usr/bin/soffice',
  ];
  return places.find((place) => place && existsSync(place)) ?? null;
}

async function throughLibreOffice(folder: string, program: string): Promise<void> {
  const files = readdirSync(folder).filter((file) => file.endsWith('.docx'));
  const profile = pathToFileURL(join(folder, 'libreoffice-profile')).href;
  await run(program, [
    `-env:UserInstallation=${profile}`,
    '--headless',
    '--convert-to',
    'pdf',
    '--outdir',
    join(folder, 'libreoffice'),
    ...files.map((file) => join(folder, file)),
  ]);
}

const args = process.argv.slice(2);
const given = args.indexOf('--out');
const folder = given >= 0 ? resolve(args[given + 1]!) : mkdtempSync(join(tmpdir(), 'paper-'));
const named = args.filter(
  (arg, index) => !arg.startsWith('--') && index !== given + 1 - Number(given < 0) * 1000,
);
const files =
  named.length > 0
    ? named
    : readdirSync(REFERENCE)
        .filter((file) => file.endsWith('.md'))
        .map((file) => join(REFERENCE, file));
mkdirSync(folder, { recursive: true });

const now = new Date('2027-03-04T12:00:00Z');
const documents = new Map<string, MarkdownDocument>();
for (const file of files) {
  const name = basename(file, '.md');
  const doc = parseMarkdown(readFileSync(file, 'utf8'));
  documents.set(name, doc);
  writeFileSync(join(folder, `${name}.pdf`), new Uint8Array(await markdownDocToPdf(doc, { now })));
  writeFileSync(
    join(folder, `${name}.docx`),
    new Uint8Array(await markdownDocToDocx(doc, { now })),
  );
}
console.log(`Files are in ${folder}`);

const office = args.includes('--word-only') ? null : libreOffice();
const word = process.platform === 'win32' && !args.includes('--libreoffice-only');
const problem = (name: string) => (error: unknown) =>
  console.log(`${name} could not convert the files: ${String(error).slice(0, 400)}`);
await Promise.all([
  word ? throughWord(folder).catch(problem('Word')) : null,
  office ? throughLibreOffice(folder, office).catch(problem('LibreOffice')) : null,
]);

let fine = true;
for (const [name, doc] of documents) {
  const layout = await layoutPaper(doc);
  const left = (page: number): number =>
    layout.sections[layout.pages[Math.min(page, layout.pages.length - 1)]!.section]!.setup.margins
      .left;
  const ours = await readPages(join(folder, `${name}.pdf`), left);
  console.log(`${name}:`);
  for (const program of ['word', 'libreoffice']) {
    const path = join(folder, program, `${name}.pdf`);
    if (existsSync(path)) fine = compare(program, ours, await readPages(path, left)) && fine;
  }
}
process.exitCode = fine ? 0 : 1;
