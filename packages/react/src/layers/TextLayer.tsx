/**
 * TextLayer Component
 *
 * Renders a text layer within an SVG block. Supports multi-line text,
 * styling options (font, color, shadow), and animations like fadeIn
 * and typewriter effects.
 *
 * Two rendering paths:
 *  - Plain text (`PlainTextLayer`) — SVG `<text>` + `<tspan>` per line, one
 *    style for the whole layer. Used for the common case and for
 *    backward-compat with content authored before rich text.
 *  - Rich text (`RichTextLayer`) — when `content.html` is set, the sanitized
 *    inline/block HTML renders inside a `<foreignObject>` so bold/italic/
 *    links (and, for layout textboxes, headings/lists) format individual
 *    runs. `<foreignObject>` is export-safe (video rasterizes via Chromium,
 *    PDF bypasses SVG) and already used by Video/Table layers.
 */

import {
  Fragment,
  useId,
  useLayoutEffect,
  useMemo,
  useRef,
  useState,
  type CSSProperties,
  type ReactNode,
} from 'react';
import type { TextLayer as TextLayerType } from '@bendyline/squisq/schemas';
import {
  ALERT_COLORS_DARK,
  ALERT_COLORS_LIGHT,
  ALERT_ICONS,
  ALERT_ICON_SIZE,
  DEFAULT_DOC_FONT,
  isHex,
  relativeLuminance,
  withAlpha,
} from '@bendyline/squisq/schemas';
import { MARKDOWN_ALERT_KINDS } from '@bendyline/squisq/markdown';
import { formatCountUp, wordRevealDelay } from '@bendyline/squisq/doc';
import {
  parseHtmlToNodes,
  sanitizeHtmlNodes,
  stringifyHtmlNodes,
} from '@bendyline/squisq/markdown';
// Import from the standalone marker module (not the `icons` barrel) so the
// player bundle doesn't pull in the ~2k-entry FontAwesome catalog.
import {
  hasIconMarker,
  splitIconMarkers,
  stripIconMarkers,
  iconClass,
} from '@bendyline/squisq/icon-marker';
import { getAnimationStyle } from '../utils/animationUtils';
import { resolveValue } from '../utils/layerUtils';
import { defsIdFor } from '../utils/defsId';
import { resolveFill, borderDashArray } from '../utils/fillStyle';
import { paintsForeignObjectLayersUnscaled } from '../utils/foreignObjectPaint';
import { FINAL_TEXT_ATTRIBUTE, withFinalText } from '../utils/textFit';

interface TextLayerProps {
  layer: TextLayerType;
  /** Viewport dimensions for percentage calculations */
  viewport: { width: number; height: number };
  /** Current time relative to block start */
  blockTime: number;
  /** Shared scale selected once for every text layer on this slide. */
  textScale?: number;
}

/**
 * Dispatch between the plain SVG-text renderer and the rich HTML renderer
 * based on whether the layer carries `content.html`.
 */
export function TextLayer(props: TextLayerProps) {
  if (props.layer.content.html?.trim()) return <RichTextLayer {...props} />;
  // Body text carrying inline-icon markers (authored `{[rocket]}` etc.) can't
  // render in the SVG `<text>` path — an icon is an `<i class="fa-…">` glyph,
  // not a code point we can place in a tspan. Route it through a foreignObject
  // instead, sizing the box to the wrapped content so it doesn't clip.
  if (hasIconMarker(props.layer.content.text ?? '')) return <IconTextLayer {...props} />;
  return <PlainTextLayer {...props} />;
}

/**
 * The scale a layer draws at: the slide's shared text scale, unless the layer
 * keeps its size (text inside a block embedded in the slide, such as a chart's
 * labels, sized for its own box).
 */
function keptScale(layer: TextLayerProps['layer'], fitScale: number): number {
  if (layer.content.style.keepSize) return 1;
  // Held text (a content slide's headline) never grows, but shrinks with the rest.
  return layer.content.style.holdSize ? Math.min(1, fitScale) : fitScale;
}

/** BlockRenderer's marker for text that counts in its fit but holds its size. */
function holdMarker(layer: TextLayerProps['layer']): 'true' | undefined {
  return layer.content.style.holdSize && !layer.content.style.keepSize ? 'true' : undefined;
}

/** The fit marker BlockRenderer scales; absent when the layer keeps its size. */
function fitTarget(
  layer: TextLayerProps['layer'],
  kind: 'html' | 'svg',
): 'html' | 'svg' | undefined {
  return layer.content.style.keepSize ? undefined : kind;
}

/** Escape text so it's safe inside the synthesized icon HTML. */
function escapeHtml(value: string): string {
  return value.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;');
}

