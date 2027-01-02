# Exact paginated documents

Approved and built. [Paged documents](../docs/guide/paged-documents.md) is the guide for authors. What
was decided on the way is under [What was added](#what-was-added).

## Summary

Let a document say exactly how its pages look, and have Word, PDF and the preview agree: page setup,
paragraph styles, margin line numbers, notes at the foot of the page, contents tables and citation
indexes with real page numbers, and a supplied Word file to start from.

## Problem

Journals, standards bodies, government offices and universities publish rules such as "12
point serif, exactly 24 points between lines, 28 numbered lines on each page, contents table with page
numbers". Squisq can't follow them today:

- DOCX always has Letter pages with 1-inch margins (`docx/export.ts`). PDF has Letter or A4 and one
  margin for all sides, and Helvetica as its base font.
- Nothing can set exact line spacing, number lines, or restart page numbers.
- PDF prints footnotes at the end.
- PDF draws while it measures, so nothing knows on which page a heading lands. There can be no
  contents table and no page count.
- DOCX import loses tracked changes, comments and styles without saying so.

## What a test showed

One three-page document with 28 numbered lines was made by hand as DOCX and as PDF, then compared
through Word 16 and LibreOffice:

|                                        | Word             | LibreOffice      | Own PDF          |
| -------------------------------------- | ---------------- | ---------------- | ---------------- |
| Pages                                  | 3                | 3                | 3                |
| Same words on every line               | 75 of 75         | 75 of 75         | 75 of 75         |
| First and last number, from the top    | 91.22, 739.32 pt | 91.20, 739.20 pt | 91.20, 739.20 pt |
| Body line against its number, at worst | 0.72 pt          | 0.75 pt          | 0.00 pt          |

So the three can agree closely. It also gave four rules for the design:

1. **With exact spacing, the baseline is 80% of the way down the line**, in Word and in LibreOffice.
2. **Line numbers work as a frame or as a text box in the header.** Both gave the same result. The
   frame is less markup.
3. **Table borders add their own thickness to the height of a row.** That is the whole 0.75 pt above,
   and it pushes down everything that follows. The exporter has to take it back.
4. **Single-spaced text knocks later lines off the numbers** unless it fills whole lines. The space
   after a block quote or note has to make up the difference.

The test had left-aligned text without kerning, in one font. Justified text, kerning, hyphens and
bold or italic in the middle of a line are still to be tested.

## Desired behavior

### One page model

Styled blocks become measured lines, lines become pages, and pages are painted. PDF export, page
counts, contents tables and the preview all read the same pages. The layout lives in
`packages/formats/src/layout/` and reuses `lineBreaks.ts` and the present text measuring. Measuring
changes nothing else: today counting a footnote and cleaning a character both keep a tally.

### Writing it

Page setup and styles are frontmatter, beside `squisq-header` and `squisq-footer`, which keep working
with `{[page]}` and `{[pages]}`:

```yaml
squisq-page-setup:
  size: letter # letter, legal, a4, or [width, height]
  margins: { top: 1in, right: 0.5in, bottom: 0.65in, left: 1.5in }
  line-numbers: { count: 28, pitch: 24pt }
  rules: { left: double, right: single }
squisq-paper-styles:
  body: { font: serif, size: 12pt, line: 24pt, first-line: 0.5in }
  quote: { line: 12pt, left: 0.5in, right: 0.5in }
  heading-1: { align: center, bold: true, number: upper-roman, keep-with-next: true }
  footnote: { size: 12pt, line: 12pt }
```

Parts of a document use containers and directives that Markdown already has a syntax for:

```markdown
:::section{pages=lower-roman start=1}
::toc{depth=3}

::citations{group=kind}
:::

:::columns-box{border="bottom right"}
Left side
+++
Right side
:::

As the first study found, :cite[Lee, _On Kilns_, 12 J. Clay 4]{#lee kind=article} …

:::signature{name="Dana Lee" title="Editor"}
:::
```

- No new kinds of node. A program that doesn't know a directive still shows the text inside it.
- Lengths are in `in`, `cm`, `mm` or `pt`.
- `:cite` marks a source. `::citations` lists each one once, grouped by `kind`, with the pages it is on.
- Without any of these settings, every export stays as it is today.

### Word files

- Styles become real Word styles, sections real sections, and contents tables and page numbers real
  fields with our numbers already in them, so they are right before Word updates them.
- An export can start from a supplied `.docx` or `.dotx` and keep its styles, headers and sections.
- Import reads tracked changes, comments, styles, underline and page breaks. It returns a list of
  whatever it could not keep.

### Asking about a document

A call returns pages, lines and words, for the whole document and for each section, and the page of
each heading and citation. It is the same number the PDF has.

## Order of work

1. A developer tool that renders a DOCX through Word and LibreOffice, where they are installed, and
   compares line positions with our PDF. Never needed at run time.
2. Layout, page setup and sections.
3. Paper styles, and an embedded serif with the widths of Times.
4. Margin line numbers and rules.
5. Heading numbers, block quotes, two-column boxes, signatures, underline.
6. Footnotes at the foot of the page.
7. Cross-references, contents tables and citation indexes.
8. Starting from a supplied Word file.
9. DOCX import that says what it lost.
10. Counts and positions as a call.
11. Real pages in the editor's preview.
12. Outline and links inside PDFs. Tagged PDF and PDF/A need a test first, because pdf-lib may not be
    able to do them.

Each step is useful without the next, and can be released alone.

## Constraints

- Everything runs in browsers. No Node-only packages.
- No new package except a font. Liberation Serif 2 and Tinos have the widths of Times; their licenses
  have to be checked before one is included.
- `EditorShell.tsx` and `Toolbar.tsx` stay inside their size budgets.
- Word lays out pages itself. Its breaks can differ from ours after a person edits the file, so a
  count that matters has to be taken from the final PDF.

## Acceptance criteria

- Three reference documents render in PDF, Word and LibreOffice: a numbered 28-line page with a
  two-column box, a contract with a contents table, and a journal article with footnotes.
- Body lines are within 1 pt of their margin numbers in all three.
- The page numbers in contents tables and citation indexes are right in the PDF, and in Word before
  its fields are updated.
- A document without the new settings exports the same bytes as before.
- A supplied Word template keeps its styles, headers and sections after it is filled.

## Questions, answered

1. **Is `:::columns-box` the right name for two bordered columns?** Yes. Tables keep their syntax.
2. **Should `squisq-paper-styles` also shape slides and web pages?** No, only paper.

## What was added

**Syntax** the examples above don't show:

- `:::style{name=notice}` sets paragraphs in a style of the author's own.
- `:ref{to=id show=page}` names another heading's page, number or words.
- `::page-break` starts a page. `::toc{from=2}` leaves out the first level.
- `:cite[…]{full="…"}` says how the list names a source. `::citations{passim=6}` prints "passim" for a
  source on six or more pages, and `squisq-citation-kinds` gives the kinds their headings and order.
- `first-header` and `first-footer` are for the first page alone.
- `squisq-numbering: outline` numbers headings I., A., 1. without a style for each level, and `decimal`
  1., 1.1, 1.1.1. `from` is the first level that prints a number, and a number typed by hand gives way
  to the printed one. `lists` numbers lists by how deep they stand, and `:::style{numbering=steps}` or a
  style with a `number` does so for the lists in one block.
- A heading marked `{.unnumbered}` has no number, and one marked `{.unlisted}` stays out of contents
  tables. The heading above a contents table is its title, and is both.

**Outputs without pages** (slides, web pages, books, video) show the same words: a contents table as a
list of links, columns one below the other, a page reference as a link.

**Supplied Word files** mark the place of the text with `{[content]}`. `{[title]}` and other
frontmatter names are filled in anywhere, headers included. Without a mark the document takes the place
of all the text. Macros are left behind.

**Reading Word files.** Tracked changes are accepted, rejected or marked as `<ins>` and `<del>`, and
listed with their author and date, and so are comments. Everything else the document can't keep is
counted and named. With `keepPaper`, pages and styles come back as the settings above: the look most
paragraphs of a kind share becomes the style, and those that differ get one of their own.

**Checks.** `squisq validate` reports `paper-setting`, `missing-reference`, `unnamed-source` and
`stray-directive-fence`.

**PDF** files are tagged, with an outline and links. They are not PDF/A: that also asks for an output
colour profile, embedded fonts for every letter and matching metadata, and a checker to prove it.

## What the finished work shows

`npm run compare:paper` sets documents through Word and LibreOffice, where they are installed, and
compares every line.

- **The three reference documents:** in Word all 177 lines are the same, no page is longer or shorter,
  and lines stand on their margin numbers. In LibreOffice 170 are; see the limits below.
- **Sixteen others**, most of them pages of this project's documentation given notes and three kinds of
  page setup: Word has as many pages for every one, and 1,861 of 1,869 lines are the same. The other 8
  hold symbols such as `●` and `►`, which Word takes from a typeface of its own.

They also gave four more rules, all of them Word's:

1. A line may end after every hyphen and dash, whatever follows it but a space that does not break, and
   after no other mark.
2. A justified line squeezes its spaces to take one word more when that moves them less than half as
   far as stretching them would.
3. On a page with notes, the space after the last paragraph has to fit as well. Without notes it may
   run off the page. LibreOffice never counts it.
4. Courier New's letters are 1229/2048 of their size wide and not 0.6, so a line between margins of an
   inch holds 77 at 10 points, not 78.

## Limits

- Lines of a document in a typeface whose file nobody supplied break elsewhere in Word. An export says so.
- LibreOffice counts one page too many in `{[pages]}` when page numbers start again in a section.
- A Word file keeps one look for each style. What a person changes by hand in Word comes back as a style
  of its own, or is named as lost.
