/**
 * Content-first template.
 *
 * Unlike visual-summary templates, this template deliberately preserves the
 * complete plain-text projection of a Markdown block. It is intended as the
 * loss-averse first pass for generated decks; authors can replace it with a
 * more visual template after validation and preview.
 */

import { taskMarker, type Layer, type TextParagraph } from '../../schemas/Doc.js';
import type { ContentBlockInput, TemplateContext } from '../../schemas/BlockTemplates.js';
import { readAlert } from '../../markdown/alerts.js';
import type {
  MarkdownBlockNode,
  MarkdownList,
  MarkdownNode,
  MarkdownTable,
} from '../../markdown/types.js';
import { extractPlainText, getChildren } from '../../markdown/utils.js';
import { alertAccents } from '../../schemas/alertStyle.js';
import { planContentBuilds } from '../builds.js';
import {
  isMaterializedMediaNode,
  isPictureParagraph,
  markdownBlockSeparatorLines,
  renderMarkdownBlocksHtml,
} from '../templateInputs.js';
import {
  getThemeFont,
  shouldUseShadow,
  textMarginPct,
  themedFontSize,
} from '../utils/themeUtils.js';
import {
  createBackgroundLayer,
  estimateProseLineCount,
  estimateWrappedLineCount,
} from './captionUtils.js';
import { fitWrapWidth } from './featureBlock.js';

/**
 * Slide text reads a wrapped source line as one line: the text layer turns
 * every newline into a line break, and a soft-wrapped bullet broke
 * mid-sentence on a PPTX slide. Hard breaks stay line breaks.
 */
const SLIDE_TEXT = { softBreaks: 'space' } as const;

function bodyNodes(context: TemplateContext): MarkdownBlockNode[] {
  if (context.block?.summaryMode === 'headings-and-features') return [];
  // A summary's tables and diagram fences are its features, drawn beside its
  // words (`appendRichContentLayers`), never repeated as body text.
  const summary = !!context.block?.summaryMode;
  return (context.block?.contents ?? []).filter(
    // Mermaid source, hosted-video links and picture-only paragraphs are
    // already materialized as visual layers (a diagram, a player, the picture
    // itself). Repeating them as prose makes the loss-averse default noisy
    // without preserving any additional meaning — a pasted picture's alt text
    // is just its generated file name. A footnote's definition belongs in the
    // speaker notes, where the PPTX export puts it, not in the slide's text.
    (node) =>
      node.type !== 'footnoteDefinition' &&
      !isMaterializedMediaNode(node) &&
      !isPictureParagraph(node) &&
      !(summary && (node.type === 'table' || node.type === 'code')),
  );
}

/** A list as structured paragraphs, each item with its depth and marker. */
export function listParagraphs(list: MarkdownList, level = 0): TextParagraph[] {
  const ordered = Boolean(list.ordered);
  return list.children.flatMap((item, index) => {
    const ownText = item.children
      .filter((node) => node.type !== 'list')
      .map((node) => extractPlainText(node, SLIDE_TEXT).trim())
      .filter(Boolean)
      .join(' ');
    const checked = typeof item.checked === 'boolean' ? { checked: item.checked } : {};
    const paragraphs: TextParagraph[] = ownText
      ? [
          {
            text: ownText,
            list: {
              ordered,
              level,
              ...(ordered ? { number: (list.start ?? 1) + index } : {}),
              ...checked,
            },
          },
        ]
      : [];
    for (const child of item.children) {
      if (child.type === 'list') paragraphs.push(...listParagraphs(child, level + 1));
    }
    return paragraphs;
  });
}

/**
 * A table as one paragraph: its plain rows as `text` (unchanged for every
 * plain consumer) and its cells as `table`, so a PPTX deck can write the
 * native table the slideshow draws instead of lines of spaced words.
 */
function tableParagraph(table: MarkdownTable): TextParagraph {
  const cells = (row: MarkdownTable['children'][number] | undefined) =>
    (row?.children ?? []).map((cell) => extractPlainText(cell).trim());
  const [head, ...body] = table.children;
  return {
    text: extractPlainText(table),
    table: {
      header: cells(head),
      rows: body.map((row) => cells(row)),
      ...(table.align?.some(Boolean) ? { align: table.align.map((value) => value ?? null) } : {}),
    },
  };
}

