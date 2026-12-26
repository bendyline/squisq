/**
 * Shared chart rendering engine.
 *
 * All seven chart templates delegate here. The engine reads the block's
 * markdown table (already-typed `headers`/`rows` win, else the first
 * table in the block body), projects it to numeric series, and emits
 * pure SVG layers — shape rects for bars, path arcs/lines for pie and
 * line families, text for axes/labels — so charts render identically in
 * the player, page mode, and every export path.
 *
 * When the block has no table (or the table has no numeric columns) the
 * engine renders the block as ordinary content instead, so annotating a
 * prose block with `{[barChart]}` degrades gracefully.
 */

import type { Animation, Layer } from '../../../schemas/Doc.js';
import type { ContentBlockInput, TemplateContext } from '../../../schemas/BlockTemplates.js';
import type { MarkdownBlockNode } from '../../../markdown/types.js';
import {
  getTemplateHint,
  getThemeFont,
  resolveColorScheme,
  themedFontSize,
  themedSurfaceGradient,
  getMotionProfile,
  motionDelay,
} from '../../utils/themeUtils.js';
import {
  contrastRatio,
  hexToOklch,
  isHex,
  oklabDistance,
  pickContrastingText,
  withAlpha,
} from '../../../schemas/colorUtils.js';
import { createBackgroundLayer } from '../captionUtils.js';
import { frame as lockupFrame } from '../conceptBlocks.js';
import { contentBlock } from '../contentBlock.js';
import { extractTableFromContents } from '../../templateInputs.js';
import type { ChartData, ChartKind, ChartRenderInput } from './types.js';
import { buildChartData, normalizeChartTable } from './parse.js';
import { formatChartDataValue, formatChartTick, niceTicks, type NiceTicks } from './scale.js';
import { arcPath, areaPath, polylinePath, type ChartPoint } from './geometry.js';
import {
  categoryLabelStep,
  computeChartFrame,
  layoutLegend,
  stackSeries,
  type ChartFrame,
  type PxRect,
  CHART_CHAR_WIDTH_EM,
} from './layout.js';

const TEMPLATE_ID: Record<ChartKind, string> = {
  bar: 'barChart',
  column: 'columnChart',
  pie: 'pieChart',
  donut: 'donutChart',
  line: 'lineChart',
  area: 'areaChart',
  scatter: 'scatterChart',
};

interface ResolvedTable {
  headers: string[];
  rows: string[][];
  align?: (('left' | 'right' | 'center') | null)[];
}

/** Everything the per-kind mark builders need. */
interface Paint {
  kind: ChartKind;
  input: ChartRenderInput;
  context: TemplateContext;
  data: ChartData;
  frame: ChartFrame;
  colors: string[];
  axisFontSize: number;
  labelFontSize: number;
  bodyFont: string;
  gridColor: string;
  axisTextColor: string;
  entrance: (index: number) => Animation;
  /**
   * Motion-profile mark animation: the calm fade, or a growth effect that
   * fits the mark (`bar` grows from its base, `line` draws on, `point`
   * pops when the line reaches it — `along` is its 0..1 position).
   */
  mark: (index: number, kind: MarkKind, along?: number) => Animation;
  /** Value-label entrance once its mark has finished growing (`fallback` under calm). */
  labelAnimation: (index: number, fallback?: Animation, along?: number) => Animation | undefined;
}

type MarkKind =
  | 'bar'
  | 'bar-negative'
  | 'column'
  | 'column-negative'
  | 'line'
  | 'area'
  | 'point'
  | 'wedge'
  | 'dot';

