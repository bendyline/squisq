---
template: callout
description: The Callout block fills a slide with one alert — a note, tip, important point, warning or caution — with its icon and color.
---

# Callout

Callout is an [alert](../guide/markup.md#alerts) with a slide to itself: the icon and color say what
kind it is before anyone reads a word. Use it for the thing people must know before they go on.

```markdown preview
## Before you upgrade

> [!WARNING]
> Back up the **project folder** first. The new format cannot be opened by older versions.
```

A section whose whole body is one alert is drawn this way
[automatically](../guide/markup.md#automatic-templates). An alert among other paragraphs stays where
you put it, inside the text.

## How it reads your section

- **The alert** — `> [!NOTE]`, `> [!TIP]`, `> [!IMPORTANT]`, `> [!WARNING]` or `> [!CAUTION]`, or a
  `:::note` block. Its kind picks the icon and the color, which come from the theme.
- **A title of your own** — words after the marker, as in `> [!TIP] Shortcut`, replace the kind's
  name.
- **More than a sentence** — paragraphs and a short list are kept. A very long alert is shown as
  ordinary content.
- **The heading** — the headline above the alert.

## Every kind

```markdown preview
## Good to know

> [!NOTE]
> The office is closed on the first Monday of May.

## A quicker way

> [!TIP] Shortcut
> Press the key twice to open the last file you worked on.

## One thing to remember

> [!IMPORTANT]
> Badges are checked at the east gate from 1 June.

## Before you delete

> [!CAUTION]
> Deleting a workspace removes it for everyone. It cannot be undone.
```

## Parameters

```squisq-docs
template-params
```

## Tips

- Choose the kind by what happens if someone misses it: nothing much (note, tip), confusion
  (important), lost work (warning), harm that can't be undone (caution).
- One alert a slide. A run of warnings teaches people to skip them.

## Related

- [Alerts](../guide/markup.md#alerts) — the same five kinds inside ordinary text
- [Key Point](keyPoint.md) — the sentence that matters, without the alarm
