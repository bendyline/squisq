---
title: Paged documents
description: Say exactly how a document's pages look — margins, type, numbered lines, contents tables, sources, notes — and get the same pages in Word, PDF and the preview.
---

# Paged documents

Journals, standards bodies, universities and public offices often say exactly how a page must look:
12-point serif, 24 points from line to line, notes at the foot of the page, a contents table with page
numbers. A **paged document** says such things in its frontmatter. Word, PDF and the editor's
preview then show the same pages.

```markdown
---
title: Harbor Monitoring Plan
squisq-page-setup:
  size: letter
  margins: { top: 1in, right: 1in, bottom: 1in, left: 1.25in }
  footer: 'Harbor Monitoring Plan | | Page {[page]}'
squisq-paper-styles:
  body: { font: serif, size: 12pt, line: 18pt, align: justify }
  heading-1: { number: decimal, size: 15pt, before: 18pt, after: 8pt }
---

# Contents

::toc{depth=2}

# Purpose {#purpose}

This plan says where the harbor is measured, and how often.
```

A document is paged when it has `squisq-page-setup`, `squisq-paper-styles`, or both. Every other
document exports as it always did. These settings shape paper only: slides, web pages and videos keep
to the [theme](themes.md).

To see a full example, choose **Paged document (Word & PDF)** in the demo editor's **Sample** list,
then **Use › Document**. The status bar shows how many pages there are.

## Page setup

| Setting                              | What it does                                         | Values                                                                                                      | Default            |
| ------------------------------------ | ---------------------------------------------------- | ----------------------------------------------------------------------------------------------------------- | ------------------ |
| `size`                               | The paper                                            | `letter`, `legal`, `a4`, `a5`, or `[6in, 9in]`                                                              | `letter`           |
| `orientation`                        | Which way it lies                                    | `portrait`, `landscape`                                                                                     | As the size says   |
| `margins`                            | Space around the text                                | `{ top: 1in, right: 1in, bottom: 1in, left: 1.5in }`, or one to four lengths as in CSS                      | `1in`              |
| `header-distance`, `footer-distance` | From the paper's edge to the header or footer        | A length                                                                                                    | `0.5in`            |
| `pages`                              | How page numbers are written                         | `decimal`, `upper-roman`, `lower-roman`, `upper-alpha`, `lower-alpha`                                       | `decimal`          |
| `start`                              | The first page's number                              | A whole number                                                                                              | `1`                |
| `header`, `footer`                   | Running text, written like [`squisq-header`][header] | Inline Markdown, or `none`                                                                                  | The document's own |
| `first-header`, `first-footer`       | The same for the first page alone                    | Inline Markdown, or `none`                                                                                  | Like other pages   |
| `line-numbers`                       | Numbers down the left margin, as many on every page  | `{ count: 28, pitch: 24pt }`, a count alone, or `none`. Without `pitch`, they follow the body's line height | `none`             |
| `rules`                              | Lines beside, above and below the text               | `{ left: double, right: single, header: none, footer: single }`, each side `none`, `single` or `double`     | `none`             |

[header]: frontmatter.md#header-and-footer

Lengths are in `in`, `cm`, `mm` or `pt`. A bare number is points.

## Paper styles

Each style names a kind of paragraph and says how it is set. Give only what differs; the rest comes
from `body`, or from a sensible look of its own.

| Setting                                     | Values                                                                                    |
| ------------------------------------------- | ----------------------------------------------------------------------------------------- |
| `font`                                      | `serif`, `sans`, `mono`, or a typeface's name                                             |
| `size`                                      | A length, to half a point                                                                 |
| `line`                                      | `24pt` for exactly that, `single`, `double`, or a multiple such as `1.5`                  |
| `first-line`, `left`, `right`               | Indents. A negative `first-line` hangs the first line out                                 |
| `before`, `after`                           | Space above and below a paragraph. Between two paragraphs the larger one counts           |
| `align`                                     | `left`, `center`, `right`, `justify`                                                      |
| `bold`, `italic`, `underline`, `caps`       | `true`, `false`                                                                           |
| `color`                                     | `"#333333"`                                                                               |
| `keep-with-next`, `keep-together`, `widows` | `true`, `false`. `widows` keeps at least two lines of a paragraph on each side of a break |
| `page-break-before`                         | `true`, `false`                                                                           |
| `number` (headings)                         | `decimal`, `upper-roman`, `lower-roman`, `upper-alpha`, `lower-alpha`, `none`             |
| `number-text` (headings)                    | How the number is written: `"#."`, or `"#1.#2"` for the first and second levels together  |