export function renderChart(
  kind: ChartKind,
  input: ChartRenderInput,
  context: TemplateContext,
): Layer[] {
  const table = resolveTable(input, context);
  const data = table ? buildChartData(table, input) : null;
  if (!table || !data) return contentFallback(input, context);

  const { theme, viewport } = context;
  const templateId = TEMPLATE_ID[kind];
  const title = (input.title ?? '').trim();

  // Sized for a 1080p frame viewed at a distance; these labels never grow
  // to fit (see GEOMETRY_BOUND_TEMPLATES), so they must read at rest.
  const axisFontSize = themedFontSize(24, context, false);
  const labelFontSize = themedFontSize(26, context, false);
  const legendFontSize = themedFontSize(26, context, false);
  const tableFontSize = themedFontSize(20, context, false);
  const bodyFont = getThemeFont(context, 'body');

  const isRadial = kind === 'pie' || kind === 'donut';
  const legendLabels = resolveLegendLabels(kind, input, data);
  const colors = seriesColors(
    context,
    input.colorScheme,
    isRadial ? data.labels.length : data.series.length,
  );

  // Pie/donut with no positive values has nothing to draw — treat like no table.
  if (isRadial && !data.series[0].values.some((v) => v !== null && v > 0)) {
    return contentFallback(input, context);
  }

  // The headline every other slide has; a chart without one takes the frame.
  const lockup = title
    ? lockupFrame({ title, colorScheme: input.colorScheme }, context)
    : undefined;
  const innerWidth = lockup ? lockup.right - lockup.left : viewport.width * 0.88;
  const legend =
    legendLabels.length > 0 ? layoutLegend(legendLabels, legendFontSize, innerWidth) : null;

  const gutters = computeGutters(kind, data, input, context, axisFontSize, labelFontSize);
  const frame = computeChartFrame({
    viewportWidth: viewport.width,
    viewportHeight: viewport.height,
    ...(lockup ? { room: lockup } : {}),
    leftGutter: gutters.left,
    bottomGutter: gutters.bottom,
    legendRows: legend?.rows ?? 0,
    legendRowHeight: legendFontSize * 2,
    tableRowCount: input.showTable === true ? table.rows.length : 0,
    tableFontSize,
  });

  const entranceHint = getTemplateHint<string>(context, templateId, 'entrance', 'staggered');
  const markDelay = (index: number): number =>
    entranceHint === 'subtle' ? 0.1 : Math.min(1.2, 0.2 + index * 0.08);
  const entrance = (index: number): Animation => ({
    type: 'fadeIn',
    duration: 0.6,
    delay: markDelay(index),
  });

  // Motion profile: charts either fade in (calm — the pre-profile output) or
  // build: bars grow from their base, lines draw on with their area wiping in
  // behind them, points pop as the line reaches them, wedges and dots pop in
  // sequence, and value labels wait for their mark to land.
  const motion = getMotionProfile(context);
  const growDuration = motion.chartGrowthDuration;
  const growEasing = motion.textEntrance.easing;
  const eased = (animation: Animation): Animation =>
    growEasing ? { ...animation, easing: growEasing } : animation;
  const mark = (index: number, kind: MarkKind, along = 0): Animation => {
    if (!motion.chartGrowth) return entrance(index);
    const delay = motionDelay(context, markDelay(index));
    switch (kind) {
      case 'bar':
        return eased({ type: 'grow', origin: 'left', duration: growDuration, delay });
      case 'bar-negative':
        return eased({ type: 'grow', origin: 'right', duration: growDuration, delay });
      case 'column':
        return eased({ type: 'grow', origin: 'bottom', duration: growDuration, delay });
      case 'column-negative':
        return eased({ type: 'grow', origin: 'top', duration: growDuration, delay });
      case 'line':
        return { type: 'drawOn', duration: growDuration * 1.4, delay };
      case 'area':
        return { type: 'reveal', origin: 'left', duration: growDuration * 1.4, delay };
      case 'point':
        return {
          type: 'grow',
          origin: 'center',
          duration: 0.35,
          delay: Number((delay + growDuration * 1.4 * along).toFixed(3)),
        };
      case 'wedge':
        return eased({
          type: 'grow',
          origin: 'center',
          duration: Math.max(0.4, growDuration * 0.6),
          delay,
        });
      case 'dot':
        return eased({ type: 'grow', origin: 'center', duration: 0.4, delay });
    }
  };
  const labelAnimation = (
    index: number,
    fallback?: Animation,
    along = 0,
  ): Animation | undefined => {
    if (!motion.chartGrowth) return fallback;
    const settled =
      motionDelay(context, markDelay(index)) + growDuration * (along > 0 ? 1.4 * along : 1);
    return { type: 'fadeIn', duration: 0.4, delay: Number(settled.toFixed(3)) };
  };

  const paint: Paint = {
    kind,
    input,
    context,
    data,
    frame,
    colors,
    axisFontSize,
    labelFontSize,
    bodyFont,
    gridColor: withAlpha(theme.colors.text, 0.12),
    axisTextColor: theme.colors.textMuted,
    entrance,
    mark,
    labelAnimation,
  };

  const layers: Layer[] = lockup
    ? [...lockup.layers]
    : [createBackgroundLayer('bg', themedSurfaceGradient(context, 170))];

  switch (kind) {
    case 'bar':
      layers.push(...paintBars(paint));
      break;
    case 'column':
      layers.push(...paintColumns(paint));
      break;
    case 'pie':
    case 'donut':
      layers.push(...paintRadial(paint));
      break;
    case 'line':
    case 'area':
      layers.push(...paintLines(paint));
      break;
    case 'scatter':
      layers.push(...paintScatter(paint));
      break;
  }

  if (legend && frame.legendBand) {
    layers.push(...paintLegend(paint, legend, frame.legendBand, legendFontSize));
  }

  if (input.showTable === true && frame.tableBand) {
    layers.push(tableLayer(table, frame.tableBand, tableFontSize, input, context));
  }

  return layers;
}

// ============================================
// Data + frame resolution
// ============================================

function resolveTable(input: ChartRenderInput, context: TemplateContext): ResolvedTable | null {
  if (
    Array.isArray(input.headers) &&
    input.headers.length > 0 &&
    Array.isArray(input.rows) &&
    input.rows.length > 0
  ) {
    // JSON-authored blocks carry number cells; the engine and the table layer read strings.
    return normalizeChartTable(input);
  }
  const contents =
    (input as { contents?: MarkdownBlockNode[] }).contents ?? context.block?.contents;
  return extractTableFromContents(contents);
}

