---
template: compare
description: The Compare block sets two titled lists against each other as facing panels — pros and cons, before and after, one option and another.
---

# Compare

Compare takes a section with two titled lists and stands them face to face, a panel each. It is for
two sides that each have several points: pros and cons, do and don't, before and after, this option
or that one.

When each side is a word and a short line, use [Two Column](twoColumn.md). When there are three or
more lists, use [Groups](groups.md).

```markdown preview
## Remote or office?

**Remote**

- No commute, so two hours back a day
- Hiring from anywhere
- Quiet focus time

**Office**

- Faster feedback on early work
- Easier onboarding for new people
- Shared tools and space
```

You don't need the tag: a section made of two titled lists is drawn this way
[automatically](../guide/markup.md#automatic-templates). Add `{[compare]}` to ask for it by name or
to set one of the parameters below.

## How it reads your section

- **Two titled lists** — a title is a bold line, a line that ends in a colon, or a few words on
  their own above a list. One list whose two items each hold a list works too.
- **The line above** — a short sentence before the first title sits under the headline.
- **The line below** — a sentence after the last list closes the slide.
- **What stands between them** — a "vs" when your heading or your titles set the two against each
  other, an arrow when the titles say one becomes the other (Before and After), and nothing when the
  two lists only sit side by side. `mark=` overrides it.
- **For and against** — titles such as Pros and Cons or Do and Don't turn the bullets into green
  ticks and red crosses.
- **Links and emphasis** — kept in every point.
- **Too much to fit** — a section with more than about seven points a side, or very long ones, is
  shown as ordinary content instead, with nothing left out.

[Page view](../guide/display-modes.md#page) shows the two lists as a pair of cards.

## Examples

### Pros and cons

```markdown preview
## Should we move to the new platform?

We weighed both sides with the ops team last week.

**Pros**

- Costs a third less to run
- Builds finish in half the time
- One place for logs and alerts

**Cons**

- Two weeks of migration work
- Everyone relearns the console
```

### Before and after, one side at a time

`build=items` brings in one side, then the other.

```markdown preview
## What changed on Main Street {[compare build=items]}

- Before
  - 212 free parking spaces
  - One bus an hour
- After
  - 180 metered spaces and 40 bike racks
  - A bus every ten minutes
```

## Parameters

```squisq-docs
template-params
```

## Tips

- Give both sides about the same number of points. An uneven pair reads as an argument for the
  longer one.
- Keep points to one line where you can; the type grows when they are short.

## Related

- [Two Column](twoColumn.md) — two labels with one line each
- [Groups](groups.md) — three to five titled lists
- [Pairs](pairs.md) — two sides that answer each other line by line
- [Comparison Bar](comparisonBar.md) — two numbers