/** Turn a marker-bearing string into HTML: text runs escaped, icons as `<i>`. */
function iconRunsToHtml(text: string): string {
  return splitIconMarkers(text)
    .map((run) =>
      run.type === 'icon'
        ? `<i class="${iconClass(run.family, run.name)}" aria-hidden="true"></i>`
        : escapeHtml(run.text).replace(/\n/g, '<br>'),
    )
    .join('');
}

/**
 * Renders template body text that contains inline icons. Geometry mirrors
 * `PlainTextLayer`/`layerBounds` (same anchor math), but the content lives in
 * a `<foreignObject>` so `<i class="fa-…">` glyphs render (export-safe: video
 * rasterizes via Chromium, which has the FA webfont embedded in the render
 * page). Height is derived from the wrapped, icon-free projection when the
 * layer has no explicit height, and overflow is visible to guard estimates.
 */
function IconTextLayer({ layer, viewport, blockTime, textScale: fitScale = 1 }: TextLayerProps) {
  const textScale = keptScale(layer, fitScale);
  const { content, position, animation } = layer;
  const { text, style } = content;

  const rawX = resolveValue(position.x, viewport.width);
  const rawY = resolveValue(position.y, viewport.height);
  const boxWidth =
    position.width != null ? resolveValue(position.width, viewport.width) : viewport.width;
  const anchor = position.anchor ?? 'top-left';
  const lineHeight = style.lineHeight || 1.4;
  const lineHeightPx = style.fontSize * lineHeight;
  const padding = style.padding ?? 0;

  // Estimate wrapped line count from the icon-free text so the box is tall
  // enough. Icons roughly occupy one character; the estimate need not be exact
  // because the foreignObject is `overflow: visible`.
  const plain = stripIconMarkers(text ?? '');
  const lines = plain.split('\n').flatMap((line) => wrapText(line, style.fontSize, boxWidth));
  const boxHeight =
    position.height != null
      ? resolveValue(position.height, viewport.height)
      : Math.max(lineHeightPx, lines.length * lineHeightPx) + padding * 2;

  const boxX = rawX - anchorAxis(anchor, boxWidth, 'x');
  const boxY = rawY - anchorAxis(anchor, boxHeight, 'y');

  const animStyle = getAnimationStyle(animation, blockTime);
  const html = useMemo(() => iconRunsToHtml(text ?? ''), [text]);

  const baseline = getDominantBaseline(style.verticalAlign, position.anchor);
  const verticalJustify =
    baseline === 'middle' ? 'center' : baseline === 'text-after-edge' ? 'flex-end' : 'flex-start';

  const boxStyle: CSSProperties = {
    boxSizing: 'border-box',
    width: '100%',
    height: '100%',
    display: 'flex',
    flexDirection: 'column',
    justifyContent: verticalJustify,
    padding,
    color: style.color,
    fontSize: `${style.fontSize * textScale}px`,
    fontFamily: style.fontFamily || DEFAULT_DOC_FONT,
    fontWeight: style.fontWeight || 'normal',
    fontStyle: style.fontStyle || 'normal',
    lineHeight,
    textAlign: style.textAlign ?? 'left',
    ...(style.shadow ? { textShadow: '0 2px 3px rgba(0,0,0,0.7)' } : {}),
  };

  return (
    <g
      className={`block-layer block-layer--text ${animStyle.className}`}
      style={animStyle.style}
      data-layer-id={layer.id}
    >
      <foreignObject
        x={boxX}
        y={boxY}
        width={boxWidth}
        height={boxHeight}
        style={{ overflow: 'visible' }}
      >
        {/* Outer box owns the flex/vertical-centering; the inner div is a
            single flex item so the rich content (text + inline `<i>` icons)
            flows inline instead of each node becoming a stacked flex item. */}
        <div
          {...({ xmlns: 'http://www.w3.org/1999/xhtml' } as Record<string, string>)}
          data-squisq-text-fit={fitTarget(layer, 'html')}
          data-squisq-text-hold={holdMarker(layer)}
          data-squisq-base-font-size={style.fontSize}
          style={boxStyle}
        >
          <div
            data-squisq-text-content="true"
            style={{
              width: '100%',
              whiteSpace: 'pre-wrap',
              wordBreak: 'break-word',
              ...baselineShiftStyle(style.baselineShift),
            }}
            dangerouslySetInnerHTML={{ __html: html }}
          />
        </div>
      </foreignObject>
    </g>
  );
}