function contentFallback(input: ChartRenderInput, context: TemplateContext): Layer[] {
  const fallbackInput = {
    ...input,
    template: 'content',
    title: input.title ?? context.block?.title ?? '',
  } as unknown as ContentBlockInput;
  return contentBlock(fallbackInput, context);
}

function resolveLegendLabels(kind: ChartKind, input: ChartRenderInput, data: ChartData): string[] {
  if (input.showLegend === false) return [];
  if (kind === 'pie' || kind === 'donut') return data.labels;
  if (data.series.length > 1 || input.showLegend === true) {
    return data.series.map((s) => s.name);
  }
  return [];
}

/** Series marks must stand off the background at least this much (WCAG non-text is 3:1). */
const MIN_MARK_CONTRAST = 2.5;
/** A theme color grayer than this is a neutral, not a series color. */
const MIN_SERIES_CHROMA = 0.06;
/** Two theme accents closer than this in OKLab read as one color. */
const MIN_ACCENT_DISTANCE = 0.12;
/** A scheme accent within this many degrees of a chosen color is the same hue family. */
const SAME_HUE_DEGREES = 25;

function sameHueFamily(a: string, b: string): boolean {
  const x = hexToOklch(a);
  const y = hexToOklch(b);
  if (!x || !y || x.C < 0.04 || y.C < 0.04) return false;
  const d = Math.abs(x.h - y.h) % 360;
  return Math.min(d, 360 - d) < SAME_HUE_DEGREES;
}

/**
 * The theme's own series palette: its accents first — primary, secondary,
 * highlight, each kept only when it stands off the background, is a color
 * rather than a gray, and differs from the accents already taken — then its
 * color-scheme accents, skipping any in a hue family already used (until
 * the series need them). Most themes list their schemes blue, green, … so
 * starting from the schemes drew Bold, Magazine or Cinematic charts in blue
 * and green beside red or gold accents.
 */
function themeSeriesPalette(context: TemplateContext, count: number): string[] {
  const { colors, colorSchemes } = context.theme;
  const background = colors.background;
  const same = (a: string, b: string) => a.toLowerCase() === b.toLowerCase();
  const palette: string[] = [];
  for (const color of [colors.primary, colors.secondary, colors.highlight]) {
    if (!color || !isHex(color) || !isHex(background)) continue;
    if (contrastRatio(color, background) < MIN_MARK_CONTRAST) continue;
    if ((hexToOklch(color)?.C ?? 0) < MIN_SERIES_CHROMA) continue;
    if (palette.some((taken) => (oklabDistance(taken, color) ?? 0) < MIN_ACCENT_DISTANCE)) {
      continue;
    }
    palette.push(color);
  }
  const deferred: string[] = [];
  for (const { accent } of Object.values(colorSchemes)) {
    if (palette.some((taken) => same(taken, accent))) continue;
    if (palette.some((taken) => sameHueFamily(taken, accent))) deferred.push(accent);
    else palette.push(accent);
  }
  for (const accent of deferred) {
    if (palette.length >= count) break;
    if (!palette.some((taken) => same(taken, accent))) palette.push(accent);
  }
  return palette.length ? palette : [resolveColorScheme(context, undefined).accent];
}

/**
 * Series/slice colors. With no scheme named, the theme's own palette
 * (`themeSeriesPalette`); with one named, its color-scheme accents starting
 * from that scheme. Overflow beyond the distinct colors wraps with
 * translucent variants so long series stay legible.
 */
function seriesColors(
  context: TemplateContext,
  schemeName: string | undefined,
  count: number,
): string[] {
  let palette: string[];
  if (schemeName === undefined) {
    palette = themeSeriesPalette(context, count);
  } else {
    const schemes = context.theme.colorSchemes;
    const names = Object.keys(schemes);
    palette = [resolveColorScheme(context, schemeName).accent];
    const start = names.includes(schemeName) ? names.indexOf(schemeName) : 0;
    for (let i = 1; i < names.length && palette.length < count; i++) {
      const accent = schemes[names[(start + i) % names.length]].accent;
      if (!palette.some((c) => c.toLowerCase() === accent.toLowerCase())) palette.push(accent);
    }
  }
  palette = palette.slice(0, Math.max(1, count));
  const distinct = palette.length;
  for (let i = 0; palette.length < count; i++) {
    palette.push(withAlpha(palette[i % distinct], 0.55));
  }
  return palette;
}

