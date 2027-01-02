---
title: Frontmatter
description: Every frontmatter key Squiggly Square reads — document basics, themes, templates, covers, paged documents, video, dashboards, proofing, and page templates — with values, defaults, and examples.
---

# Frontmatter

**Frontmatter** is a block of settings at the very top of a document, between two lines of three
dashes. It applies to the whole document and is never shown as content.

```markdown preview cover
---
title: Harbor Survey 2026
subtitle: A season of measurements from the north breakwater
squisq-theme: gezellig
---

## Why we measured

Silt has been building up along the north wall since the winter storms.
```

You rarely need to type frontmatter yourself. The editor writes most of these keys when you
change a setting — the theme picker, the **Cover slide** control, **Document settings** — and
leaves out any setting that's at its default, so a document carries only what you chose.

## Writing frontmatter

- One `key: value` per line. Keys are case-sensitive and lowercase.
- Text needs no quotes. Quote a value that would otherwise read as a number or as `true` or
  `false`: `title: "2026"`. (An unquoted `title: 2026` is read as a number, and a title must be
  text, so it's ignored.)
- `true` and `false` are true and false. Words like `yes`, `no`, `on`, and `off` are text, but
  most keys below accept them anyway.
- A line that starts with `#` is a comment.
- A value can run over several lines with `|-`, followed by indented lines. The custom template
  and theme keys use this for readable JSON.
- If a key appears twice, the last one wins.
- To open a document with a horizontal rule, write it as `***`. After a first line of `---`,
  everything down to the next `---` line is frontmatter.

Many keys also accept a name without the `squisq-` prefix (`theme`, `cover-slide`,
`dashboard-layout`, and so on). Use the `squisq-` names; when both are present, the `squisq-` key
is the one that counts. The editor removes the other name when it saves a setting.

## A complete example

```yaml
---
title: Harbor Survey 2026
subtitle: A season of measurements from the north breakwater
author: Ines Duarte
display-mode: slideshow
document-render-as: landscape
squisq-theme: documentary
squisq-motion: documentary
squisq-auto-templates: true
squisq-cover-slide: true
squisq-cover-template: bigText
squisq-cover-duration: 3
squisq-captions: social
squisq-video-loop: false
squisq-dashboard-layout: auto
squisq-dashboard-style: card
squisq-dashboard-title: true
squisq-proofing: true
squisq-proof-dialect: British
squisq-proof-dictionary: breakwater, Duarte, Lind
---
```

Most documents need two or three of these. Your own keys can sit alongside them — anything
Squiggly Square doesn't recognize is kept untouched for other tools to read.

## Your own keys

Keys that Squiggly Square doesn't set itself — `author`, `description`, `tags`, `slug`, `draft`,
and whatever else your site generator or other tools read — are the document's **properties**.
You can edit them without opening the Source view:

- **Document settings** → **Properties** lists them as rows, each a name and a value. **+ Add
  property** adds a row, **×** deletes one, and **Save** writes them along with the other
  settings. This is where a document's first property goes.
- In the Write view, a document that has properties shows a **Properties** pill in the tray
  above the page. Open it to edit the same rows. A change is saved when you leave its row or
  press Enter, and Undo takes it back. Escape puts a row back the way it was.

The list leaves out the keys described on this page: anything starting with `squisq-`, `title`
and `subtitle` (Document settings has fields for those), `display-mode` and `document-render-as`,
and the names without the `squisq-` prefix. Edit those in the Source view.

Values are written the way you would type them into the frontmatter yourself. `true`, `false`
and plain numbers become true, false and numbers; anything else is text. A value that was
already text stays text, so `version: "1.0"` keeps its quotes when you change it to `2.0`. A list
such as `tags` shows its items separated by commas, and you edit it the same way: the items it had
stay what they were, and in a list of text a number you add is text too. A value with
more structure — nested keys, or text over several lines — shows a short summary instead; edit
it in the Source view, though you can still rename or delete it from the list.

Renaming a property keeps it in its place, and properties you don't change keep their exact
text, along with any comments around them.

## Where a key takes effect

Some keys travel with the document everywhere it goes — the player, exports, and the
[command line](cli.md). Others are **editor settings**: they choose how the editor opens and
previews the document, and exports ignore them. Each table below says which is which.

## Document basics

| Key                  | What it does                                                                         | Values                                                                                                                  | Default                                         | Applies     |
| -------------------- | ------------------------------------------------------------------------------------ | ----------------------------------------------------------------------------------------------------------------------- | ----------------------------------------------- | ----------- |
| `title`              | The document's title, used for the cover, the dashboard title band, and page headers | Text                                                                                                                    | The first top-level heading, else the file name | Everywhere  |
| `subtitle`           | The cover's subtitle                                                                 | Text                                                                                                                    | The first paragraph under the title heading     | Everywhere  |
| `author`             | The author of an EPUB e-book                                                         | Text                                                                                                                    | None                                            | EPUB export |
| `display-mode`       | Which display mode the editor's Use view opens in                                    | See below                                                                                                               | `slideshow`                                     | Editor      |
| `document-render-as` | The stage shape for slides, video, and dashboards                                    | `landscape` (or `16:9`, `widescreen`), `portrait` (`9:16`, `vertical`, `stories`), `square` (`1:1`), `standard` (`4:3`) | `landscape`                                     | Editor      |

`display-mode` values, case-insensitive:

| Value                                           | Opens in                                  |
| ----------------------------------------------- | ----------------------------------------- |
| `slideshow`, `slides`, `presentation`, `deck`   | **Slideshow**                             |
| `video`                                         | **Video**                                 |
| `page`, `paged`, `linear`                       | **Page** — the designed, scrolling page   |
| `document`, `scroll`, `reader`, `plain`, `html` | **Document** — the plain, text-first view |
| `dashboard`, `dash`                             | **Dashboard**                             |
| `flashcards`, `flashcard`, `study`, `quiz`      | **Flashcards**                            |
| `narrate`, `teleprompter`, `prompter`           | **Narrate**                               |

The editor never writes `display-mode` or `document-render-as`: choosing a mode or a shape in
the Use view lasts for your session only. Add the keys yourself to make a document always open
that way. See [Display modes](display-modes.md).

## Theme

| Key                    | What it does                                                                                     | Values                                                           | Default                             | Applies    |
| ---------------------- | ------------------------------------------------------------------------------------------------ | ---------------------------------------------------------------- | ----------------------------------- | ---------- |
| `squisq-theme`         | The theme the document is drawn in                                                               | A theme id (below), or the id of a custom theme in this document | `standard`                          | Everywhere |
| `squisq-custom-themes` | Themes you designed, stored in the document                                                      | Written by the theme designer                                    | None                                | Everywhere |
| `squisq-motion`        | How much the document moves: whether charts grow, numbers count up, and diagrams draw themselves | `calm`, `documentary`, `vibrant`                                 | The theme's own choice, else `calm` | Everywhere |

The built-in theme ids:

```squisq-docs
theme-list
```

Write the id exactly as shown, in lowercase with hyphens. The editor's preview also forgives
`Warm Earth` or `warm earth`, but exports and the command line need the exact id, and an unknown
id falls back to `standard`. `theme` and `themeId` are older names for `squisq-theme`.

`squisq-custom-themes` holds the full definition of each theme you make with **Create custom
theme** in the editor. Let the editor write it; see [custom themes](themes.md#custom-themes).
`squisq-motion` must be one of the three names exactly, in lowercase.

## Templates

| Key                       | What it does                                                                        | Values                                                                                    | Default | Applies    |
| ------------------------- | ----------------------------------------------------------------------------------- | ----------------------------------------------------------------------------------------- | ------- | ---------- |
| `squisq-auto-templates`   | Turns [automatic templates](markup.md#automatic-templates) on or off                | `false`, `off`, `no`, or `0` turn them off (lowercase); `structural` keeps lists as lists | On      | Everywhere |
| `squisq-custom-templates` | Block designs you made, stored in the document so `{[yourName]}` tags work anywhere | Written by the template designer                                                          | None    | Everywhere |

```yaml
---
squisq-auto-templates: false
---
```

See [Custom templates](custom-templates.md) for designing your own blocks.

## Cover slide

The cover is built from the document's title, subtitle, and first image (see
[the cover](markup.md#the-cover)). These keys are set by the **Cover slide** control in the Use
view.

| Key                     | What it does                                                                                                | Values                                                                                                                            | Default   |
| ----------------------- | ----------------------------------------------------------------------------------------------------------- | --------------------------------------------------------------------------------------------------------------------------------- | --------- |
| `squisq-cover-slide`    | Whether the cover is shown                                                                                  | `true` or `false` (also `yes`/`no`, `on`/`off`, `show`/`hide`)                                                                    | `true`    |
| `squisq-cover-template` | How the cover looks                                                                                         | `cover` (hero cover), `title`, `sectionHeader`, `imageWithCaption` (needs a picture), `bigText`, `bigTextImage` (needs a picture) | `cover`   |
| `squisq-cover-duration` | Seconds the cover stays up in Video mode and video exports                                                  | `0` to `60`                                                                                                                       | `2`       |
| `squisq-cover-playback` | In an exported video, whether the story waits for the cover (`preroll`) or starts underneath it (`overlay`) | `preroll`, `overlay`                                                                                                              | `preroll` |

These apply in the editor, the player, and video exports. PowerPoint export also honors
`squisq-cover-slide`.

## Header and footer

A line of text at the top and bottom of every slide and page. The editor writes these keys from
**Header and footer**, next to **Document settings** in the toolbar.

| Key             | What it does                                    | Values          | Default | Applies    |
| --------------- | ----------------------------------------------- | --------------- | ------- | ---------- |
| `squisq-header` | Text at the top of every slide, page, and sheet | Inline Markdown | None    | Everywhere |
| `squisq-footer` | Text at the bottom of the same                  | Inline Markdown | None    | Everywhere |

```yaml
---
squisq-header: "**Acme** | Quarterly review"
squisq-footer: "{[date]} | Page {[page]} of {[pages]}"
---
```

Each value is one line of inline Markdown: bold, italics, links, and icons work. A `|` with a
space on each side splits the line into places:

| You write         | It shows                              |
| ----------------- | ------------------------------------- |
| `Acme`            | `Acme` centered                       |
| `Acme \| Q3`      | `Acme` on the left, `Q3` on the right |
| `Acme \| Q3 \| 4` | Left, center, and right               |
| `Acme \|`         | Left only                             |
| `\| Page 4`       | Right only                            |

A backslash before the pipe makes it text: `Q3 \| Q4` shows `Q3 | Q4`, centered.

Three placeholders are filled in where the line is shown:

| Placeholder      | Shows                                           |
| ---------------- | ----------------------------------------------- |
| `{[page]}`       | The slide or page number                        |
| `{[pages]}`      | How many slides or pages there are              |
| `{[date]}`       | Today's date, written out (`December 12, 2026`) |
| `{[date:short]}` | Today's date as numbers (`12/12/2026`)          |
| `{[date:iso]}`   | Today's date as `2026-12-12`                    |

Write a value that starts with `{` or `[`, or holds `: `, in quotes, as above. For two lines, use a
block:

```yaml
---
squisq-footer: |-
  Confidential
  Page {[page]} of {[pages]}
---
```

Where it shows:

- **Slides and video**: a thin band at the top and bottom of every slide, but not the cover. The
  cover is not counted: the first slide after it is slide 1, and `{[pages]}` counts the slides
  after it, whether the cover is a slide of its own or is drawn from the document's first section
  (a title and its opening sentence). To leave the band off one slide, tag the slide
  `{[content useHeaderFooter=false]}`.
- **Page view and HTML**: once above the document and once below it, as page 1 of 1.
- **Word and PDF**: the page header and footer. In Word the page number, page count, and date are
  live fields. [Paged documents](paged-documents.md) can change them from section to section.
- **PowerPoint**: the band on every slide but the cover, with a live slide number and date. The
  deck numbers its slides from the cover as 0, so the slide number matches the slideshow's.

Importing a Word document, a PDF with a running header or footer, or a PowerPoint deck that uses
its footer, date, and slide-number boxes writes these keys for you. EPUB books and dashboards do
not show them.

## Paged documents

These keys say exactly how pages look in Word, PDF and the editor's Document view. A document with
none of the first three exports as it always did. See [Paged documents](paged-documents.md) for their
settings.

| Key                     | What it does                                                           | Values                                     | Default              | Applies               |
| ----------------------- | ---------------------------------------------------------------------- | ------------------------------------------ | -------------------- | --------------------- |
| `squisq-page-setup`     | Paper size, margins, page numbers, numbered lines and rules            | [Settings](paged-documents.md#page-setup)  | None                 | Word, PDF, the editor |
| `squisq-paper-styles`   | Type, spacing, indents and numbering for each kind of paragraph        | [Styles](paged-documents.md#paper-styles)  | None                 | Word, PDF, the editor |
| `squisq-numbering`      | Numbers every level of headings or lists: I., A., 1. or 1., 1.1, 1.1.1 | [Schemes](paged-documents.md#numbering)    | None                 | Word, PDF, the editor |
| `squisq-citation-kinds` | The headings a list of sources has for each kind, and their order      | `{ standard: Standards, report: Reports }` | The kinds' own names | Everywhere            |

## Video and presentation

| Key                         | What it does                                                                        | Values                                                                                                                   | Default        | Applies                                             |
| --------------------------- | ----------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------ | -------------- | --------------------------------------------------- |
| `squisq-transform`          | The style chosen in Edit › **Summaries**, which turns the document into slides      | `documentary`, `magazine`, `data-driven`, `narrative`, `minimal`, `headings-and-features`, `dynamic-slides` (**Custom**) | None           | Editor (`dynamic-slides` travels with the document) |
| `squisq-captions`           | Captions in Video mode                                                              | `standard`, `social` (short, two-line captions), or `off`                                                                | `standard`     | Editor                                              |
| `squisq-video-loop`         | Whether Video mode starts over when it reaches the end                              | `true` or `false`                                                                                                        | `false`        | Editor                                              |
| `squisq-video-presentation` | Where timed video clips appear: behind the slide, filling the frame, or in a corner | `background`, `full-frame`, `picture-in-picture`                                                                         | `background`   | Everywhere                                          |
| `squisq-pip-size`           | Picture-in-picture size                                                             | `small`, `large`                                                                                                         | `small`        | Everywhere                                          |
| `squisq-pip-shape`          | Picture-in-picture shape                                                            | `square`, `wide`                                                                                                         | `square`       | Everywhere                                          |
| `squisq-pip-position`       | Picture-in-picture corner                                                           | `top-left`, `top-right`, `bottom-left`, `bottom-right`                                                                   | `bottom-right` | Everywhere                                          |

`squisq-captions` takes text, so write `off` rather than `false`. Summary styles never change
your Markdown; they change only what the Use view presents. See [Display modes](display-modes.md)
and [Narration](narration.md).

## Dashboards

These keys shape [Dashboard](dashboards.md) mode — the player's dashboard, the editor, and
dashboard image exports — and are set by the Layout, Style, and Title controls in the Use view.

| Key                        | What it does                                             | Values                                                                                                                                                                | Default |
| -------------------------- | -------------------------------------------------------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ------- |
| `squisq-dashboard-layout`  | Which arrangement of cells to use                        | `auto`, a built-in layout (`focus-1`, `split-2`, `hero-left`, `grid-2x2`, `hero-top`, `mosaic-5`, `grid-3x2`, `grid-3x3`, `grid-4x3`, `grid-4x4`), or one of your own | `auto`  |
| `squisq-dashboard-style`   | How each cell is dressed                                 | `basic`, `card`, `panel`, `accent`                                                                                                                                    | `basic` |
| `squisq-dashboard-title`   | Whether the document title runs across the top           | `true` or `false` (also `show`/`hide`)                                                                                                                                | `true`  |
| `squisq-dashboard-zoom`    | Whether short blocks get larger type to fill their cells | `auto` or `off`                                                                                                                                                       | `auto`  |
| `squisq-dashboard-layouts` | Your own layouts, stored in the document                 | See [Dashboards](dashboards.md)                                                                                                                                       | None    |

With `auto`, the dashboard picks the smallest built-in layout that fits your blocks. Blocks beyond
a layout's last cell aren't shown.

## Proofing

These keys control spelling and grammar checking in the editor (see
[proofing](editor.md#spelling-and-grammar)). They don't affect how the document looks anywhere.

| Key                       | What it does                               | Values                                                    | Default                       |
| ------------------------- | ------------------------------------------ | --------------------------------------------------------- | ----------------------------- |
| `squisq-proofing`         | Turns checking on or off for this document | `true` or `false` (also `yes`/`no`, `on`/`off`)           | The editor's own setting (on) |
| `squisq-proof-dialect`    | Which English spelling to check against    | `American`, `British`, `Australian`, `Canadian`, `Indian` | `American`                    |
| `squisq-proof-dictionary` | Words to accept in this document           | Words separated by commas or spaces                       | None                          |

**Add to document word list** in the proofing menu appends to `squisq-proof-dictionary` for you.
Because entries are split at spaces, each word of a name is added separately. Findings you
dismiss with **Ignore** are never written into the document.

## Page templates

| Key                      | What it does                                                  | Values                                                                                                                              | Default |
| ------------------------ | ------------------------------------------------------------- | ----------------------------------------------------------------------------------------------------------------------------------- | ------- |
| `squisq-output-template` | The HTML page template an app publishes this document through | A path relative to this document, a path starting with `/` from the top of its folder, or `none` to skip the app's default template | None    |

This key is read by apps that publish documents as HTML pages through a template, not by the demo
editor or the command line. See [HTML page templates](page-templates.md).

## Keys that tools write

You may see a few more keys in documents produced by importers and apps. They're managed for you;
leave them as they are.

| Key                                                                                           | Written by                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                          |
| --------------------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `squisq-outside-in`, `squisq-output`, `squisq-output-format`, `squisq-updatefrommarkdown`     | Apps that keep a Markdown source beside a Word, PowerPoint, PDF, Excel, CSV, or HTML file, to link the two                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                          |
| `squisq-summary-density`, `squisq-summary-supporting-slides`, `squisq-summary-section-titles` | The **Custom** summary designer: how long the summary is — `section` (one slide per section), `keypoints` (one to three slides per section, showing its key points; the default, and usually omitted), or `detailed`, `balanced`, `concise` (slides that follow the text every 64, 42 or 28 words); `false` when summaries add no supporting slides; and `true` when each section after the first opens on a title slide that shows only its heading. A document that holds `{[summary passage=…]}` blocks but no density was designed when `balanced` was the default and is read that way. The rest of the design is in the document as `{[summary]}` blocks — see [Accessory blocks](markup.md#accessory-blocks) |
| `squisq-presentation`, `squisq-presentation-hints`                                            | Older apps that saved a **Custom** summary's design here. Still read; the designer replaces `squisq-presentation-hints` with summary blocks the first time the design changes, and clears `squisq-presentation` when you change the summary style                                                                                                                                                                                                                                                                                                                                                                                                                                                                   |

Importing a PowerPoint deck also writes `squisq-theme`, `squisq-custom-themes`, and
`squisq-custom-templates` from the deck's own design; see [Import and export](import-export.md).

## Data

There are no frontmatter keys for data. Spreadsheets and CSV files are referenced from a block's
tag instead, such as `{[dataTable src=…]}`; see [data files](data-and-charts.md#data-files).
