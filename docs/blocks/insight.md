---
template: insight
description: The Insight block sets a takeaway beside the table, list, code sample or quotation that shows it, and draws a table of numbers as a chart.
---

# Insight

Insight is the "so what" beside the proof. Write a sentence or two and the one thing that backs them
up — a table, a list, a code sample or a quotation — and the block sets the words on one side and
the evidence on the other. A table whose columns are comparable numbers is drawn as a chart.

```markdown preview
## Revenue doubled in a year

Growth came from the Team plan, which now brings in more than every other plan together.

| Quarter | Revenue ($M) |
| ------- | -----------: |
| Q1      |          1.2 |
| Q2      |          1.6 |
| Q3      |          2.1 |
| Q4      |          2.5 |
```

A section with a short passage and one table, code sample or quotation is drawn this way
[automatically](../guide/markup.md#automatic-templates).

## How it reads your section

- **The words** — every paragraph, up to about sixty words, beside a rule in the accent color. Text
  after the evidence sits under the takeaway.
- **A table** — a chart when its columns are numbers that can share a scale, with every value
  labeled; otherwise the table itself. Set `chart=none` to keep the table, or `chart=bar`,
  `chart=column` or `chart=line` to choose.
- **A list** — its points in a panel. A short line above a list is that list's introduction, so
  [the list's own drawing](../guide/markup.md#lists-that-draw-themselves) wins unless you add the tag.
- **Code** — set in a panel, line breaks kept.
- **A quotation** — with its attribution, when it ends in a line that starts with a dash.
- **`side=left`** — puts the evidence first.
- **Too much to fit** — longer prose, or a table too large for half a slide, is shown as ordinary
  content, with nothing left out.

On a portrait stage the words sit above the evidence.

## Examples

### Code

```markdown preview
## One command installs everything {[insight]}

The installer checks your version, fetches the packages and runs the setup script.

    npm create squisq@latest my-deck
    cd my-deck
    npm run dev
```

### A quotation, on the left

```markdown preview
## What the pilot told us {[insight side=left]}

The six-week pilot ran with forty nurses on two wards. Handover notes got shorter, and more of them were read.

> It gave us back the first ten minutes of every shift.
>
> — Dana Ortiz, ward lead
```

## Parameters

```squisq-docs
template-params
```

## Tips

- Make the heading the conclusion ("Revenue doubled in a year"), not the subject ("Revenue").
- One claim, one piece of evidence. Two tables are two slides.

## Related

- [Column Chart](columnChart.md) and the other charts — the chart on its own, full size
- [Data Table](dataTable.md) — the table on its own
- [Quote](quote.md) — the words on their own