/** A paragraph as plain text: list items carry their indent and marker. */
export function plainParagraphText({ text, list }: TextParagraph): string {
  if (!list) return text;
  const marker =
    list.checked !== undefined
      ? taskMarker(list.checked)
      : list.ordered
        ? `${list.number ?? 1}.`
        : '•';
  return `${'  '.repeat(list.level)}${marker} ${text}`;
}

/** An alert's name and then its body, as paragraphs; `null` for any other node. */
function alertParagraphs(node: MarkdownBlockNode): TextParagraph[] | null {
  const alert = readAlert(node);
  return alert && [{ text: alert.title }, ...bodyParagraphs(alert.children)];
}

/** Whether an alert stands anywhere in the body, so its colours are needed. */
const holdsAlert = (node: MarkdownNode): boolean =>
  readAlert(node) !== null || getChildren(node).some(holdsAlert);

/**
 * The body as paragraphs, list items kept structured, with blank paragraphs
 * standing in for the blank lines between blocks. Trimmed like the plain
 * text it projects to, so `text` stays exactly the historical body string.
 */
export function bodyParagraphs(nodes: readonly MarkdownBlockNode[]): TextParagraph[] {
  const paragraphs = nodes.flatMap((node, index): TextParagraph[] => {
    const own =
      node.type === 'list'
        ? listParagraphs(node)
        : node.type === 'table'
          ? [tableParagraph(node)]
          : (alertParagraphs(node) ?? [{ text: extractPlainText(node, SLIDE_TEXT) }]);
    if (index === 0) return own;
    const blankLines = markdownBlockSeparatorLines(nodes[index - 1], node) - 1;
    return [...Array.from({ length: blankLines }, () => ({ text: '' })), ...own];
  });
  while (paragraphs.length && !plainParagraphText(paragraphs[0]!).trim()) paragraphs.shift();
  while (paragraphs.length && !plainParagraphText(paragraphs[paragraphs.length - 1]!).trim()) {
    paragraphs.pop();
  }
  const first = paragraphs[0];
  if (first && !first.list) paragraphs[0] = { ...first, text: first.text.trimStart() };
  const last = paragraphs[paragraphs.length - 1];
  if (last) paragraphs[paragraphs.length - 1] = { ...last, text: last.text.trimEnd() };
  return paragraphs;
}

/**
 * The body's base size. Short bodies start larger: the slideshow grows a
 * slide's text by at most 2× (and only while every box still holds it), so a
 * sentence or two set at 28px stayed small in the top third of the frame.
 */
function bodyFontSize(body: string, context: TemplateContext): number {
  const base =
    body.length > 1800
      ? 18
      : body.length > 1100
        ? 21
        : body.length > 650
          ? 24
          : body.length > 300
            ? 28
            : body.length > 120
              ? 34
              : 40;
  return themedFontSize(base, context, false);
}

/**
 * The headline: the concept slides' lockup (60px at 1080p, at their margin and
 * height, under their accent rule), so it stays put as a deck moves between
 * drawn slides and plain ones, and reads as clearly larger than its body (a
 * 40px body at most). It holds its size while the slideshow grows the body, so
 * its box is sized to the lines it wraps to.
 */
const HEADLINE_PX = 60;
const HEADLINE_LINE_HEIGHT = 1.15;
/** The gap between the accent rule and the headline, in ems of the headline. */
const RULE_GAP_EM = 0.55;
/** Where the lockup stands, in percent of the slide: its side margin and the headline's top. */
const lockupAt = (context: TemplateContext) => {
  const portrait = context.viewport.height > context.viewport.width;
  return { margin: textMarginPct(context, portrait ? 8 : 7), top: portrait ? 8 : 11 };
};
/** A headline longer than three lines steps down toward this size first. */
const HEADLINE_MIN_PX = 44;
const HEADLINE_MAX_LINES = 3;
/** Extra headline-box height beyond its lines, in ems (see the title layer). */
const HEADLINE_BOX_SLACK_EM = 0.6;
/** The body starts here, or below a headline that runs deeper, by this many headline ems. */
const BODY_TOP_PCT = 24;
const BODY_GAP_EM = 0.6;