function PlainTextLayer({ layer, viewport, blockTime, textScale: fitScale = 1 }: TextLayerProps) {
  const textScale = keptScale(layer, fitScale);
  const defsId = defsIdFor(useId(), layer.id);
  const { content, position, animation } = layer;
  const { text, style } = content;

  // Resolve position values to pixels. `position.x/y` is the layer's
  // anchor *point*; `position.anchor` says where on the box that point
  // sits (matching `layerBounds` in the editor).
  const rawX = resolveValue(position.x, viewport.width);
  const rawY = resolveValue(position.y, viewport.height);
  const boxWidth =
    position.width != null ? resolveValue(position.width, viewport.width) : undefined;
  const boxHeight =
    position.height != null ? resolveValue(position.height, viewport.height) : undefined;
  const maxWidth = boxWidth;

  const textAnchor = getTextAnchor(style.textAlign, position.anchor);
  const dominantBaseline = getDominantBaseline(style.verticalAlign, position.anchor);
  // WebKit (Safari, iOS/iPadOS web views) treats dominant-baseline as
  // non-inherited, per SVG 1.1: set only on <text>, the glyphs inside each
  // <tspan> fall back to the alphabetic baseline and sit ~one ascent above
  // where Chromium draws them, out of line with foreignObject rich text.
  // Every tspan that holds text therefore carries the baseline itself.
  const tspanBaseline = dominantBaseline as 'text-before-edge' | 'middle' | 'text-after-edge';

  // The pivot is the box edge or centre matching the alignment, so boxed layers
  // anchored top-left (as the template designer creates them) align inside their
  // box. A layer without a box pivots on x/y itself (x:'50%' + anchor:'center').
  const anchor = position.anchor ?? 'top-left';
  const x = pivotX(rawX, boxWidth, anchor, textAnchor);
  const y = pivotY(rawY, boxHeight, anchor, dominantBaseline);
  const fitWidth =
    boxWidth ??
    (textAnchor === 'middle'
      ? Math.max(0, Math.min(x, viewport.width - x) * 2)
      : textAnchor === 'end'
        ? Math.max(0, x)
        : Math.max(0, viewport.width - x));
  const fitHeight =
    boxHeight ??
    (dominantBaseline === 'middle'
      ? Math.max(0, Math.min(y, viewport.height - y) * 2)
      : dominantBaseline === 'text-after-edge'
        ? Math.max(0, y)
        : Math.max(0, viewport.height - y));

  const animStyle = getAnimationStyle(animation, blockTime);

  // `countUp` derives its digits from the block clock — a pure function of
  // time, so live playback and offline capture print the same number for the
  // same instant. Layout uses the final text so the box never reflows.
  const isCountUp = animation?.type === 'countUp';
  const isWordReveal = animation?.type === 'wordReveal';
  const finalText =
    (isCountUp && animation ? formatCountUp(text ?? '', animation, Infinity) : text) ?? '';
  const displayText =
    isCountUp && animation ? formatCountUp(text ?? '', animation, blockTime) : finalText;
  const counting = displayText !== finalText;

  const clampLines = (all: string[]): string[] => {
    if (!style.maxLines || all.length <= style.maxLines) return all;
    const kept = all.slice(0, style.maxLines);
    kept[kept.length - 1] = kept[kept.length - 1].replace(/\s*$/, '') + '...';
    return kept;
  };
  const wrappedFinal = maxWidth
    ? finalText.split('\n').flatMap((line) => wrapText(line, style.fontSize, maxWidth))
    : finalText.split('\n');
  const finalLines = clampLines(wrappedFinal);
  const lines = !counting
    ? finalLines
    : clampLines(
        maxWidth ? layIntoLines(displayText, finalText, wrappedFinal) : displayText.split('\n'),
      );
  const lineHeight = style.lineHeight || 1.4;
  const lineHeightPx = style.fontSize * lineHeight;

  // shrinkToFit: measure the real glyphs and scale the text down (never up)
  // so it stays inside the layer box. Wrapping only picks line breaks from a
  // width *estimate* — SVG text still renders at natural glyph width, so a
  // wide display face can overflow the box without this guard. The block
  // also centers on the anchor: with dominant-baseline middle, extra wrapped
  // lines normally hang below the pivot, pushing the block off-center.
  const shrinkToFit = style.shrinkToFit === true;
  const centerBlock = shrinkToFit && dominantBaseline === 'middle';
  const firstLineDy = centerBlock ? -((lines.length - 1) / 2) * lineHeightPx : 0;
  // style.baselineShift is in em; user units here are the font's own px, so it
  // follows textScale and the fit transform like the glyphs do.
  const baselineShiftPx = (style.baselineShift ?? 0) * style.fontSize;
  const textRef = useRef<SVGTextElement | null>(null);
  const [fit, setFit] = useState<{ scale: number; cx: number; cy: number } | null>(null);
  const linesKey = finalLines.join('\n');
  useLayoutEffect(() => {
    if (!shrinkToFit) {
      setFit(null);
      return;
    }
    const element = textRef.current;
    // getBBox is unavailable in non-visual test DOMs; the guard is a
    // progressive enhancement there.
    if (!element || typeof element.getBBox !== 'function') return;
    const measure = (): void => {
      try {
        // getBBox reports local user space, unaffected by this element's own
        // transform — measuring after a shrink cannot feed back into itself.
        const bbox = withFinalText(element, () => element.getBBox());
        if (bbox.width <= 0 || bbox.height <= 0) return;
        const maxW = boxWidth ?? viewport.width;
        const maxH = boxHeight ?? viewport.height;
        const scale = Math.min(1, maxW / bbox.width, maxH / bbox.height);
        // Shrink toward the text's own alignment edge: the pivot already sits
        // on it horizontally, so left-aligned text keeps its margin instead of
        // drifting toward the centre of its box.
        const cy =
          dominantBaseline === 'middle'
            ? bbox.y + bbox.height / 2
            : dominantBaseline === 'text-after-edge'
              ? bbox.y + bbox.height
              : bbox.y;
        setFit(scale < 0.995 ? { scale, cx: x, cy } : null);
      } catch {
        // Detached node (e.g. mid-unmount) — keep the previous fit.
      }
    };
    measure();
    // Webfonts change glyph metrics; re-measure once they are ready.
    const fonts = element.ownerDocument?.fonts;
    if (fonts && fonts.status !== 'loaded') {
      let cancelled = false;
      void fonts.ready.then(() => {
        if (!cancelled) measure();
      });
      return () => {
        cancelled = true;
      };
    }
  }, [
    shrinkToFit,
    linesKey,
    x,
    dominantBaseline,
    boxWidth,
    boxHeight,
    viewport.width,
    viewport.height,
    style.fontSize,
    style.fontFamily,
    style.fontWeight,
  ]);
  const fitTransform = fit
    ? `translate(${fit.cx} ${fit.cy}) scale(${fit.scale}) translate(${-fit.cx} ${-fit.cy})`
    : undefined;

  const textStyles: Record<string, string | number> = {
    fontSize: `${style.fontSize}px`,
    fontFamily: style.fontFamily || DEFAULT_DOC_FONT,
    fontWeight: style.fontWeight || 'normal',
    fontStyle: style.fontStyle || 'normal',
    fill: style.color,
  };

  const filterId = style.shadow ? `shadow-${defsId}` : undefined;

  // Word reveal: every word is its own <tspan> with its own start offset
  // (`--anim-delay`), so narration-aligned `wordTimes` and plain staggers are
  // both a single CSS animation per word — seekable like everything else.
  let wordIndex = 0;
  const renderLine = (line: string): ReactNode => {
    if (!isWordReveal || !animation || !line) return line || '\u00A0';
    const words = line.split(' ');
    return words.map((word, w) => {
      const delay = wordRevealDelay(animation, wordIndex++);
      return (
        <Fragment key={w}>
          {w > 0 ? ' ' : null}
          <tspan
            className="anim-word"
            dominantBaseline={tspanBaseline}
            style={{ '--anim-delay': `${delay}s` } as CSSProperties}
          >
            {word}
          </tspan>
        </Fragment>
      );
    });
  };

  return (
    <g
      className={`block-layer block-layer--text ${animStyle.className}`}
      style={animStyle.style}
      data-layer-id={layer.id}
    >
      {style.shadow && (
        <defs>
          <filter id={filterId} x="-20%" y="-20%" width="140%" height="140%">
            <feDropShadow dx="0" dy="2" stdDeviation="3" floodColor="rgba(0,0,0,0.7)" />
          </filter>
        </defs>
      )}

      {/* Background / border box. When the layer has an explicit box
          (width + height — as the template designer always creates), the
          fill and border cover that rectangle: text is, after all, a
          rectangle. Without a box we fall back to a snug rect hugging the
          text (legacy behavior for point-anchored text). */}
      <TextBox
        layerId={defsId}
        style={style}
        box={
          boxWidth != null && boxHeight != null
            ? {
                x: rawX - anchorAxis(anchor, boxWidth, 'x'),
                y: rawY - anchorAxis(anchor, boxHeight, 'y'),
                width: boxWidth,
                height: boxHeight,
              }
            : {
                x: x - (style.padding || 16),
                y: y - style.fontSize - (style.padding || 16),
                width: getTextBoxWidth(finalLines, style) + (style.padding || 16) * 2,
                height: lines.length * lineHeightPx + (style.padding || 16) * 2,
              }
        }
      />

      {/* A shared scale is applied around each layer's own alignment pivot.
          Every text layer receives the same factor from BlockRenderer, so
          headings, markers, and item bodies preserve their hierarchy. */}
      <g
        data-squisq-text-fit={fitTarget(layer, 'svg')}
        data-squisq-text-hold={holdMarker(layer)}
        data-squisq-base-font-size={
          fitTarget(layer, 'svg') ? layer.content.style.fontSize : undefined
        }
        data-squisq-fit-width={fitWidth}
        data-squisq-fit-height={fitHeight}
        style={{
          transform: `scale(${textScale})`,
          transformOrigin: `${x}px ${y}px`,
          transformBox: 'view-box',
        }}
      >
        <text
          ref={textRef}
          data-squisq-text-content="true"
          {...(counting ? { [FINAL_TEXT_ATTRIBUTE]: linesKey } : {})}
          x={x}
          y={y}
          textAnchor={textAnchor as 'start' | 'middle' | 'end'}
          dominantBaseline={tspanBaseline}
          // WebKit lays SVG text out at its on-screen size and rounds each
          // glyph there, so small labels on a scaled-down slide ran ~10% wider
          // than Chromium draws them and than the wrap estimates assume.
          // Geometric precision lays text out at its authored size in both.
          textRendering="geometricPrecision"
          style={textStyles}
          filter={filterId ? `url(#${filterId})` : undefined}
          transform={fitTransform}
        >
          {lines.map((line, i) => (
            <tspan
              key={i}
              x={x}
              dy={i === 0 ? firstLineDy + baselineShiftPx : lineHeightPx}
              dominantBaseline={tspanBaseline}
            >
              {renderLine(line)}
              {/* Words either side of a line break stay apart in the text content
                  (copy, screen readers) through a space with no advance: a plain
                  trailing space would widen the line and push centred lines half a
                  space left. */}
              {i < lines.length - 1 && <tspan style={{ fontSize: 0 }}> </tspan>}
            </tspan>
          ))}
        </text>
      </g>
    </g>
  );
}