function computeGutters(
  kind: ChartKind,
  data: ChartData,
  input: ChartRenderInput,
  context: TemplateContext,
  axisFontSize: number,
  labelFontSize: number,
): { left: number; bottom: number } {
  if (kind === 'pie' || kind === 'donut') return { left: 0, bottom: 0 };

  if (kind === 'bar') {
    // Horizontal bars: category labels in the left gutter, value ticks below.
    const longest = data.labels.reduce((max, label) => Math.max(max, label.length), 0);
    const left = Math.min(
      context.viewport.width * 0.24,
      Math.max(labelFontSize * 3, longest * labelFontSize * 0.58 + 16),
    );
    return { left, bottom: axisFontSize * 2.4 };
  }

  // Vertical value axis: tick labels in the left gutter.
  const ticks = valueTicks(kind, data, input);
  const longestTick = ticks.ticks.reduce(
    (max, tick) => Math.max(max, formatChartTick(tick, ticks.step, input.unit).length),
    0,
  );
  return {
    left: Math.max(axisFontSize * 2.5, longestTick * axisFontSize * 0.6 + 16),
    bottom: labelFontSize * 2.6,
  };
}

/** Value-axis ticks for the cartesian kinds. */
function valueTicks(kind: ChartKind, data: ChartData, input: ChartRenderInput): NiceTicks {
  let values: number[];
  if ((kind === 'bar' || kind === 'column') && input.stacked === true) {
    const extents = stackSeries(data.series).flat();
    values = extents.flatMap((e) => [e.y0, e.y1]);
  } else {
    values = data.series.flatMap((s) => s.values.filter((v): v is number => v !== null));
  }
  if (values.length === 0) values = [0, 1];
  let min = Math.min(...values);
  let max = Math.max(...values);
  // Bars, columns, and areas measure from zero; lines/scatter may float.
  if (kind !== 'line' && kind !== 'scatter') {
    min = Math.min(0, min);
    max = Math.max(0, max);
  }
  return niceTicks(min, max, 5);
}

// ============================================
// Shared axis painting
// ============================================

/** Horizontal gridlines + left tick labels for a vertical value axis. */
function paintValueAxisY(paint: Paint, scale: NiceTicks, yFor: (v: number) => number): Layer[] {
  const { frame, gridColor, axisTextColor, axisFontSize, bodyFont, input } = paint;
  const layers: Layer[] = [];
  scale.ticks.forEach((tick, index) => {
    const y = yFor(tick);
    layers.push({
      type: 'shape',
      id: `grid-${index}`,
      content: {
        shape: 'rect',
        fill: tick === 0 ? withAlpha(paint.context.theme.colors.text, 0.35) : gridColor,
      },
      position: {
        x: frame.plot.x,
        y: y - (tick === 0 ? 1 : 0.5),
        width: frame.plot.width,
        height: tick === 0 ? 2 : 1,
      },
    });
    layers.push({
      type: 'text',
      id: `tick-${index}`,
      content: {
        text: formatChartTick(tick, scale.step, input.unit),
        style: {
          fontSize: axisFontSize,
          fontFamily: bodyFont,
          color: axisTextColor,
          textAlign: 'center',
        },
      },
      position: {
        x: frame.chartArea.x + (frame.plot.x - frame.chartArea.x) / 2,
        y,
        anchor: 'center',
      },
    });
  });
  return layers;
}

/** Category labels along the bottom of the plot (density-limited). */
function paintCategoryAxisX(paint: Paint, xForCenter: (index: number) => number): Layer[] {
  const { frame, data, labelFontSize, axisTextColor, bodyFont } = paint;
  const step = categoryLabelStep(
    data.labels.length,
    frame.plot.width,
    labelFontSize,
    Math.max(0, ...data.labels.map((label) => label.length)),
  );
  const layers: Layer[] = [];
  data.labels.forEach((label, index) => {
    if (index % step !== 0 || !label) return;
    layers.push({
      type: 'text',
      id: `cat-${index}`,
      content: {
        text: label,
        style: {
          fontSize: labelFontSize,
          fontFamily: bodyFont,
          color: axisTextColor,
          textAlign: 'center',
        },
      },
      position: {
        x: xForCenter(index),
        y: frame.plot.y + frame.plot.height + labelFontSize * 1.2,
        anchor: 'center',
      },
    });
  });
  return layers;
}

// ============================================
// Mark builders
// ============================================

