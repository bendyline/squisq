---
template: groups
description: The Groups block shows two to five titled lists side by side as columns, each with its own points.
---

# Groups

Groups puts several titled lists side by side, a column each under a colored rule: the plans you
sell, the teams on a project, the phases of a season with what happens in each. Use it when every
heading has more than one point under it. When each has a single line, use [Cards](cards.md).

```markdown preview
## Three plans

**Free**

- One user
- 1 GB of storage
- Community help

**Team**

- Ten users
- 100 GB of storage
- Email help within a day

**Company**

- Unlimited users
- Single sign-on
- A named contact
```

A section with three to five titled lists is drawn this way
[automatically](../guide/markup.md#automatic-templates); two are drawn as a
[Compare](compare.md).

## How it reads your section

- **Titled lists** — a bold line, a line that ends in a colon, or a few words on their own above
  each list. One list whose items each hold a list of their own works too.
- **The line above and the line below** — a short sentence before the first title sits under the
  headline, and one after the last list closes the slide.
- **Numbered lists** — keep their numbers.
- **Layout** — up to three columns sit in a row. Four or five wrap to a second row when that lets
  the words set larger. On a portrait stage the lists stack.
- **Too much to fit** — a section too long for columns is shown as ordinary content, with nothing
  left out.

[Page view](../guide/display-modes.md#page) shows a grid of cards.

## One list with lists inside it

```markdown preview
## Who does what {[groups build=items]}

1. Survey
   - Count trips at six points
   - Map the drains
2. Design
   - Draw the promenade
   - Test it with a rope line
3. Build
   - Close one lane at a time
   - Keep the ferry open
```

## Parameters

```squisq-docs
template-params
```

## Tips

- Three points a column reads best. Past five, consider a slide per group.
- Write the points of every group in the same order, so the eye can compare across.

## Related

- [Compare](compare.md) — exactly two lists, face to face
- [Cards](cards.md) — ideas with one line each
- [Data Table](dataTable.md) — the same facts about every column