/**
 * An alert inside a slide's prose: a tinted panel with a bar, its icon and
 * its title in the kind's colour. The sanitizer drops inline SVG, so the icon
 * is painted as the title's `::before`, as a data URL in that colour.
 */
function alertCss(cls: string, layer: TextLayerType): string {
  const text = layer.content.style.color ?? '';
  const standard =
    isHex(text) && relativeLuminance(text) > 0.5 ? ALERT_COLORS_DARK : ALERT_COLORS_LIGHT;
  const at = `.${cls} [data-squisq-alert]`;
  return (
    `${at}{margin:.5em 0;padding:.5em .8em .55em;border-left:.16em solid;border-radius:.18em}` +
    `${at}>[data-squisq-alert-title]{display:flex;align-items:center;gap:.4em;margin:0 0 .15em;font-weight:700;line-height:1.3}` +
    `${at}>[data-squisq-alert-title]::before{content:'';flex:none;width:1.05em;height:1.05em;background:center/contain no-repeat}` +
    MARKDOWN_ALERT_KINDS.map((kind) => {
      // A document's own template can set these, and the rules below reach the
      // whole page: only a hex colour, which is all a theme gives, may enter.
      const given = layer.content.alertColors?.[kind];
      const color = typeof given === 'string' && isHex(given) ? given : standard[kind];
      const { shape, mark } = ALERT_ICONS[kind];
      const svg =
        `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 ${ALERT_ICON_SIZE} ${ALERT_ICON_SIZE}">` +
        `<path fill="${color}" fill-rule="evenodd" d="${shape}${mark}"/></svg>`;
      const own = `.${cls} [data-squisq-alert="${kind}"]`;
      return (
        `${own}{border-color:${color};background:${withAlpha(color, 0.12)}}` +
        `${own}>[data-squisq-alert-title]{color:${color}}` +
        `${own}>[data-squisq-alert-title]::before{background-image:url("data:image/svg+xml,${encodeURIComponent(svg)}")}`
      );
    }).join('')
  );
}