function paintColumns(paint: Paint): Layer[] {
  const { frame, data, colors, input, mark, labelAnimation } = paint;
  const scale = valueTicks('column', data, input);
  const n = data.labels.length;
  const band = frame.plot.width / Math.max(1, n);
  const innerPad = band * 0.15;
  const stacked = input.stacked === true && data.series.length > 1;
  const extents = stacked ? stackSeries(data.series) : null;
  const groupWidth = band - innerPad * 2;
  const barWidth = stacked
    ? groupWidth
    : Math.max(2, (groupWidth - 4 * (data.series.length - 1)) / data.series.length);
  // Neighbouring columns print their values side by side, so the widest value
  // may take no more than its own column, down to a size that still reads.
  const longestValue = Math.max(
    1,
    ...data.series.flatMap((series) =>
      series.values.map((value) =>
        value === null ? 0 : formatChartDataValue(value, input.unit).length,
      ),
    ),
  );
  const columnPitch = data.series.length > 1 ? barWidth + 4 : band;
  const valueSize = Math.min(
    paint.axisFontSize,
    Math.max(paint.axisFontSize * 0.7, columnPitch / (longestValue * CHART_CHAR_WIDTH_EM)),
  );
  // A negative value prints under its column: the axis ends above the
  // category names by the room that takes.
  const showValueLabels = input.showValues === true && !stacked;
  const axisHeight =
    frame.plot.height - (showValueLabels && scale.niceMin < 0 ? valueSize * 1.4 : 0);
  const yFor = (v: number): number =>
    frame.plot.y + axisHeight * (1 - (v - scale.niceMin) / (scale.niceMax - scale.niceMin));

  const layers: Layer[] = paintValueAxisY(paint, scale, yFor);
  layers.push(...paintCategoryAxisX(paint, (i) => frame.plot.x + (i + 0.5) * band));

  data.series.forEach((series, s) => {
    series.values.forEach((value, i) => {
      if (i >= n) return;
      const extent = extents
        ? extents[s][i]
        : value === null
          ? null
          : { y0: Math.min(0, value), y1: Math.max(0, value) };
      if (!extent || extent.y0 === extent.y1) return;
      const top = yFor(extent.y1);
      const height = Math.max(1, yFor(extent.y0) - top);
      const x = stacked
        ? frame.plot.x + i * band + innerPad
        : frame.plot.x + i * band + innerPad + s * (barWidth + 4);
      layers.push({
        type: 'shape',
        id: `mark-${s}-${i}`,
        content: { shape: 'rect', fill: colors[s], borderRadius: stacked ? 0 : 3 },
        position: { x, y: top, width: barWidth, height },
        animation: mark(i + s, extent.y1 <= 0 ? 'column-negative' : 'column'),
      });
      if (showValueLabels && value !== null) {
        layers.push(
          valueLabel(
            paint,
            `val-${s}-${i}`,
            value,
            x + barWidth / 2,
            value >= 0 ? top - valueSize * 0.9 : top + height + valueSize * 0.9,
            labelAnimation(i + s),
            valueSize,
          ),
        );
      }
    });
  });
  return layers;
}

function paintBars(paint: Paint): Layer[] {
  const {
    frame,
    data,
    colors,
    input,
    mark,
    labelAnimation,
    labelFontSize,
    axisFontSize,
    bodyFont,
    axisTextColor,
    gridColor,
  } = paint;
  const scale = valueTicks('bar', data, input);

  const stacked = input.stacked === true && data.series.length > 1;
  // With printed value labels, reserve room past the longest bar of each
  // sign so the label sits fully OUTSIDE its bar (comparisonBar's safe-area
  // lesson): shrink the value axis by the widest label + gap, keeping ticks,
  // gridlines, and bars on one consistent scale.
  const labelGap = axisFontSize * 0.6;
  const labelWidthPx = (value: number): number =>
    formatChartDataValue(value, input.unit).length * axisFontSize * CHART_CHAR_WIDTH_EM;
  const showValueLabels = input.showValues === true && !stacked;
  const reservedForLabels = (negative: boolean): number => {
    const widths = data.series
      .flatMap((series) => series.values)
      .filter((v): v is number => v !== null && v < 0 === negative)
      .map(labelWidthPx);
    return showValueLabels && widths.length ? Math.max(...widths) + labelGap : 0;
  };
  const axisLeft = frame.plot.x + reservedForLabels(true);
  const axisWidth = Math.max(
    20,
    frame.plot.x + frame.plot.width - axisLeft - reservedForLabels(false),
  );
  const xFor = (v: number): number =>
    axisLeft + axisWidth * ((v - scale.niceMin) / (scale.niceMax - scale.niceMin));

  const layers: Layer[] = [];
  // Vertical gridlines + value ticks along the bottom.
  scale.ticks.forEach((tick, index) => {
    const x = xFor(tick);
    layers.push({
      type: 'shape',
      id: `grid-${index}`,
      content: {
        shape: 'rect',
        fill: tick === 0 ? withAlpha(paint.context.theme.colors.text, 0.35) : gridColor,
      },
      position: {
        x: x - (tick === 0 ? 1 : 0.5),
        y: frame.plot.y,
        width: tick === 0 ? 2 : 1,
        height: frame.plot.height,
      },
    });
    layers.push({
      type: 'text',
      id: `tick-${index}`,
      content: {
        text: formatChartTick(tick, scale.step, input.unit),
        style: {
          fontSize: axisFontSize,
          fontFamily: bodyFont,
          color: axisTextColor,
          textAlign: 'center',
        },
      },
      position: { x, y: frame.plot.y + frame.plot.height + axisFontSize * 1.2, anchor: 'center' },
    });
  });

  const n = data.labels.length;
  const band = frame.plot.height / Math.max(1, n);
  const innerPad = band * 0.15;
  const extents = stacked ? stackSeries(data.series) : null;
  const groupHeight = band - innerPad * 2;
  const barHeight = stacked
    ? groupHeight
    : Math.max(2, (groupHeight - 4 * (data.series.length - 1)) / data.series.length);

  // Category labels in the left gutter.
  data.labels.forEach((label, i) => {
    if (!label) return;
    layers.push({
      type: 'text',
      id: `cat-${i}`,
      content: {
        text: label,
        style: {
          fontSize: labelFontSize,
          fontFamily: bodyFont,
          color: axisTextColor,
          textAlign: 'center',
        },
      },
      position: {
        x: frame.chartArea.x + (frame.plot.x - frame.chartArea.x) / 2,
        y: frame.plot.y + (i + 0.5) * band,
        anchor: 'center',
      },
    });
  });

  data.series.forEach((series, s) => {
    series.values.forEach((value, i) => {
      if (i >= n) return;
      const extent = extents
        ? extents[s][i]
        : value === null
          ? null
          : { y0: Math.min(0, value), y1: Math.max(0, value) };
      if (!extent || extent.y0 === extent.y1) return;
      const left = xFor(extent.y0);
      const width = Math.max(1, xFor(extent.y1) - left);
      const y = stacked
        ? frame.plot.y + i * band + innerPad
        : frame.plot.y + i * band + innerPad + s * (barHeight + 4);
      layers.push({
        type: 'shape',
        id: `mark-${s}-${i}`,
        content: { shape: 'rect', fill: colors[s], borderRadius: stacked ? 0 : 3 },
        position: { x: left, y, width, height: barHeight },
        animation: mark(i + s, extent.y1 <= 0 ? 'bar-negative' : 'bar'),
      });
      if (showValueLabels && value !== null) {
        // Anchor-centered text: offset by half the label's width plus a gap
        // so its near edge clears the bar end instead of overlapping it.
        const half = labelWidthPx(value) / 2;
        const labelX = value >= 0 ? left + width + labelGap + half : left - labelGap - half;
        layers.push(
          valueLabel(
            paint,
            `val-${s}-${i}`,
            value,
            labelX,
            y + barHeight / 2,
            labelAnimation(i + s),
          ),
        );
      }
    });
  });
  return layers;
}

