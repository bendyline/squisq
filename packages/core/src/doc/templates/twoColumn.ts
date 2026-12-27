/**
 * Two Column Template
 *
 * Two things side by side, each a label over a sentence or two, in facing
 * panels under the slide's headline. Portrait stacks the panels.
 *
 * Nothing stands between the panels unless something should: an arrow says
 * the left one leads to the right one, so it is drawn only when the labels
 * say so (Before and After, Problem and Solution) or the author asks for it
 * with `mark`. Two equal options have no direction.
 *
 * For two titled LISTS, `compare` (`groupBlocks.ts`) is the template.
 */

import type { Layer } from '../../schemas/Doc.js';
import type { TwoColumnInput, TemplateContext } from '../../schemas/BlockTemplates.js';
import {
  resolveColorScheme,
  getThemeFont,
  motionEntrance,
  themedFontSize,
} from '../utils/themeUtils.js';
import { alertAccent } from '../../schemas/alertStyle.js';
import { withAlpha } from '../../schemas/colorUtils.js';
import { parsePercent } from '../../schemas/LayoutStrategy.js';
import { fitProse } from './captionUtils.js';
import { box, frame, textLayer } from './conceptBlocks.js';
import { labelPair } from './conceptItems.js';

const LABEL_BASE = 50;
const LABEL_MIN = 30;
const LABEL_LINE_HEIGHT = 1.2;
const SUBLABEL_BASE = 40;
const SUBLABEL_MIN = 20;
const SUBLABEL_LINE_HEIGHT = 1.4;

/** What stands between the columns, read from their labels unless the author said. */
function markBetween(input: TwoColumnInput): 'arrow' | 'vs' | 'none' {
  if (input.mark === 'arrow' || input.mark === 'vs' || input.mark === 'none') return input.mark;
  const pair = labelPair(input.left.label, input.right.label);
  return pair?.relation === 'change' && !pair.reversed ? 'arrow' : 'none';
}

/**
 * A column's rule and label colours: the author's scheme, or what the pair of
 * labels says. For and against take the theme's green and red, as `compare`
 * gives them; the state something changes from steps back; otherwise both
 * columns are the slide's accent, since neither is the better one.
 */
function columnColors(
  input: TwoColumnInput,
  side: 0 | 1,
  accent: string,
  context: TemplateContext,
): { accent: string; text: string } {
  const scheme = side ? input.rightColor : input.leftColor;
  if (scheme) return resolveColorScheme(context, scheme);
  const { theme } = context;
  const pair = labelPair(input.left.label, input.right.label);
  const second = pair?.reversed ? 0 : 1;
  if (pair?.relation === 'polarity') {
    const tone = alertAccent(theme, side === second ? 'caution' : 'tip');
    return { accent: tone, text: tone };
  }
  const before = pair?.relation === 'change' && side !== second;
  return { accent: before ? withAlpha(theme.colors.text, 0.4) : accent, text: theme.colors.text };
}

/** The shortest and narrowest panels a theme's own places may leave, in percent of the frame. */
const MIN_PANEL_PCT = 15;

/**
 * Where the theme puts the middles of the two panels along the axis they
 * share, in px, and the extent that leaves each: neither passes `start` or
 * `end`, nor comes nearer to the other than `gap`. Undefined when the theme
 * names no place (`layoutOverrides`), or places that leave no room.
 */
function placedPanels(
  places: readonly [string | undefined, string | undefined],
  usual: readonly [number, number],
  { size, start, end, gap }: { size: number; start: number; end: number; gap: number },
): { middles: [number, number]; extent: number } | undefined {
  const asked = places.map(parsePercent);
  if (asked.every((place) => place === undefined)) return undefined;
  const [a, b] = asked.map((place, i) => (place === undefined ? usual[i]! : (place / 100) * size));
  const extent = Math.min(2 * (a! - start), 2 * (end - b!), b! - a! - gap);
  return extent >= (MIN_PANEL_PCT / 100) * size ? { middles: [a!, b!], extent } : undefined;
}