/**
 * Rich-text path: render `content.html` as sanitized HTML inside a
 * `<foreignObject>` so individual runs can carry their own formatting
 * (bold/italic/links, and headings/lists for layout textboxes). The box
 * geometry matches `PlainTextLayer`/`layerBounds`, so selection and
 * drag/resize stay aligned. `content.text` remains the plain projection
 * used by export/search.
 */
function RichTextLayer({ layer, viewport, blockTime, textScale: fitScale = 1 }: TextLayerProps) {
  const textScale = keptScale(layer, fitScale);
  // The rules below apply to the whole page, so the class must be this layer's
  // alone: two slides may hold layers with the same id and different colours.
  const cls = `squisq-rich-text-${defsIdFor(useId(), layer.id)}`;
  const { content, position, animation } = layer;
  const { html, style } = content;

  const rawX = resolveValue(position.x, viewport.width);
  const rawY = resolveValue(position.y, viewport.height);
  const boxWidth =
    position.width != null ? resolveValue(position.width, viewport.width) : viewport.width;
  const boxHeight =
    position.height != null
      ? resolveValue(position.height, viewport.height)
      : style.fontSize * (style.lineHeight || 1.4) * 2;
  const anchor = position.anchor ?? 'top-left';
  const boxX = rawX - anchorAxis(anchor, boxWidth, 'x');
  const boxY = rawY - anchorAxis(anchor, boxHeight, 'y');

  // Re-sanitize at render time — `html` is untrusted. Memoized so the
  // per-frame `blockTime` updates don't re-parse the HTML each frame.
  const safeHtml = useMemo(
    () => stringifyHtmlNodes(sanitizeHtmlNodes(parseHtmlToNodes(html ?? ''))),
    [html],
  );

  const animStyle = getAnimationStyle(animation, blockTime);

  const verticalJustify =
    style.verticalAlign === 'middle'
      ? 'center'
      : style.verticalAlign === 'bottom'
        ? 'flex-end'
        : 'flex-start';

  const hasBorder = !!(style.borderColor && (style.borderWidth ?? 0) > 0);

  // Box decoration uses CSS (foreignObject is HTML); gradients/backgroundOpacity
  // are deferred to the SVG path — solid background covers the common case.
  const boxStyle: CSSProperties = {
    boxSizing: 'border-box',
    width: '100%',
    height: '100%',
    display: 'flex',
    flexDirection: 'column',
    justifyContent: verticalJustify,
    padding: style.padding ?? 0,
    color: style.color,
    fontSize: `${style.fontSize * textScale}px`,
    fontFamily: style.fontFamily || DEFAULT_DOC_FONT,
    fontWeight: style.fontWeight || 'normal',
    fontStyle: style.fontStyle || 'normal',
    lineHeight: style.lineHeight || 1.4,
    textAlign: style.textAlign ?? 'left',
    overflow: 'hidden',
    ...(style.background ? { background: style.background } : {}),
    ...(hasBorder
      ? {
          border: `${style.borderWidth}px ${style.borderStyle ?? 'solid'} ${style.borderColor}`,
          borderRadius: 4,
        }
      : {}),
    ...(style.shadow ? { textShadow: '0 2px 3px rgba(0,0,0,0.7)' } : {}),
  };

  // Scoped reset so authored block elements (headings, lists, paragraphs)
  // render tightly inside the box rather than with the UA's large margins.
  const stickyHeader = !paintsForeignObjectLayersUnscaled();
  const listStylePosition =
    style.textAlign === 'center' || style.textAlign === 'right' ? 'inside' : 'outside';
  const stopEmbeddedTableEvent = (event: React.SyntheticEvent): void => {
    const target = event.target as Element | null;
    if (target?.closest?.('[data-squisq-table-scroll]')) event.stopPropagation();
  };
  const scopedCss =
    `.${cls}{margin:0}` +
    `.${cls} p{margin:0 0 .4em}` +
    `.${cls} h1,.${cls} h2,.${cls} h3,.${cls} h4,.${cls} h5,.${cls} h6{margin:0 0 .3em;line-height:1.2}` +
    // Left-aligned prose uses outside markers for a proper hanging indent.
    // Centered/right-aligned lists keep markers inside so they stay beside
    // their text. The editor wraps each item's text in a `<p>`, so flatten it
    // to inline or the block paragraph drops below an inside marker.
    `.${cls} ul,.${cls} ol{margin:0 0 .7em;padding-left:1.2em;list-style-position:${listStylePosition}}` +
    `.${cls} li{margin:0}` +
    `.${cls} li[data-squisq-build-item]{list-style:none}` +
    // A task item's box is its marker; a bullet beside it read "• ☐ Task".
    `.${cls} li[data-squisq-task]{list-style:none}` +
    `.${cls} [data-squisq-build-row]{display:flex;gap:.35em}` +
    `.${cls} [data-squisq-build-row]>span{flex:0 0 1.4em;text-align:right;margin-left:-1.75em}` +
    `.${cls} [data-squisq-build-row]>div{min-width:0;flex:1}` +
    `.${cls} li>p{display:inline;margin:0}` +
    // Content slides can contain a table alongside prose, so they cannot use
    // the dedicated TableLayer. The generated wrapper gives the table its own
    // bounded scroll viewport; a slightly smaller table type scale lets a
    // typical 5–6-row table fit without scrolling while retaining readable
    // prose above it. The rgba declarations are fallbacks for browsers
    // without color-mix().
    `.${cls} [data-squisq-table-scroll]{width:100%;max-height:20em;margin:.35em 0;overflow:auto;overscroll-behavior:contain;box-sizing:border-box}` +
    `.${cls} table{width:100%;min-width:48em;margin:0;border-collapse:separate;border-spacing:0;table-layout:fixed;font-size:.76em;line-height:1.2}` +
    // A narrow table needs no wide minimum: 48em held a three-column budget
    // at its base size, so the slide could not grow at all (the table would
    // have scrolled sideways) and stayed in the top third of an empty frame.
    [1, 2, 3, 4, 5]
      .map(
        (columns) =>
          `.${cls} table[data-squisq-table-columns="${columns}"]{min-width:${columns * 9}em}`,
      )
      .join('') +
    `.${cls} th,.${cls} td{box-sizing:border-box;padding:.28em .45em;border:1px solid rgba(127,127,127,.55);border-color:color-mix(in srgb,currentColor 32%,transparent);vertical-align:top;white-space:normal;overflow-wrap:anywhere}` +
    // WebKit paints a sticky cell in a foreignObject without the slide's scale
    // (utils/foreignObjectPaint.ts), blanking the table: there the header scrolls.
    `.${cls} th{${stickyHeader ? 'position:sticky;top:0;z-index:1;' : ''}background:rgba(127,127,127,.16);background:color-mix(in srgb,currentColor 12%,transparent);font-weight:600}` +
    `.${cls} tbody tr:nth-child(even){background:rgba(127,127,127,.07);background:color-mix(in srgb,currentColor 5%,transparent)}` +
    `.${cls} *:first-child{margin-top:0}.${cls} *:last-child{margin-bottom:0}` +
    `.${cls} a{color:inherit;text-decoration:underline}` +
    (safeHtml.includes('data-squisq-alert') ? alertCss(cls, layer) : '');

  return (
    <g
      className={`block-layer block-layer--text ${animStyle.className}`}
      style={animStyle.style}
      data-layer-id={layer.id}
    >
      <foreignObject
        x={boxX}
        y={boxY}
        width={boxWidth}
        height={boxHeight}
        // html2canvas rasterizes the complete SVG as an image. Keep the SVG
        // `color` property aligned with the XHTML text so that a dark host
        // page cannot supply white currentColor while that image is decoded.
        color={style.color}
        style={{ color: style.color }}
      >
        {/* xmlns is required for HTML inside SVG foreignObject (see TableLayer) */}
        <div
          {...({ xmlns: 'http://www.w3.org/1999/xhtml' } as Record<string, string>)}
          data-squisq-text-fit={fitTarget(layer, 'html')}
          data-squisq-text-hold={holdMarker(layer)}
          data-squisq-base-font-size={style.fontSize}
          style={boxStyle}
          onPointerDown={stopEmbeddedTableEvent}
          onClick={stopEmbeddedTableEvent}
          onWheel={stopEmbeddedTableEvent}
          onKeyDown={stopEmbeddedTableEvent}
        >
          <style>{scopedCss}</style>
          <div
            data-squisq-text-content="true"
            className={cls}
            // Keep the foreground on the XHTML content itself. html2canvas
            // serializes the surrounding SVG before rasterizing it, and
            // Chromium can lose color inherited from the foreignObject's
            // outer sizing box during that round-trip.
            style={{
              width: '100%',
              color: style.color,
              whiteSpace: 'pre-wrap',
              wordBreak: 'break-word',
              ...baselineShiftStyle(style.baselineShift),
            }}
            dangerouslySetInnerHTML={{ __html: safeHtml }}
          />
        </div>
      </foreignObject>
    </g>
  );
}