function paintRadial(paint: Paint): Layer[] {
  const { kind, frame, data, colors, input, entrance, mark, labelAnimation, context } = paint;
  const slices = data.labels
    .map((label, index) => ({ label, value: data.series[0].values[index], index }))
    .filter(
      (s): s is { label: string; value: number; index: number } =>
        s.value !== null && Number.isFinite(s.value) && s.value > 0,
    );
  const total = slices.reduce((sum, s) => sum + s.value, 0);

  const cx = frame.chartArea.x + frame.chartArea.width / 2;
  const cy = frame.chartArea.y + frame.chartArea.height / 2;
  const rOuter = Math.min(frame.chartArea.width, frame.chartArea.height) * 0.42;
  const rInner = kind === 'donut' ? rOuter * 0.55 : 0;

  const layers: Layer[] = [];
  let startDeg = 0;
  slices.forEach((slice, order) => {
    const sweep = (slice.value / total) * 360;
    layers.push({
      type: 'path',
      id: `mark-${slice.index}`,
      content: {
        d: arcPath(cx, cy, rOuter, rInner, startDeg, startDeg + sweep),
        fill: colors[slice.index % colors.length],
        stroke: context.theme.colors.background,
        strokeWidth: 2,
      },
      position: { x: cx - rOuter, y: cy - rOuter, width: rOuter * 2, height: rOuter * 2 },
      animation: mark(order, 'wedge'),
    });
    if (input.showValues === true && sweep >= 14) {
      const mid = startDeg + sweep / 2;
      const rad = ((mid - 90) * Math.PI) / 180;
      const rLabel = rInner > 0 ? (rInner + rOuter) / 2 : rOuter * 0.68;
      const pctText = `${Math.round((slice.value / total) * 100)}%`;
      layers.push({
        type: 'text',
        id: `val-${slice.index}`,
        content: {
          text: pctText,
          style: {
            fontSize: paint.axisFontSize,
            fontFamily: paint.bodyFont,
            fontWeight: 'bold',
            color: pickContrastingText(colors[slice.index % colors.length]),
            textAlign: 'center',
          },
        },
        position: {
          x: cx + rLabel * Math.cos(rad),
          y: cy + rLabel * Math.sin(rad),
          anchor: 'center',
        },
        animation: labelAnimation(order, entrance(order)),
      });
    }
    startDeg += sweep;
  });
  return layers;
}

