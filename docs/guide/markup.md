---
title: How the format works
description: The Markdown Squiggly Square understands, how headings turn a document into blocks, how tags attach, and how templates are picked for you when you leave tags off.
---

# How the format works

A Squiggly Square document is a Markdown file. Everything you already know about Markdown still
works, and a file without a single tag is a complete, valid document. This page explains what
happens to that file when it's shown: how it splits into **blocks**, how a **tag** changes a
block's look, and how Squiggly Square picks a look for you when you don't.

## Markdown you already know

Squiggly Square reads CommonMark plus GitHub's extensions.

| You write                                | You get                                                                |
| ---------------------------------------- | ---------------------------------------------------------------------- |
| `#` to `######`                          | Headings, levels 1 to 6. Each one starts a block (see below).          |
| `**bold**`, `*italic*`, `~~struck~~`     | Bold, italic, strikethrough                                            |
| `` `code` ``                             | Inline code                                                            |
| `[text](https://…)`, a bare `https://…`  | Links; bare web addresses become links on their own                    |
| `![alt text](images/harbor.svg)`         | Images                                                                 |
| `-`, `*`, or `1.` at the start of a line | Bulleted and numbered lists, nested by indenting                       |
| `- [ ]` and `- [x]`                      | Task lists with checkboxes                                             |
| `>` at the start of a line               | Blockquotes                                                            |
| `> [!NOTE]` and four more kinds          | [Alerts](#alerts), with an icon and a color                            |
| A pipe table with a `---` row            | Tables; `:--`, `:-:`, and `--:` set column alignment                   |
| `[^1]` and `[^1]: The note.`             | Footnotes                                                              |
| `H<sub>2</sub>O`, `mc<sup>2</sup>`       | Subscript and superscript                                              |
| ` ``` ` fences                           | Code blocks; some fence languages draw pictures instead (below)        |
| `$x^2$`, `$$…$$`                         | Math, kept intact and shown as its TeX source in a code style          |
| `---` on its own line                    | A horizontal rule                                                      |
| Simple HTML                              | A safe subset: `<details>`, `<figure>`, `<mark>`, `<video>`, and so on |

> [!TIP]
> Subscript and superscript are written with `<sub>` and `<sup>`. A single tilde (`H~2~O`) is
> strikethrough in GitHub-flavored Markdown, not subscript.

Markdown works between HTML tags such as `<details>` and `</details>` when a blank line follows the
opening tags and another one comes before the closing tag.

A dollar sign followed by a number stays a dollar sign, so `$5 and $10` is prose, not math.
HTML that could run code or load other pages — scripts, styles, forms, and frames other than
recognized video players — is removed when the document is shown.

> [!NOTE]
> A colon and a word, as in `ratio:high` or `re:Invent`, is ordinary text. Only a word followed
> directly by a label or settings, as in `:term[the text]` or `:term{color=red}`, is read as a
> Markdown directive.

### Alerts

An alert sets something apart from the text around it. Write a blockquote whose first line is a
marker, the same way you would on GitHub:

```markdown preview
## Set up the reader

Install the app and sign in with your work account.

> [!NOTE]
> You need version 24 or later. Older versions open the file but cannot save it.

Then open the shared folder and choose a document.
```

There are five kinds, from least to most urgent: `[!NOTE]`, `[!TIP]`, `[!IMPORTANT]`, `[!WARNING]`
and `[!CAUTION]`. Each has its own icon and takes its color from the theme.

- **A title of your own** — put it after the marker: `> [!TIP] Shortcut`. The alert's text starts on
  the next line.
- **More than a sentence** — an alert can hold paragraphs, lists and code, like any blockquote.
- **The block form** — `:::note`, the text, then `:::` on a line of its own means the same thing, and
  `:::note[Shortcut]` gives it a title. `info`, `hint` and `danger` are read as note, tip and caution.
- **A slide to itself** — when a section holds one alert and nothing else, it becomes a
  [Callout](../blocks/callout.md).

Alerts stay alerts everywhere: on slides and pages, in the Document view, and in Word, PDF,
PowerPoint, EPUB and HTML exports.

### Picture fences

A few fence languages draw a picture instead of showing code. They need no tag and can sit
anywhere in a block's body:

| Fence           | Draws                                                                                                  |
| --------------- | ------------------------------------------------------------------------------------------------------ |
| ` ```diagram `  | A box-and-line diagram from ASCII art — see [box diagrams](diagrams.md#box-diagrams)                   |
| ` ```tree `     | A file or outline tree — see [trees](diagrams.md#trees)                                                |
| ` ```timeline ` | A timeline of dated events — see [timelines](diagrams.md#timelines)                                    |
| ` ```mermaid `  | A [Mermaid](https://mermaid.js.org) diagram — see [Mermaid](diagrams.md#mermaid)                       |
| ` ```svg `      | Your own SVG drawing, cleaned up and shown as a picture — see [SVG pictures](diagrams.md#svg-pictures) |

Diagram, tree, and timeline art is also recognized in untagged and `text` fences. A fence with
`json data` or `yaml data` in its info string feeds structured values to the block's template;
the [block pages](../blocks/index.md) say which templates use one.

## How a document becomes blocks

Squiggly Square splits your document at its headings. **Each heading starts a block**: the
heading, plus everything under it up to the next heading. In a slideshow every block is a slide;
on a page every block is a section; on a dashboard every block is a cell.

```markdown preview
# Harbor Survey 2026

A season of measurements from the north breakwater.

## Why we measured

Silt has been building up along the north wall since the winter storms. This survey sets a baseline for next year's dredging plan.

## What we found

The main channel is shallower than it was a decade ago, and the berths by the fish market are shallowest of all.
```

Step through the preview: three headings, three slides. None of them has a tag, so each shows
its heading and its full body.

### Heading levels and nesting

Every heading starts a block, whatever its level. A deeper heading nests under the shallower
heading before it — `###` under `##`, `##` under `#` — and that nesting is what page view uses
for its heading sizes and outline. In a slideshow the nesting doesn't merge anything: each
heading, at any depth, is still its own slide, in document order.

```markdown preview
## Equipment

The survey used two instruments.

### Echo sounder

A single-beam sounder mounted on the harbor launch, sampling ten times a second.

### Tide gauge

A pressure gauge at the fuel dock, logged every five minutes and used to correct each depth.
```

The exception is the container blocks `{[diagram]}`, `{[drawing]}`, and `{[layout]}`: their
child headings are the nodes, shapes, or layers inside them, not slides of their own. See
[Drawing](../blocks/drawing.md) and [Layout](../blocks/layout.md).

### Accessory blocks

A heading tagged `{[summary]}`, `{[flashcard]}` or `{[quiz]}` starts an **accessory block**: side
information about the section it sits under, kept in the document where you can read it but never
shown as a slide, narrated, captioned, or exported. A summary holds the wording of one of that section's slides in a
**Custom** summary — its heading is the slide's headline, its first list the slide's points:

```markdown
## What we found

Depths at the east quay fell by a meter since the last survey.

### The east quay is a meter shallower {[summary]}

- Dredging is due before next winter
- Larger vessels should use the west berth
```

An accessory block runs to the next heading at its level or shallower, so everything under its
heading — including deeper headings — is part of it. Put it after the section's own text and
before the section's first sub-section; text written after it belongs to it. At the top of a
document it is about the text before the first heading.

The summary designer writes these for you (see the Summaries view in the
[editor guide](editor.md)), and the editor folds them out of the way: one collapsed row per
section in Write, a folded block in Source. Their tag settings are:

| Setting         | Meaning                                                                                             |
| --------------- | --------------------------------------------------------------------------------------------------- |
| (none)          | The section's opening slide. Your wording stays when you change the section's text                  |
| `passage=<key>` | The slide made from that passage                                                                    |
| `at=<n>`        | The sentence its slide begins at (0: a title slide); after a text edit the summary goes there       |
| `length=<name>` | The summary length it was made at, while the document uses another; it applies again at that length |
| `origin=ai`     | Suggested by AI. A summary without it is your own wording, which wins over AI                       |
| `layout=<name>` | The slide's layout, when it fits; `center`, `xAxis` and `yAxis` set what a hub or a matrix draws    |
| `points=none`   | No points. Without it, and without a list, the slide's points are automatic                         |
| `hidden=true`   | Leaves the slide out of the presentation. With nothing else set, the heading only names the slide   |
| `of=<id>`       | The section it is about, where it cannot sit under it (a level-6 heading, a section made by a tag)  |

A section's own summary settings go on its heading: `slideLayout=`, `supportingSlides=` and `slideCount=` (see
[Summary settings](tags.md#summary-settings)). `slideLayout=feature` on a chart, table, diagram
or other picture block draws it on the last slide of the section before it instead of a slide of
its own.

#### Study cards

`{[flashcard]}` and `{[quiz]}` hold study cards about their section, studied in the
[Flashcards](display-modes.md#flashcards) view and made in the Study cards view (see the
[editor guide](editor.md)):

```markdown
## Photosynthesis

Plants turn light into sugar in their leaves.

### What do plants make from light? {[flashcard]}

Sugar, which stores the energy.

### Where does photosynthesis happen? {[quiz]}

- [ ] In the roots
- [x] In the leaves
- [ ] In the flowers

The leaves hold the chlorophyll that catches light.
```

- **Flashcard:** the heading is the question; everything under it is the answer.
- **Quiz question:** the heading is the question; the first list is the choices, as a checklist
  with exactly one ticked; a paragraph after the list explains the right answer. A question with
  no tick, two ticks or fewer than two choices is shown "to fix" and left out of the deck.
- Cards are flat: a heading inside a card is part of it and never shown, and a question cannot
  end in `{…}`.

A card made by AI in the Study cards view carries `origin=ai` and `passage=<key>`, the key of its
section's text when it was made. When the section's text changes, the card stays in the deck and
the Study cards view marks it **Section changed**, to keep or make again. Renaming the heading or
re-wrapping lines changes nothing. A card you edit in the Study cards view becomes yours; one
edited in Write or Source keeps its AI mark until you keep it (or delete the two settings). The
optional `key=<name>` setting pins a card's identity; without it a card is known by its kind and
question.

### Content before the first heading

Anything above your first heading becomes a block of its own with no heading. It shows as a
plain content slide and as the opening section of a page.

```markdown preview
Prepared for the Harbor Commission, spring session.

## Summary

The channel needs dredging before next winter.
```

### The cover

Squiggly Square builds a **cover** for the document from:

- **Title** — the frontmatter `title`, else the first of your shallowest headings (usually the
  `#` heading), else the file name.
- **Subtitle** — the frontmatter `subtitle`, else the first paragraph under that heading.
- **Picture** — the first image anywhere in the document.

The cover opens the slideshow and video, and heads the page. Turn it off, or choose how it looks,
with the editor's **Cover slide** control or the `squisq-cover-*` keys in
[frontmatter](frontmatter.md). (The live examples in these docs leave the cover out.)

### Frontmatter

A block of `key: value` lines between two `---` lines at the very top of the file is
**frontmatter**. It holds settings for the whole document — its title, theme, and so on — and is
never shown as content.

```markdown
---
title: Harbor Survey 2026
squisq-theme: documentary
---

# Harbor Survey 2026
```

Every key Squiggly Square reads is listed in [Frontmatter](frontmatter.md).

## Attaching a tag

A **tag** at the end of a heading chooses that block's **template** — the design it's drawn
with. Tags are written in "squiggly square" brackets:

```markdown preview
## The busiest season on record {[statHighlight]}

**1,284** boats passed the breakwater between March and June.
```

The tag must come **last** on the heading line. `## The {[quote]} section` is not a tag; the
text stays in the heading. A tag may carry parameters, and it can share the end of the heading
with a `{#id}` attribute block in either order. The [tag reference](tags.md) covers the full
syntax; the [block gallery](../blocks/index.md) shows every template.

The template only changes how the block is _presented_. The heading and body are still ordinary
Markdown, so delete the tag and you're left with the same text.

A template that has nothing to draw shows the section as ordinary content instead. A
`{[twoColumn]}` with no columns, a `{[photoGrid]}` or `{[imageWithCaption]}` with no picture, a
`{[list]}` over a paragraph: each keeps its heading and body on the slide and the page, never a
blank frame and never sample values in place of yours.

## Automatic templates

You don't have to tag every heading. When a heading has no tag, Squiggly Square looks at what's
under it, and when the body is clearly one kind of thing it picks the matching template:

| When the body is…                                                      | You get                                                                                              |
| ---------------------------------------------------------------------- | ---------------------------------------------------------------------------------------------------- |
| One ASCII box diagram fence                                            | [Diagram](../blocks/diagram.md)                                                                      |
| One ASCII timeline fence                                               | [Timeline](../blocks/timeline.md)                                                                    |
| One ASCII tree fence                                                   | [Tree](../blocks/tree.md)                                                                            |
| One [alert](#alerts)                                                   | [Callout](../blocks/callout.md)                                                                      |
| Two titled lists                                                       | [Compare](../blocks/compare.md)                                                                      |
| Three to five titled lists                                             | [Groups](../blocks/groups.md)                                                                        |
| Lines that answer each other (Myth and Fact, question and answer)      | [Pairs](../blocks/pairs.md)                                                                          |
| A short passage and one table, code sample or quotation                | [Insight](../blocks/insight.md)                                                                      |
| One table                                                              | [Data Table](../blocks/dataTable.md)                                                                 |
| One video — a video file or a YouTube or Vimeo link — and nothing else | [Video with Caption](../blocks/videoWithCaption.md)                                                  |
| Two to four images, and nothing else                                   | [Photo Grid](../blocks/photoGrid.md)                                                                 |
| Paragraphs that include an image                                       | [Left Feature](../blocks/leftFeature.md) and [Right Feature](../blocks/rightFeature.md), alternating |
| One blockquote                                                         | [Quote](../blocks/quote.md)                                                                          |
| A short line built around a figure (`18%`, `$2.3M`, `3×`)              | [Stat Highlight](../blocks/statHighlight.md)                                                         |
| One list, or a short line and a list                                   | [List](../blocks/list.md), or [the drawing its shape suggests](#lists-that-draw-themselves)          |

The rules are deliberately strict: the body must be _only_ what the table describes, and short
enough to draw without leaving anything out. A section with two tables, or a list between two long
paragraphs, keeps the default and shows everything as written.

A **titled list** is a list with a line of its own above it: a bold line, a line that ends in a
colon, or a few plain words. One list whose items each hold a list counts the same way.

```markdown preview
## Catch by species

| Species  | Tonnes |
| -------- | -----: |
| Herring  |    412 |
| Cod      |    198 |
| Mackerel |    155 |

## Repairs

**Done**

- East quay fenders
- Harbor lights

**Next**

- The slipway winch
- Crane inspection

## The skipper's view

> Thirty years on this water, and I've never seen the herring run this early. — Marta Lind, skipper of the Ellen Rose

## Highlights

- Earliest herring run on record
- Two new berths opened on the east quay
- No lost-time accidents all season

## Traffic

**18%** more boats than last spring

## The new east quay

![The east quay at dawn](images/harbor.svg)

Two berths opened in April, giving the herring boats somewhere to land when the fish market is full.
```

None of those headings has a tag, yet each section gets a fitting design.

**Automatic templates are never written into your file.** They're worked out fresh every time the
document is shown, so your Markdown stays exactly as you wrote it, and if you change a section's
content its template follows. A tag you write yourself always wins.

When nothing matches, the block keeps the default: in slides, a content slide with the heading
and the complete body; on a page, a prose section.

### Lists that draw themselves

A list says "here are some things". Its heading and its items usually say more — that the things
happen in order, come round again, sit inside one another, or are numbers — and when they do, the
list is drawn as that instead of as bullets:

| When the list…                                                               | You get                                        |
| ---------------------------------------------------------------------------- | ---------------------------------------------- |
| Is numbered, or its heading names steps ("How to…", "Stages of…")            | [Process](../blocks/process.md)                |
| Opens every item with a date, in order                                       | Process, drawn as a timeline                   |
| Sits under a heading that says it repeats ("The water cycle")                | [Cycle](../blocks/cycle.md)                    |
| Is all figures with what they measure (`95%: coverage needed`)               | [Key Numbers](../blocks/stats.md)              |
| Has figures that shrink item by item, or a heading that names a funnel       | [Funnel](../blocks/funnel.md)                  |
| Sits under a heading that names nested parts ("Layers of the Earth")         | [Layers](../blocks/layers.md)                  |
| Sits under a heading that names a hierarchy ("Chain of command")             | [Pyramid](../blocks/pyramid.md)                |
| Has two sets and an item labelled `Both:`                                    | [Venn](../blocks/venn.md)                      |
| Has two items that are opposites (`Pros:` / `Cons:`), or a heading with "vs" | [Cards](../blocks/cards.md), set as a contrast |
| Has four items under a heading that names a matrix ("SWOT", "2×2")           | [Matrix](../blocks/matrix.md)                  |
| Has labelled items under a heading that names what they share ("Causes of…") | [Hub](../blocks/hub.md)                        |
| Has items written `Label: detail`                                            | [Cards](../blocks/cards.md)                    |

```markdown preview
## How the tide table is made

1. Record: the gauge logs the water level every six minutes
2. Analyse: a year of readings gives the harbor's tidal pattern
3. Predict: the pattern is run forward for the year ahead

## The season in numbers

- 412 tonnes: of herring landed
- 18%: more boats than last spring
- 2 berths: opened on the east quay
```

A drawing is only chosen when the list itself makes the relationship clear, and never when it
would lose something: a list with more than six items, with links, pictures or task boxes in it, or
with sub-items more than one level deep stays a list. Where the order matters and the items don't settle
it — is the first layer the core or the crust? — the list stays a list too, and the drawing is
offered in the editor's template picker instead. Sub-items become the points beneath their item, and
a short sentence above the list becomes the line under the headline:

```markdown preview
## How the pier gets built

Work starts in March and never closes the ferry.

1. Survey
   - Count trips at six points
   - Map the drains
2. Build
   - One lane at a time
3. Open
```

To keep every list a plain list, and to leave the shapes made of several parts (Compare, Groups,
Pairs and Insight) as ordinary content, set `squisq-auto-templates: structural` in the frontmatter.
Tables, pictures, quotations, alerts and diagrams still get their templates.

### Turning automatic templates off

To show every untagged heading with the default design, add this to the document's frontmatter:

```markdown preview
---
squisq-auto-templates: false
---

## Highlights

- Earliest herring run on record
- Two new berths opened on the east quay
```

The values `false`, `off`, `no`, and `0` turn it off; `structural` keeps
[lists as lists](#lists-that-draw-themselves) and leaves the rest on. On the command line, pass
`--no-auto-templates` to `squisq convert` or `squisq video` (see [CLI](cli.md)).

## Tags in a section's body

Tags belong on headings, but a tag placed at the **end of a section's body** is understood too —
the shape AI assistants often produce. When a heading has no tag and the last thing under it is a
tag, either on its own line or at the end of the last paragraph, that tag becomes the section's
tag:

```markdown preview
## Volunteers this season

A record turnout for the spring cleanup along the breakwater.

{[statHighlight stat="214" description="volunteers joined the spring cleanup"]}
```

The tag is taken out of the body, so it never shows as text. Your file is left as it is until you
change that block's template or parameters in the editor; then the editor moves the tag up onto
the heading, where it belongs.

This only applies to a single tag at the very end. When a section's body holds two or more tags
on lines of their own, or a tag followed by more content, each tag starts a heading-less block
instead — see [standalone tags](tags.md#standalone-tags).

## One document, many renditions

The same Markdown is presented differently depending on where it's shown. Here is one section in
a slideshow:

```markdown preview
## Dredging plan {[leftFeature]}

![The north breakwater](images/harbor.svg)

Work starts in October, when the herring boats are out, and moves from the fuel dock toward the harbor mouth. The channel stays open throughout.
```

And the same section on a page:

```markdown preview=page
## Dredging plan {[leftFeature]}

![The north breakwater](images/harbor.svg)

Work starts in October, when the herring boats are out, and moves from the fuel dock toward the harbor mouth. The channel stays open throughout.
```

Slides are a fixed size, so a template places the picture and text to fit one screen. A page
scrolls, so its sections grow to fit their content and follow the theme's page design. Office
exports go further still: Word and PDF keep the Markdown structure (headings, paragraphs,
tables), while PowerPoint gets one designed slide per block.

Some templates show only part of a section's body — a quote block shows the quote, a stat block
shows the number — on slides and on the designed page alike. The rest isn't lost: it stays in
your file, and the **Document** view and Word and PDF exports show the whole section. Each
[block page](../blocks/index.md) says how much of the body its template shows.

See [Display modes](display-modes.md) for every way to present a document, and
[Page view](page-mode.md) for how pages are designed.