/**
 * The text layer's background + border rect. Renders nothing unless a
 * fill (solid or gradient) or a visible border is configured.
 */
function TextBox({
  layerId,
  style,
  box,
}: {
  layerId: string;
  style: import('@bendyline/squisq/schemas').TextStyle;
  box: { x: number; y: number; width: number; height: number };
}) {
  const hasFill = !!(style.background || style.backgroundGradient);
  const hasBorder = !!(style.borderColor && (style.borderWidth ?? 0) > 0);
  if (!hasFill && !hasBorder) return null;

  const { fill, def } = resolveFill(layerId, style.background, style.backgroundGradient);
  const dash = borderDashArray(style.borderStyle, style.borderWidth);
  return (
    <>
      {def && <defs>{def}</defs>}
      <rect
        x={box.x}
        y={box.y}
        width={box.width}
        height={box.height}
        fill={hasFill ? fill : 'none'}
        fillOpacity={hasFill ? style.backgroundOpacity : undefined}
        stroke={hasBorder ? style.borderColor : undefined}
        strokeWidth={hasBorder ? style.borderWidth : undefined}
        strokeDasharray={hasBorder ? dash : undefined}
        rx={4}
        ry={4}
      />
    </>
  );
}

function getTextAnchor(align?: 'left' | 'center' | 'right', anchor?: string): string {
  // Explicit alignment takes precedence
  if (align === 'center') return 'middle';
  if (align === 'right') return 'end';
  if (align === 'left') return 'start';

  // Otherwise infer from position anchor
  if (anchor?.includes('right')) return 'end';
  if (anchor === 'center') return 'middle';
  return 'start';
}

