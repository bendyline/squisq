/**
 * A document set on real pages: page setup, paper styles, sections with their
 * own page numbers, a contents table, sources and references.
 */
export const PAGED_DOCUMENT_SAMPLE = `---
title: Harbor Monitoring Plan
squisq-page-setup:
  size: letter
  margins: { top: 1in, right: 1in, bottom: 1in, left: 1.25in }
  footer: 'Harbor Monitoring Plan | | Page {[page]}'
squisq-paper-styles:
  body: { font: serif, size: 12pt, line: 18pt, align: justify }
  heading-1: { number: decimal, size: 15pt, line: 20pt, before: 18pt, after: 8pt }
  heading-2: { number: decimal, number-text: '#1.#2', size: 12pt, line: 18pt, before: 10pt, after: 4pt }
  quote: { line: 14pt, left: 0.5in, right: 0.5in }
  notice: { size: 10pt, line: 13pt, left: 0.25in, right: 0.25in }
squisq-citation-kinds: { standard: Standards, report: Reports }
---

:::::section{pages=lower-roman start=1}

::::columns-box{border="right bottom" widths="3 2"}
**Harbor Commission**\\
Water Quality Office\\
18 Quay Street

+++

**Plan 7**\\
Third edition\\
For public comment
::::

# Contents

::toc{depth=2}

# Works cited {.unnumbered}

::citations{group=kind}

:::::

:::::section{pages=decimal start=1}

# Purpose {#purpose}

Open this document in **Use › Document** to see its real pages. Word and PDF files have the same ones, with the same numbers in the contents, the sources and the references.[^pages]

This plan says where the harbor is measured, how often, and who answers for the figures. It follows :cite[*Sampling in Tidal Waters*]{#tidal kind=standard} and replaces the plan of the spring, whose stations are listed in :cite[the survey]{#survey kind=report full="*Spring Survey of the Inner Basin*"}.

# Stations {#stations}

## Fixed stations

Three stations are read every day at slack water. Each has a gauge, a sampler and a person with a key.

| Station | Depth | Read by |
| --- | ---: | --- |
| North pier | 4.2 m | Pier office |
| Fuel dock | 6.0 m | Dock crew |
| Outer buoy | 11.5 m | Survey boat |

## Stations by boat

Six more are read once a month, weather permitting. A missed reading is written down as missed. It is never filled in from the days around it, because :cite[the standard]{#tidal} counts an honest gap as a result.

> A gap in the record says that nobody looked. A figure made up to fill it says that somebody did.

# Reporting

Readings go out on the first working day of each month, in the order of the stations in section :ref{to=stations show=number} on page :ref{to=stations show=page}. The purpose of every figure is the one given on page :ref{to=purpose show=page}.

:::style{name=notice}
Figures are provisional until two people have signed for them.
:::

:::signature{name="Ines Moreau" title="Head of Water Quality" date="Issued March 4"}
:::

:::::

[^pages]: Notes stand at the foot of the page that calls for them, in Word and in the PDF alike.
`;