function paintLines(paint: Paint): Layer[] {
  const { kind, frame, data, colors, input, mark, labelAnimation } = paint;
  const scale = valueTicks(kind, data, input);
  const yFor = (v: number): number =>
    frame.plot.y + frame.plot.height * (1 - (v - scale.niceMin) / (scale.niceMax - scale.niceMin));

  const n = data.labels.length;
  const band = frame.plot.width / Math.max(1, n);
  const xForCenter = (i: number): number => frame.plot.x + (i + 0.5) * band;

  const layers: Layer[] = paintValueAxisY(paint, scale, yFor);
  layers.push(...paintCategoryAxisX(paint, xForCenter));

  const baselineY = yFor(Math.max(scale.niceMin, Math.min(scale.niceMax, 0)));
  const showPoints = n <= 30;

  data.series.forEach((series, s) => {
    // Split into segments of consecutive non-null values (nulls are gaps).
    const segments: ChartPoint[][] = [];
    let current: ChartPoint[] = [];
    series.values.forEach((value, i) => {
      if (i >= n) return;
      if (value === null) {
        if (current.length > 0) segments.push(current);
        current = [];
        return;
      }
      current.push({ x: xForCenter(i), y: yFor(value) });
    });
    if (current.length > 0) segments.push(current);

    segments.forEach((segment, seg) => {
      if (kind === 'area' && segment.length > 1) {
        layers.push({
          type: 'path',
          id: `area-${s}-${seg}`,
          content: {
            d: areaPath(segment, baselineY),
            fill: colors[s],
            fillOpacity: 0.25,
            stroke: 'none',
            strokeWidth: 0,
          },
          position: {
            x: frame.plot.x,
            y: frame.plot.y,
            width: frame.plot.width,
            height: frame.plot.height,
          },
          animation: mark(s, 'area'),
        });
      }
      if (segment.length > 1) {
        layers.push({
          type: 'path',
          id: `line-${s}-${seg}`,
          content: { d: polylinePath(segment), stroke: colors[s], strokeWidth: 4, fill: 'none' },
          position: {
            x: frame.plot.x,
            y: frame.plot.y,
            width: frame.plot.width,
            height: frame.plot.height,
          },
          animation: mark(s, 'line'),
        });
      }
    });

    if (showPoints) {
      series.values.forEach((value, i) => {
        if (i >= n || value === null) return;
        const r = 5;
        layers.push({
          type: 'shape',
          id: `pt-${s}-${i}`,
          content: { shape: 'circle', fill: colors[s] },
          position: { x: xForCenter(i) - r, y: yFor(value) - r, width: r * 2, height: r * 2 },
          animation: mark(s, 'point', i / Math.max(1, n - 1)),
        });
        if (input.showValues === true) {
          layers.push(
            valueLabel(
              paint,
              `val-${s}-${i}`,
              value,
              xForCenter(i),
              yFor(value) - paint.axisFontSize,
              labelAnimation(s, undefined, i / Math.max(1, n - 1)),
            ),
          );
        }
      });
    }
  });
  return layers;
}

function paintScatter(paint: Paint): Layer[] {
  const { frame, data, colors, input, mark } = paint;
  const scale = valueTicks('scatter', data, input);
  const yFor = (v: number): number =>
    frame.plot.y + frame.plot.height * (1 - (v - scale.niceMin) / (scale.niceMax - scale.niceMin));

  const layers: Layer[] = paintValueAxisY(paint, scale, yFor);

  // Numeric x when the label column is mostly numeric, else row index.
  const numericCount = data.labelNumbers.filter((v) => v !== null).length;
  const numericX = data.labels.length > 0 && numericCount / data.labels.length >= 0.6;

  let xFor: (rowIndex: number) => number | null;
  if (numericX) {
    const xs = data.labelNumbers.filter((v): v is number => v !== null);
    const xScale = niceTicks(Math.min(...xs), Math.max(...xs), 5);
    const span = xScale.niceMax - xScale.niceMin;
    xFor = (i) => {
      const v = data.labelNumbers[i];
      return v === null ? null : frame.plot.x + frame.plot.width * ((v - xScale.niceMin) / span);
    };
    // X ticks along the bottom.
    xScale.ticks.forEach((tick, index) => {
      const x = frame.plot.x + frame.plot.width * ((tick - xScale.niceMin) / span);
      layers.push({
        type: 'shape',
        id: `xgrid-${index}`,
        content: { shape: 'rect', fill: paint.gridColor },
        position: { x: x - 0.5, y: frame.plot.y, width: 1, height: frame.plot.height },
      });
      layers.push({
        type: 'text',
        id: `xtick-${index}`,
        content: {
          text: formatChartTick(tick, xScale.step),
          style: {
            fontSize: paint.axisFontSize,
            fontFamily: paint.bodyFont,
            color: paint.axisTextColor,
            textAlign: 'center',
          },
        },
        position: {
          x,
          y: frame.plot.y + frame.plot.height + paint.axisFontSize * 1.2,
          anchor: 'center',
        },
      });
    });
  } else {
    const band = frame.plot.width / Math.max(1, data.labels.length);
    xFor = (i) => frame.plot.x + (i + 0.5) * band;
    layers.push(...paintCategoryAxisX(paint, (i) => frame.plot.x + (i + 0.5) * band));
  }

  // Dots are the whole chart, so they carry across a room; a crowded plot
  // gets smaller ones so that neighbours stay apart.
  const points = data.series.reduce(
    (sum, series) => sum + series.values.filter((value) => value !== null).length,
    0,
  );
  const share = points <= 16 ? 0.02 : points <= 40 ? 0.015 : 0.011;
  const r = Math.max(5, Math.round(Math.min(frame.plot.width, frame.plot.height * 1.4) * share));
  data.series.forEach((series, s) => {
    series.values.forEach((value, i) => {
      if (value === null) return;
      const x = xFor(i);
      if (x === null) return;
      layers.push({
        type: 'shape',
        id: `mark-${s}-${i}`,
        content: { shape: 'circle', fill: colors[s], fillOpacity: 0.85 },
        position: { x: x - r, y: yFor(value) - r, width: r * 2, height: r * 2 },
        animation: mark(Math.floor(i / 3) + s, 'dot'),
      });
    });
  });
  return layers;
}