/** `TextStyle.baselineShift` for HTML text: em of the element's own (scaled) font size. */
function baselineShiftStyle(shift: number | undefined): Record<string, string> {
  return shift ? { position: 'relative', top: `${shift}em` } : {};
}

/**
 * Map vertical alignment (or, when unset, the position anchor) to SVG
 * dominant-baseline. Explicit `verticalAlign` wins so the editor can set
 * top/middle/bottom independently of the box-placement anchor.
 */
function getDominantBaseline(verticalAlign?: 'top' | 'middle' | 'bottom', anchor?: string): string {
  if (verticalAlign === 'top') return 'text-before-edge';
  if (verticalAlign === 'middle') return 'middle';
  if (verticalAlign === 'bottom') return 'text-after-edge';

  if (anchor?.includes('bottom')) return 'text-after-edge';
  if (anchor === 'center') return 'middle';
  return 'text-before-edge';
}

/**
 * Horizontal pivot for the text. Derives the box's left edge from the
 * anchor point (`rawX`) and the box width, then offsets to the edge/centre
 * matching `textAnchor`. Falls back to the raw point when no width is set.
 */
function pivotX(
  rawX: number,
  width: number | undefined,
  anchor: string,
  textAnchor: string,
): number {
  if (width == null) return rawX;
  const boxLeft = rawX - anchorAxis(anchor, width, 'x');
  if (textAnchor === 'middle') return boxLeft + width / 2;
  if (textAnchor === 'end') return boxLeft + width;
  return boxLeft;
}

