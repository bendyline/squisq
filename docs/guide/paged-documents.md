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

A document is paged when it has `squisq-page-setup`, `squisq-paper-styles` or
[`squisq-numbering`](#numbering). Every other document exports as it always did. These settings shape
paper only: slides, web pages and videos keep to the [theme](themes.md).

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

| Setting                                     | Values                                                                                                                   |
| ------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------ |
| `font`                                      | `serif`, `sans`, `mono`, or a typeface's name                                                                            |
| `size`                                      | A length, to half a point                                                                                                |
| `line`                                      | `24pt` for exactly that, `single`, `double`, or a multiple such as `1.5`                                                 |
| `first-line`, `left`, `right`               | Indents. A negative `first-line` hangs the first line out                                                                |
| `before`, `after`                           | Space above and below a paragraph. Between two paragraphs the larger one counts                                          |
| `align`                                     | `left`, `center`, `right`, `justify`                                                                                     |
| `bold`, `italic`, `underline`, `caps`       | `true`, `false`                                                                                                          |
| `color`                                     | `"#333333"`                                                                                                              |
| `keep-with-next`, `keep-together`, `widows` | `true`, `false`. `widows` keeps at least two lines of a paragraph on each side of a break                                |
| `page-break-before`                         | `true`, `false`                                                                                                          |
| `number` (headings, lists)                  | `decimal`, `upper-roman`, `lower-roman`, `upper-alpha`, `lower-alpha`, `none`                                            |
| `number-text` (headings, lists)             | How the number is written: `"#."`, or `"#1.#2"` for the first and second levels together. `none` counts without printing |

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

## Numbering

`squisq-numbering` numbers every level at once, so that you don't have to write a style for each:

```markdown
---
squisq-numbering: outline
---
```

| Scheme    | Headings                      | Lists inside lists      |
| --------- | ----------------------------- | ----------------------- |
| `outline` | I., A., 1., a., i.            | I., A., 1., a., i.      |
| `decimal` | 1., 1.1, 1.1.1                | Not for lists           |
| `steps`   | 1., a., i., then 1. once more | 1., a., i., then 1. too |

The word alone numbers the headings. Write the settings out to say more:

```markdown
---
squisq-numbering:
  headings: { scheme: outline, from: 2 }
  lists: steps
---

# Argument

## The permit covers the whole harbor

### It names both piers
```

| Setting           | What it does                                                                                                                                                              | Default   |
| ----------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | --------- |
| `headings.scheme` | How headings are numbered, or `none`                                                                                                                                      | `none`    |
| `headings.from`   | The first level that prints a number. Levels above it print none, and the numbers begin again under each of their headings                                                | `1`       |
| `headings.typed`  | What happens to a number somebody typed in front of a numbered heading: `replace` prints only the real one, `keep` prints both                                            | `replace` |
| `lists`           | How numbered lists count: a scheme, by how deep they stand in other lists, or one of `decimal`, `upper-roman`, `lower-roman`, `upper-alpha`, `lower-alpha` at every depth | `decimal` |

Above, the pages show "Argument", "I. The permit covers the whole harbor" and "A. It names both
piers". Move a heading and the numbers follow.

Typed numbers give way in every paged document whose headings are numbered, by a scheme or by a style.
They must count: two or more headings side by side, such as "A." and "B.", or one that begins at "I." or
"1.". "A. Smith's account" stays as it is. So does the number of a heading marked `{.unnumbered}`. Your
file isn't changed, and links to the heading still work.

A `number` or `number-text` in a style comes before the scheme, for its own level.

### One list of its own

What the frontmatter says holds for the whole document. A list that should count differently stands in a
`:::style` block that says so:

```markdown
---
squisq-numbering: { lists: steps }
squisq-paper-styles:
  points: { number: lower-alpha, number-text: '(#)' }
---

1. Every other list counts 1., a., i.

:::style{numbering=outline}
1. This one counts I., A., 1.
:::

:::style{name=points}
1. And this one (a), (b), (c).
:::
```

`numbering` takes what `lists` takes. A style of your own with a `number` is for a form that no scheme
has, such as (a). The lists of a Word file come back the same way.

## Parts of a document

| You write                                                                     | It makes                                                                                                                                                                 |
| ----------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------ |
| `:::section{pages=lower-roman start=1}` … `:::`                               | Pages with a setup of their own. It takes the settings of the page setup above                                                                                           |
| `::toc{depth=2}`                                                              | A contents table with page numbers. `from=2` leaves out the first level. The heading above it is its title and isn't listed. `::toc[Contents]` has its title in brackets |
| `:::columns-box{border="right bottom" widths="3 2"}` … `+++` … `:::`          | Columns side by side, parted by a line of `+++`. `border` rules the first column: any of `top`, `right`, `bottom`, `left`, or `all`                                      |
| `:::signature{name="Ines Moreau" title="Editor" date="Issued March 4"}` `:::` | A line to sign on                                                                                                                                                        |
| `:::style{name=notice}` … `:::`                                               | Paragraphs in a style of your own. `numbering=steps` [numbers the lists in it](#one-list-of-its-own)                                                                     |
| `::page-break`                                                                | A new page                                                                                                                                                               |
| `:ref{to=purpose show=page}`                                                  | The page of a heading. `show=number` is its number, `show=text` its words                                                                                                |

A block that holds other blocks needs more colons than they have: `::::section` around `:::signature`.

A heading marked `{.unnumbered}` has no number, and one marked `{.unlisted}` stays out of contents
tables. Footnotes stand at the foot of the page that calls for them. A line never ends between "§" or
"¶" and its number.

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