interface HeadlineFit {
  fontSize: number;
  /** The box the renderer wraps the headline in, in px. */
  wrapWidthPx: number;
  lines: number;
  /** Whether the renderer should scale the painted lines into the box. */
  shrinkToFit: boolean;
}

/**
 * Size and wrap the headline so the body can start beneath it. The renderer
 * breaks plain text at an estimated half-em per character; monospace and CJK
 * headlines get a narrower wrap box (`fitWrapWidth`) so their wider glyphs
 * stay in the column, and a proportional headline — whose bold face also
 * paints wider than the estimate — is scaled into its box by the renderer.
 */
function fitHeadline(title: string, context: TemplateContext): HeadlineFit {
  const columnPx = (context.viewport.width * (100 - lockupAt(context).margin * 2)) / 100;
  const font = getThemeFont(context, 'title');
  const base = themedFontSize(HEADLINE_PX, context, true);
  // In proportion: a portrait title scale maps both sizes to nearly one.
  const floor = Math.round(base * (HEADLINE_MIN_PX / HEADLINE_PX));
  for (let fontSize = base; ; fontSize = Math.max(floor, fontSize - 2)) {
    const wrapWidthPx = fitWrapWidth(title, fontSize, columnPx, font);
    const lines = estimateWrappedLineCount(title, fontSize, wrapWidthPx);
    if (lines <= HEADLINE_MAX_LINES || fontSize <= floor) {
      return { fontSize, wrapWidthPx, lines, shrinkToFit: wrapWidthPx >= columnPx };
    }
  }
}

const pct = (value: number) => `${Number(value.toFixed(2))}%`;

const BODY_LINE_HEIGHT = 1.35;
/** The slideshow grows a body at most 2×, and never past this share of a held headline. */
const BODY_GROW_MAX = 2;
const BODY_HOLD_SHARE = 0.75;
/**
 * A body that fills less than this share of its room even at its largest is
 * set in the middle of that room, not in its top corner: a sentence under the
 * headline left two thirds of the slide empty. Its box ends here, a little
 * above the bottom margin, so the middle reads as the optical middle.
 */
const SHORT_BODY_SHARE = 0.45;
const CENTERED_BODY_BOTTOM_PCT = 84;

/**
 * Whether the body is short enough to centre. Tables and progressive builds
 * keep the top edge: a table's height is not a line count, and a build's
 * body changes as it reveals.
 */
function centersBody(
  body: string,
  paragraphs: readonly TextParagraph[],
  fontSize: number,
  headlineSize: number | undefined,
  hasBuilds: boolean,
  regionPx: number,
  widthPx: number,
): boolean {
  if (hasBuilds || paragraphs.some((paragraph) => paragraph.table)) return false;
  const largest = Math.min(
    fontSize * BODY_GROW_MAX,
    headlineSize ? headlineSize * BODY_HOLD_SHARE : Infinity,
  );
  const lines = estimateProseLineCount(body, largest, widthPx);
  return lines * largest * BODY_LINE_HEIGHT < regionPx * SHORT_BODY_SHARE;
}