/**
 * Vertical pivot for the text. Mirror of {@link pivotX} for the box's top
 * edge and the resolved dominant-baseline. Falls back to the raw point
 * when no height is set.
 */
function pivotY(
  rawY: number,
  height: number | undefined,
  anchor: string,
  dominantBaseline: string,
): number {
  if (height == null) return rawY;
  const boxTop = rawY - anchorAxis(anchor, height, 'y');
  if (dominantBaseline === 'middle') return boxTop + height / 2;
  if (dominantBaseline === 'text-after-edge') return boxTop + height;
  return boxTop;
}

/** Anchor-point offset along one axis, matching `layerBounds` in the editor. */
function anchorAxis(anchor: string, size: number, axis: 'x' | 'y'): number {
  if (anchor === 'center') return size / 2;
  if (axis === 'x') return anchor.includes('right') ? size : 0;
  return anchor.includes('bottom') ? size : 0;
}

/**
 * Estimate text box width based on content (rough approximation).
 */
function getTextBoxWidth(lines: string[], style: { fontSize: number }): number {
  // A loop: spreading one argument per line overflows the stack on a very long text.
  let maxLineLength = 0;
  for (const line of lines) maxLineLength = Math.max(maxLineLength, line.length);
  // Rough estimate: average character width is ~0.55 * fontSize
  return maxLineLength * style.fontSize * 0.55;
}

/**
 * Break `text` where `finalText` was broken into `finalLines`, word for word.
 * The two differ only in the digits of one word, which may itself have been
 * broken: its pieces then fill up in order.
 */
function layIntoLines(text: string, finalText: string, finalLines: string[]): string[] {
  const words = text.split(/\s+/).filter(Boolean);
  const finalWords = finalText.split(/\s+/).filter(Boolean);
  let index = 0;
  let placed = 0;
  return finalLines.map((line) =>
    line
      .split(/\s+/)
      .filter(Boolean)
      .map((piece) => {
        const start = placed;
        placed += piece.length;
        const ends = placed >= (finalWords[index]?.length ?? 0);
        const shown = (words[index] ?? '').slice(start, ends ? undefined : placed);
        if (ends) {
          index += 1;
          placed = 0;
        }
        return shown;
      })
      .join(' '),
  );
}

/**
 * Wrap text to fit within a maximum width.
 * Uses character-based estimation for line breaking.
 */
function wrapText(text: string, fontSize: number, maxWidth: number): string[] {
  if (!text.trim()) return [''];

  // Estimate characters per line (average char width ~0.5 * fontSize for most fonts)
  const avgCharWidth = fontSize * 0.5;
  const charsPerLine = Math.floor(maxWidth / avgCharWidth);

  if (charsPerLine <= 0) return [text];

  const words = text.split(/\s+/);
  const lines: string[] = [];
  let currentLine = '';

  for (const word of words) {
    const testLine = currentLine ? `${currentLine} ${word}` : word;

    if (testLine.length <= charsPerLine) {
      currentLine = testLine;
    } else {
      // Current line is full, start new line
      if (currentLine) {
        lines.push(currentLine);
      }
      // Handle words longer than a line
      if (word.length > charsPerLine) {
        // Break long word
        let remaining = word;
        while (remaining.length > charsPerLine) {
          lines.push(remaining.slice(0, charsPerLine));
          remaining = remaining.slice(charsPerLine);
        }
        currentLine = remaining;
      } else {
        currentLine = word;
      }
    }
  }

  // Add remaining text
  if (currentLine) {
    lines.push(currentLine);
  }

  return lines.length > 0 ? lines : [''];
}