// ============================================
// Legend, value labels, table
// ============================================

function paintLegend(
  paint: Paint,
  legend: ReturnType<typeof layoutLegend>,
  band: PxRect,
  fontSize: number,
): Layer[] {
  const layers: Layer[] = [];
  legend.items.forEach((item, index) => {
    const color = paint.colors[item.index % paint.colors.length];
    const rowCenterY = band.y + item.y + legend.rowHeight / 2;
    layers.push({
      type: 'shape',
      id: `legend-swatch-${index}`,
      content: { shape: 'rect', fill: color, borderRadius: 3 },
      position: {
        x: band.x + item.x,
        y: rowCenterY - item.swatchSize / 2,
        width: item.swatchSize,
        height: item.swatchSize,
      },
    });
    layers.push({
      type: 'text',
      id: `legend-label-${index}`,
      content: {
        text: item.label,
        style: { fontSize, fontFamily: paint.bodyFont, color: paint.context.theme.colors.text },
      },
      position: {
        x: band.x + item.x + item.swatchSize + fontSize * 0.5,
        y: rowCenterY - fontSize * 0.62,
      },
    });
  });
  return layers;
}

/** Whether a chart prints any value over another value, or over another bar. */
export function valueLabelsCollide(layers: readonly Layer[]): boolean {
  const values: { key: string; x: number; y: number; w: number; h: number }[] = [];
  const bars: typeof values = [];
  for (const layer of layers) {
    const { x, y, width, height } = layer.position;
    if (typeof x !== 'number' || typeof y !== 'number') continue;
    if (layer.type === 'text' && layer.id.startsWith('val-')) {
      const { fontSize } = layer.content.style;
      const w = layer.content.text.length * fontSize * CHART_CHAR_WIDTH_EM;
      values.push({ key: layer.id.slice(4), x, y, w, h: fontSize * 0.8 });
    } else if (layer.type === 'shape' && layer.id.startsWith('mark-')) {
      if (typeof width !== 'number' || typeof height !== 'number') continue;
      // Bars are placed by their corner, values by their middle.
      const middle = { x: x + width / 2, y: y + height / 2 };
      bars.push({ key: layer.id.slice(5), ...middle, w: width, h: height });
    }
  }
  return values.some((a, i) =>
    [...values.slice(i + 1), ...bars.filter((bar) => bar.key !== a.key)].some(
      (b) => Math.abs(a.x - b.x) < (a.w + b.w) / 2 && Math.abs(a.y - b.y) < (a.h + b.h) / 2,
    ),
  );
}

function valueLabel(
  paint: Paint,
  id: string,
  value: number,
  x: number,
  y: number,
  animation?: Animation,
  fontSize: number = paint.axisFontSize,
): Layer {
  return {
    type: 'text',
    id,
    content: {
      text: formatChartDataValue(value, paint.input.unit),
      style: {
        fontSize,
        fontFamily: paint.bodyFont,
        fontWeight: 'bold',
        color: paint.context.theme.colors.text,
        textAlign: 'center',
      },
    },
    position: { x, y, anchor: 'center' },
    ...(animation ? { animation } : {}),
  };
}

function tableLayer(
  table: ResolvedTable,
  band: PxRect,
  fontSize: number,
  input: ChartRenderInput,
  context: TemplateContext,
): Layer {
  const { theme } = context;
  const colors = resolveColorScheme(context, input.colorScheme);
  return {
    type: 'table',
    id: 'table',
    content: {
      headers: table.headers,
      rows: table.rows,
      align: table.align,
      style: {
        headerBackground: colors.accent,
        headerColor: pickContrastingText(colors.accent),
        cellBackground: withAlpha(theme.colors.text, 0.04),
        cellColor: theme.colors.text,
        borderColor: withAlpha(theme.colors.text, 0.15),
        fontSize,
        fontFamily: getThemeFont(context, 'body'),
        headerFontFamily: getThemeFont(context, 'title'),
        borderRadius: 8,
      },
    },
    position: { x: band.x, y: band.y, width: band.width, height: band.height },
    animation: { type: 'fadeIn', duration: 1, delay: 0.4 },
  };
}