export function contentBlock(input: ContentBlockInput, context: TemplateContext): Layer[] {
  const { theme } = context;
  const title = input.title ?? context.block?.title ?? '';
  const markdown = bodyNodes(context);
  const paragraphs = bodyParagraphs(markdown);
  const body = paragraphs.map(plainParagraphText).join('\n');
  const builds = planContentBuilds(markdown, input.build ?? context.block?.build);
  const bodyHtml = renderMarkdownBlocksHtml(markdown, builds);
  const layers: Layer[] = [createBackgroundLayer('bg', theme.colors.background)];
  const { width: W, height: H } = context.viewport;
  const { margin, top: headlineTopPct } = lockupAt(context);
  const columnPct = 100 - margin * 2;
  const headline = title ? fitHeadline(title, context) : undefined;
  const headlineHeightPct = headline
    ? ((headline.lines * headline.fontSize * HEADLINE_LINE_HEIGHT) / H) * 100
    : 0;
  const bodyGapPct = headline ? ((BODY_GAP_EM * headline.fontSize) / H) * 100 : 0;
  const bodyTopPct = Math.max(BODY_TOP_PCT, headlineTopPct + headlineHeightPct + bodyGapPct);

  if (title && headline) {
    const titleFontSize = headline.fontSize;
    const ruleHeight = Math.max(4, Math.round(H * 0.006));
    const ruleTopPct = headlineTopPct - ((ruleHeight + titleFontSize * RULE_GAP_EM) / H) * 100;
    layers.push({
      type: 'shape',
      id: 'accent-rule',
      content: {
        shape: 'rect',
        fill: theme.colors.highlight || theme.colors.primary,
        borderRadius: ruleHeight / 2,
      },
      position: {
        x: `${margin}%`,
        y: `${Math.max(1, ruleTopPct)}%`,
        width: '4.5%',
        height: `${(ruleHeight / H) * 100}%`,
        anchor: 'top-left',
      },
    });
    layers.push({
      type: 'text',
      id: 'title',
      content: {
        text: title,
        style: {
          fontSize: titleFontSize,
          fontFamily: getThemeFont(context, 'title'),
          fontWeight: 'bold',
          color: theme.colors.text,
          textAlign: 'left',
          lineHeight: HEADLINE_LINE_HEIGHT,
          shadow: shouldUseShadow(context),
          // Headings match across the deck: the slideshow grows a slide's
          // body to fill it, by as much as that slide allows, and a growing
          // headline made one slide's heading twice another's.
          holdSize: true,
          ...(headline.shrinkToFit ? { shrinkToFit: true } : {}),
        },
      },
      position: {
        x: `${margin}%`,
        y: `${headlineTopPct}%`,
        width: pct((headline.wrapWidthPx / W) * 100),
        // Slack for faces whose glyphs stand taller than the line (Oswald's run
        // ~1.45em): a box the painted headline overflows held the whole slide at
        // its base size, since the slideshow grows text only while every box
        // still holds it. The body is placed from the line height, not this box.
        height: pct(headlineHeightPct + ((HEADLINE_BOX_SLACK_EM * titleFontSize) / H) * 100),
        anchor: 'top-left',
      },
    });
  }

  if (body) {
    const bodySize = bodyFontSize(body, context);
    const topPct = title ? bodyTopPct : 10;
    const centered = centersBody(
      body,
      paragraphs,
      bodySize,
      headline?.fontSize,
      builds.steps.length > 0,
      ((92 - topPct) / 100) * H,
      (columnPct / 100) * W,
    );
    const bottomPct = centered ? CENTERED_BODY_BOTTOM_PCT : 92;
    layers.push({
      type: 'text',
      id: 'body',
      content: {
        text: body,
        ...(builds.steps.length ? { buildSteps: builds.steps } : {}),
        ...(bodyHtml ? { html: bodyHtml } : {}),
        ...(markdown.some(holdsAlert) ? { alertColors: alertAccents(theme) } : {}),
        // Only a body with list items or tables has structure `text` cannot carry.
        ...(paragraphs.some((paragraph) => paragraph.list || paragraph.table)
          ? { paragraphs }
          : {}),
        style: {
          fontSize: bodySize,
          fontFamily: getThemeFont(context, 'body'),
          color: theme.colors.text,
          textAlign: 'left',
          lineHeight: BODY_LINE_HEIGHT,
          shadow: shouldUseShadow(context),
          ...(centered ? { verticalAlign: 'middle' as const } : {}),
        },
      },
      position: {
        x: `${margin}%`,
        y: pct(topPct),
        width: `${columnPct}%`,
        height: pct(bottomPct - topPct),
        anchor: 'top-left',
      },
    });
  }

  return layers;
}
