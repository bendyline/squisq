---
template: pairs
description: The Pairs block shows two to six pairs as rows — myth and fact, problem and solution, question and answer.
---

# Pairs

Pairs is for things that answer each other: a myth and the fact that corrects it, a problem and its
fix, a question and its answer. Each pair is one row, so the audience reads across, not down.

```markdown preview
## Myths and facts about sleep

- Myth: You can catch up on lost sleep at the weekend
- Fact: Recovery takes days, and alertness lags behind
- Myth: Older people need less sleep
- Fact: They need about the same, but wake more often
- Myth: Snoring is harmless
- Fact: Loud snoring can be a sign of sleep apnea
```

Lines whose labels take turns, and questions each followed by an answer, are drawn this way
[automatically](../guide/markup.md#automatic-templates).

## How it reads your section

- **Labels that take turns** — `Myth:` then `Fact:`, `Problem:` then `Solution:`, as list items or
  as short paragraphs. The two labels head the columns.
- **Questions and answers** — a bold question with its answer in the next paragraph or on the same
  line, `Q:` and `A:` lines, or a list of questions each with one answer beneath it. The questions
  set bold, and no labels are needed.
- **A two-column table** — when you add the tag, each row is a pair and the header names the sides.
- **A line above** — a short sentence before the first pair sits under the headline.
- **Between the two sides** — an arrow when the left becomes the right (Problem and Solution), a
  colored bar otherwise.
- **More than six pairs** — shown as ordinary content, with nothing left out.

On a portrait stage each row stacks its two halves.

## Questions and answers

```markdown preview
## Common questions {[pairs build=items]}

**Is it free?**

Yes, for one user, with no time limit.

**Can I export my work?**

To Word, PDF, PowerPoint and plain HTML.

**Does it work offline?**

Everything except hosted video plays without a connection.
```

## From a table

```markdown preview
## What we heard, what we did {[pairs]}

| We heard                      | We did                       |
| ----------------------------- | ---------------------------- |
| The last ferry leaves too early | Boats now run until 11 pm  |
| There is nowhere to lock a bike | 40 racks at the east gate  |
```

## Parameters

```squisq-docs
template-params
```

## Tips

- One line a side is best. If the answers run to a paragraph, give each question its own slide.
- `build=items` is made for this block: pause on the question before the answer appears.

## Related

- [Compare](compare.md) — two whole lists face to face
- [Data Table](dataTable.md) — more than two columns