export function twoColumn(input: TwoColumnInput, context: TemplateContext): Layer[] {
  const { left, right, header } = input;

  // Guard: required fields may be absent when generated from sparse markdown
  if (!left?.label || !right?.label) return [];

  const { theme, viewport } = context;
  const area = frame({ title: header }, context);
  // The headline keeps the layer id it has always had here.
  const layers: Layer[] = area.layers.map((layer) =>
    layer.id === 'title' ? { ...layer, id: 'header' } : layer,
  );
  const W = area.right - area.left;
  const H = area.bottom - area.top;
  const mark = markBetween(input);
  const placed = theme.renderStyle.layoutOverrides;
  const stacked = placed?.stackColumns ?? area.portrait;
  const markSize = themedFontSize(56, context, true);
  const gap =
    mark === 'none'
      ? Math.round(viewport.width * 0.025)
      : Math.round(markSize * (stacked ? 1.3 : 1.7));
  const usualW = stacked ? W : (W - gap) / 2;
  const usualH = stacked ? (H - gap) / 2 : H;
  const panels = stacked
    ? placedPanels(
        [placed?.columnTopY, placed?.columnBottomY],
        [area.top + usualH / 2, area.bottom - usualH / 2],
        { size: viewport.height, start: area.top, end: area.bottom, gap },
      )
    : placedPanels(
        [placed?.columnLeftX, placed?.columnRightX],
        [area.left + usualW / 2, area.right - usualW / 2],
        { size: viewport.width, start: area.left, end: area.right, gap },
      );
  const panelW = stacked ? W : (panels?.extent ?? usualW);
  const roomH = stacked ? (panels?.extent ?? usualH) : H;
  const pad = Math.round(Math.min(64, Math.max(26, panelW * 0.08)));
  const inner = panelW - pad * 2;
  const ruleH = Math.max(4, Math.round(viewport.height * 0.007));

  // Both columns set at one size: the smaller of what each needs.
  const sides = [
    { id: 'left', ...left, colors: columnColors(input, 0, area.accent, context) },
    { id: 'right', ...right, colors: columnColors(input, 1, area.accent, context) },
  ];
  const fitAll = (
    texts: (string | undefined)[],
    [base, min]: [number, number],
    lineHeight: number,
    maxHeightPx: number,
    title: boolean,
  ) => {
    const baseFontSize = themedFontSize(base, context, title);
    const at = (fontSize: number) =>
      texts.map((text) =>
        text
          ? fitProse({
              text,
              baseFontSize: fontSize,
              minFontSize: Math.min(fontSize, themedFontSize(min, context, title)),
              maxWidthPx: inner,
              maxHeightPx,
              lineHeight,
            })
          : undefined,
      );
    const smallest = Math.min(...at(baseFontSize).map((fit) => fit?.fontSize ?? baseFontSize));
    return at(smallest);
  };
  const chromeH = pad * 2 + ruleH * 4;
  const labels = fitAll(
    [left.label, right.label],
    [LABEL_BASE, LABEL_MIN],
    LABEL_LINE_HEIGHT,
    (roomH - chromeH) * 0.45,
    true,
  );
  const labelH = Math.max(...labels.map((fit) => fit?.heightPx ?? 0));
  const labelGap = (labels[0]?.fontSize ?? 0) * 0.45;
  const sublabels = fitAll(
    [left.sublabel, right.sublabel],
    [SUBLABEL_BASE, SUBLABEL_MIN],
    SUBLABEL_LINE_HEIGHT,
    roomH - chromeH - labelH - labelGap,
    false,
  );
  const subH = Math.max(...sublabels.map((fit) => fit?.heightPx ?? 0));
  const contentH = chromeH + labelH + (subH ? labelGap + subH : 0);
  const panelH = Math.min(roomH, Math.max(contentH, roomH * (stacked ? 0.72 : 0.6)));
  const blockH = stacked ? panelH * 2 + gap : panelH;
  const top = area.top + Math.max(0, (H - blockH) * 0.3);
  const places = [0, 1].map((index) => ({
    x: stacked
      ? area.left
      : panels
        ? panels.middles[index]! - panelW / 2
        : area.left + index * (panelW + gap),
    y: !stacked ? top : panels ? panels.middles[index]! - panelH / 2 : top + index * (panelH + gap),
  }));

  sides.forEach((side, index) => {
    const { x, y } = places[index]!;
    const delay = index * 0.4;
    // The words sit a little above the panel's middle, both sides on one line.
    const textTop = y + pad + ruleH * 4 + Math.max(0, (panelH - contentH) * 0.35);
    const label = labels[index]!;
    const sublabel = sublabels[index];
    layers.push(
      {
        type: 'shape',
        id: `${side.id}-panel`,
        // Tinted from the text colour, so it shows on light and dark alike.
        content: {
          shape: 'rect',
          fill: withAlpha(theme.colors.text, 0.06),
          borderRadius: Math.round(Math.min(panelW, panelH) * 0.04),
        },
        position: { x, y, width: panelW, height: panelH },
        animation: motionEntrance(context, { type: 'fadeIn', duration: 0.7, delay }),
      },
      {
        type: 'shape',
        id: `${side.id}-rule`,
        content: { shape: 'rect', fill: side.colors.accent, borderRadius: ruleH / 2 },
        position: {
          x: x + pad,
          y: textTop - ruleH * 4,
          width: Math.min(panelW * 0.22, 84),
          height: ruleH,
        },
        animation: motionEntrance(context, { type: 'fadeIn', duration: 0.7, delay: delay + 0.1 }),
      },
      {
        ...textLayer(
          `${side.id}-label`,
          side.label,
          box(x + pad, textTop, inner, labelH + label.fontSize * 0.3),
          {
            fontSize: label.fontSize,
            fontFamily: getThemeFont(context, 'title'),
            fontWeight: 'bold',
            color: side.colors.text,
            lineHeight: LABEL_LINE_HEIGHT,
            ...(label.maxLines ? { maxLines: label.maxLines } : {}),
          },
        ),
        animation: motionEntrance(context, { type: 'fadeIn', duration: 1, delay: delay + 0.1 }),
      },
    );
    if (side.sublabel && sublabel)
      layers.push({
        ...textLayer(
          `${side.id}-sublabel`,
          side.sublabel,
          box(
            x + pad,
            textTop + labelH + labelGap,
            inner,
            sublabel.heightPx + sublabel.fontSize * 0.4,
          ),
          {
            fontSize: sublabel.fontSize,
            fontFamily: getThemeFont(context, 'body'),
            color: withAlpha(theme.colors.text, 0.82),
            lineHeight: SUBLABEL_LINE_HEIGHT,
            ...(sublabel.maxLines ? { maxLines: sublabel.maxLines } : {}),
          },
        ),
        animation: { type: 'fadeIn', duration: 0.8, delay: delay + 0.3 },
      });
  });

  if (mark !== 'none')
    layers.push({
      type: 'text',
      id: 'connector',
      content: {
        text: mark === 'vs' ? 'vs' : stacked ? '\u2193' : '\u2192',
        style: {
          fontSize: mark === 'vs' ? Math.round(markSize * 0.6) : markSize,
          fontFamily: getThemeFont(context, 'title'),
          fontWeight: 'bold',
          color: withAlpha(theme.colors.text, 0.55),
          textAlign: 'center',
        },
      },
      position: {
        // Midway between the panels.
        x: (places[0]!.x + places[1]!.x + panelW) / 2,
        y: (places[0]!.y + places[1]!.y + panelH) / 2,
        anchor: 'center',
      },
      animation: { type: 'fadeIn', duration: 0.6, delay: 0.4 },
    });

  return layers;
}
