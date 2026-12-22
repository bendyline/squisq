---
template: twoColumn
description: The Two Column block sets two short items side by side — two options, a before and after, a this-or-that — each with a label and a line of detail.
---

# Two Column

Two Column puts two things next to each other so the audience compares them at a glance: two
proposals, two eras, the problem and the fix. Each column gets a large label and a short line of
detail. When the labels say one becomes the other — Before and After, Then and Now — an arrow stands
between them.

Use it when the comparison is in words. When each side has several points, use
[Compare](compare.md). When it's in numbers, use
[Comparison Bar](comparisonBar.md); when each side needs a paragraph and a picture, use a pair of
[Left Feature](leftFeature.md) and [Right Feature](rightFeature.md) slides.

```markdown preview
## Two routes to the ferry {[twoColumn header="Two routes to the ferry" left="Tram|Extend the line along Harbor Street" right="Shuttle|An electric loop every eight minutes"]}
```

## How it reads your section

The columns come from the tag, from a [data fence](#from-a-data-fence), or from a list of exactly
two items in the body:

- **`left=` and `right=`** — each column, written `"Label|Detail"`: the text before the `|` is the
  large label, the text after it the smaller line beneath.
- **A two-item list** — when the tag names no columns, each item is one: `Label: detail` gives the
  label and the line beneath it, and a short item is a label on its own. See
  [From a list](#from-a-list).
- **`header=`** — the title above the columns. Without it, the heading is the title.
- **`mark=`** — what stands between the columns: `arrow`, `vs` or `none`. Left out, it is an arrow
  for labels such as Before and After, and nothing for two equal options.
- **Other body text** — not drawn. It still counts toward the slide's timing and the
  [Narrate](../guide/display-modes.md#narrate) script, and stays in Word, PDF, and EPUB exports.

A section with no columns at all — no `left=` and `right=`, no data fence, no two-item list — is
shown as ordinary content, heading and body, instead of two empty panels.

[Page view](../guide/display-modes.md#page) shows the two columns as a pair of cards under the
same title.

## Examples

### Before and after, in your own colors

Both columns take the theme's accent. When the labels say more, so do the colors: the side something
changes from steps back to gray, and a side for and a side against are green and red. `leftColor` and
`rightColor` replace them with your own, on each column's label and the rule above it.

```markdown preview
## Parking reform {[twoColumn header="What changes on Main Street" left="Before|212 free spaces, two-hour limit" right="After|180 metered spaces, 40 bike racks" leftColor=orange rightColor=teal]}
```

### Labels only

The detail after `|` is optional.

```markdown preview
## Then and now {[twoColumn header="The Harbor Street pier" left=1962 right=2027]}
```

### From a list

Two list items are two columns, so the comparison can stay plain Markdown.

```markdown preview
## Two routes to the ferry {[twoColumn]}

- Tram: Extend the line along Harbor Street
- Shuttle: An electric loop every eight minutes
```

### From a data fence

A `json data` fence in the body can supply the same values, which keeps a long tag readable. The
fence itself is never drawn.

````markdown preview
## Two routes {[twoColumn]}

```json data
{
  "header": "Two routes to the ferry",
  "left": { "label": "Tram", "sublabel": "Extend the line along Harbor Street" },
  "right": { "label": "Shuttle", "sublabel": "An electric loop every eight minutes" }
}
```
````

### Portrait

On a tall stage the columns stack, and an arrow between them points down.

```markdown preview aspect=portrait
## Our plan {[twoColumn header="Our plan" mark=arrow left="Phase one|Restore the wetland, 2027" right="Phase two|Open the boardwalk, 2028"]}
```

## Parameters

```squisq-docs
template-params
```

The label and detail are split at the first `|`. Without `leftColor` or `rightColor` a column's color
comes from its label; scheme names come from the theme (see
[color schemes](../guide/themes.md#color-schemes)). In a `json data` fence, each column is an object
with `label` and an optional `sublabel` — the format is described under "Structured data fences" in
the [format specification](../SquigglySquare.md).

## Tips

- Keep labels to a word or two and details to one line. The columns are wide, but they are made
  for contrast, not paragraphs.
- An arrow implies a direction — old to new, problem to fix. Add `mark=vs` when the two compete.
- Quote any value that has a space in it: `left="Phase one|Restore the wetland"`.

## Related

- [Compare](compare.md) — two lists of points, face to face
- [Comparison Bar](comparisonBar.md) — two numbers as proportional bars
- [List](list.md) — three or more items
- [Left Feature](leftFeature.md) — a picture beside a paragraph
- [Tags](../guide/tags.md) — how tag values and quoting work