The styles are `body`, `heading-1` to `heading-6`, `quote`, `list`, `code`, `table`, `box`,
`signature`, `footnote`, `header`, `footer`, `line-number`, `link`, `toc-1` to `toc-6`, `citations`
and `citations-heading`. Any other name is a style of your own, for a `:::style` block:

```markdown
---
squisq-paper-styles:
  notice: { size: 10pt, left: 0.25in, right: 0.25in }
---

:::style{name=notice}
Figures are provisional until two people have signed for them.
:::
```

`serif` has the letter widths of Times New Roman, `sans` those of Arial and `mono` those of Courier
New, so lines break in the same places in Word. With any other typeface the PDF uses one of these
three and a warning says so, because Squiggly Square doesn't have that typeface's file. Apps can
[supply one](../developers/guides/conversion.md#paged-documents).

## Parts of a document

| You write                                                                     | It makes                                                                                                                                                                 |
| ----------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------ |
| `:::section{pages=lower-roman start=1}` … `:::`                               | Pages with a setup of their own. It takes the settings of the page setup above                                                                                           |
| `::toc{depth=2}`                                                              | A contents table with page numbers. `from=2` leaves out the first level. The heading above it is its title and isn't listed. `::toc[Contents]` has its title in brackets |
| `:::columns-box{border="right bottom" widths="3 2"}` … `+++` … `:::`          | Columns side by side, parted by a line of `+++`. `border` rules the first column: any of `top`, `right`, `bottom`, `left`, or `all`                                      |
| `:::signature{name="Ines Moreau" title="Editor" date="Issued March 4"}` `:::` | A line to sign on                                                                                                                                                        |
| `:::style{name=notice}` … `:::`                                               | Paragraphs in a style of your own                                                                                                                                        |
| `::page-break`                                                                | A new page                                                                                                                                                               |
| `:ref{to=purpose show=page}`                                                  | The page of a heading. `show=number` is its number, `show=text` its words                                                                                                |

A block that holds other blocks needs more colons than they have: `::::section` around `:::signature`.

A heading marked `{.unnumbered}` has no number, and one marked `{.unlisted}` stays out of contents
tables. Footnotes stand at the foot of the page that calls for them.

## Sources

Mark each source where you cite it, and list them all with `::citations`:

```markdown
It follows :cite[*Sampling in Tidal Waters*]{#tidal kind=standard}. Later, :cite[the standard]{#tidal}
asks for more.

# Works cited {.unnumbered}

::citations{group=kind}
```

- Citations with the same id are one source. It is listed once, with every page that cites it.
- `full="…"` says how the list names a source when the running text is shorter or adds a page.
- `group=kind` lists them under headings. Name those, and put them in order, in the frontmatter:
  `squisq-citation-kinds: { standard: Standards, report: Reports }`.
- `kind=report` lists only that kind. `passim=6` prints "passim" for a source cited on six or more
  pages.

## Word and PDF

**Word** gets real styles, sections, footnotes, contents tables and page references. The page numbers
are already right when the file opens. After editing, update them in Word with Ctrl+A, then F9.

Word breaks its own pages, so an edited file can run longer or shorter. When a page count matters, take
it from the final PDF.

**PDF** has an outline of the headings, and links from the contents table, the references and the
sources. It is tagged, so a screen reader meets headings, lists and tables in their order. It is not
PDF/A, the format some archives ask for.

### Start from a Word file

To use a house style you already have in Word, export with that file as a **template**:

```bash
squisq convert plan.md -o plan.docx --template house-style.dotx
squisq convert plan.md -o plan.pdf --template house-style.dotx
```

The template's styles, headers, footers and sections stay. Your text goes where a paragraph says
`{[content]}`, or takes the place of all the text. `{[title]}`, `{[author]}` and any other frontmatter
name are filled in wherever they stand. What your document sets itself wins over the template.

### Read a Word file back

`--keep-paper` reads a Word file's pages and styles along with its text, and writes them as the
settings on this page:

```bash
squisq convert plan.docx -o plan.md --keep-paper
```

## Elsewhere

Slides, web pages, e-books and videos have no pages, so they show the same content without them: the
contents table becomes a list of links, columns stand one below the other, and a page reference becomes
a link to its heading.

## Check your settings

A setting that can't be understood is left out, and the export's warnings name it.
[`squisq validate`](cli.md#squisq-validate) finds the same problems without exporting, and also
references to headings that don't exist.
