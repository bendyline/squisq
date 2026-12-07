/**
 * Transcript Block Template
 *
 * One conversational beat: a speaker (avatar + name) and a message
 * bubble, with variants for plain speech, private thought (muted,
 * italic), and a tool invocation (mono chip + result line). A second
 * speaker turns the beat into a handoff — two avatars joined by an
 * arrow with the message beneath — which is how agent-to-agent
 * delegation renders.
 *
 * Built for playback of recorded agent sessions (Gezel run recordings
 * are the first consumer), but deliberately generic: any interview,
 * chat, or dialogue content fits. Avatar images are optional; a missing
 * `speakerImage` renders an initials medallion so transcripts never
 * depend on media being present.
 *
 * Adapts font sizes and positioning for different viewports. Shared by
 * both site and app doc renderers.
 */

import type { Layer } from '../../schemas/Doc.js';
import type { TemplateContext, TranscriptBlockInput } from '../../schemas/BlockTemplates.js';
import { withAlpha } from '../../schemas/colorUtils.js';
import { createBackgroundLayer, estimateProseLineCount } from './captionUtils.js';
import { fitWrapWidth } from './featureBlock.js';
import {
  getThemeFont,
  resolveColorScheme,
  shouldUseShadow,
  themedFontSize,
  themedSurfaceGradient,
} from '../utils/themeUtils.js';

const MESSAGE_LINE_HEIGHT = 1.35;
/**
 * Smallest size a long message steps down to before it clamps (with an
 * ellipsis). It used to clamp at seven lines whatever the room; the bubble
 * holds about twice that at this size.
 */
const SPEECH_FLOOR_PX = 24;
const HANDOFF_FLOOR_PX = 22;
/** The bubble's tallest, as a share of the frame (less with a result line under it). */
const BUBBLE_MAX_PCT = 56;
const BUBBLE_MAX_WITH_RESULT_PCT = 46;
/** The bubble's padding below the message, as a share of the frame. */
const BUBBLE_BOTTOM_PAD_PCT = 4.5;

/**
 * The message's base size. A short beat reads larger: the slideshow grows
 * SVG text only while its wrapped lines still fit their box, so a message
 * set small with lines already filling the bubble could not grow at all.
 */
function messageBasePx(text: string): number {
  return text.length <= 100 ? 48 : text.length <= 200 ? 42 : text.length <= 360 ? 36 : 32;
}

interface MessageFit {
  fontSize: number;
  /** The box the renderer wraps the message in, in px. */
  wrapWidthPx: number;
  /** Lines the message wraps to (at most `capacity`). */
  lines: number;
  /**
   * Lines the room holds at this size: the layer's clamp. Not `lines` — a
   * layout that remaps the layer into a narrower column (a picture beside the
   * beat) rewraps it to more lines, and clamping at the full-frame count cut
   * the message off there.
   */
  capacity: number;
  heightPx: number;
}

/**
 * Size and wrap the message so every painted line stays in its column: the
 * renderer breaks at a half-em per character, and CJK, emoji and monospace
 * text paint wider, so those get a narrower wrap box (`fitWrapWidth`). A
 * message taller than `maxHeightPx` steps down toward `floorSize`; only
 * past that does `lines` fall short of the text (the layer clamps there).
 * The line count is the renderer's own for the box.
 */
function fitMessage(
  text: string,
  baseSize: number,
  floorSize: number,
  columnPx: number,
  fontFamily: string,
  maxHeightPx: number,
): MessageFit {
  const floor = Math.min(baseSize, floorSize);
  for (let fontSize = baseSize; ; fontSize = Math.max(floor, fontSize - 2)) {
    const wrapWidthPx = fitWrapWidth(text, fontSize, columnPx, fontFamily);
    const wrapped = estimateProseLineCount(text, fontSize, wrapWidthPx);
    const room = Math.max(1, Math.floor(maxHeightPx / (fontSize * MESSAGE_LINE_HEIGHT)));
    if (wrapped <= room || fontSize <= floor) {
      const lines = Math.min(room, wrapped);
      return {
        fontSize,
        wrapWidthPx,
        lines,
        capacity: room,
        heightPx: lines * fontSize * MESSAGE_LINE_HEIGHT,
      };
    }
  }
}

const pct = (value: number) => `${Number(value.toFixed(2))}%`;

export function transcriptBlock(rawInput: TranscriptBlockInput, context: TemplateContext): Layer[] {
  // Generic materialization (auto-templating, catalogs) reaches every
  // template with sparse inputs; a transcript with no speaker or text
  // still renders a legible empty beat rather than throwing.
  const input: TranscriptBlockInput = {
    ...rawInput,
    speaker: rawInput.speaker ?? (rawInput as { title?: string }).title ?? 'Speaker',
    text: rawInput.text ?? '',
  };
  const { theme } = context;
  const scheme = resolveColorScheme(context, input.colorScheme);
  const variant = input.variant ?? 'speech';
  const side = input.side ?? 'left';
  const handoff = typeof input.counterpartName === 'string' && input.counterpartName.length > 0;

  const bodyFont = getThemeFont(context, 'body');
  const monoFont = getThemeFont(context, 'mono');
  const nameFontSize = themedFontSize(26, context, false);
  const metaFontSize = themedFontSize(22, context, false);

  const bubbleFill =
    variant === 'thought'
      ? withAlpha(theme.colors.text, 0.05)
      : variant === 'tool'
        ? withAlpha(scheme.accent, 0.12)
        : withAlpha(theme.colors.text, 0.08);
  const textColor = variant === 'thought' ? theme.colors.textMuted : theme.colors.text;

  const layers: Layer[] = [createBackgroundLayer('bg', themedSurfaceGradient(context, 160))];

  if (handoff) {
    return [...layers, ...handoffLayers(input, context, scheme.accent, textColor, bubbleFill)];
  }

  // Speaker column on the chosen side; the bubble takes the rest. The speaker
  // row keeps one place from beat to beat (a recorded conversation plays as a
  // run of these), and the bubble grows down from it.
  const { width: W, height: H } = context.viewport;
  const avatarX = side === 'left' ? '12%' : '88%';
  const columnXPct = side === 'left' ? 20 : 18;
  const columnX = `${columnXPct}%`;
  const bubbleWidthPct = 62;
  const nameTopPct = 28;
  const bubbleTopPct = 33;
  const hasToolName = variant === 'tool' && !!input.toolName;
  const messageTopPct = bubbleTopPct + (hasToolName ? 9 : 3.5);
  const messageFont = variant === 'tool' ? monoFont : bodyFont;
  const hasResult = variant === 'tool' && !!input.resultText;
  // The bubble stays clear of the result line (when there is one) and the
  // bottom margin; the message gets what is left inside it.
  const bubbleMaxPct = hasResult ? BUBBLE_MAX_WITH_RESULT_PCT : BUBBLE_MAX_PCT;
  const message = fitMessage(
    input.text,
    themedFontSize(messageBasePx(input.text), context, true),
    themedFontSize(SPEECH_FLOOR_PX, context, true),
    ((bubbleWidthPct - 4) / 100) * W,
    messageFont,
    ((bubbleTopPct + bubbleMaxPct - BUBBLE_BOTTOM_PAD_PCT - messageTopPct) / 100) * H,
  );
  const textFontSize = message.fontSize;
  // Sized to the text so short lines don't float in an empty slab.
  const bubbleHeightPct = Math.min(
    bubbleMaxPct,
    Math.max(
      16,
      messageTopPct - bubbleTopPct + (message.heightPx / H) * 100 + BUBBLE_BOTTOM_PAD_PCT,
    ),
  );

  layers.push(
    ...avatarLayers('speaker', input.speaker, input.speakerImage, avatarX, '38%', context),
  );
  layers.push({
    type: 'text',
    id: 'speaker-name',
    content: {
      text: input.speaker + (variant === 'thought' ? '  ·  thinking' : ''),
      style: {
        fontSize: nameFontSize,
        fontFamily: bodyFont,
        fontWeight: 'bold',
        color: theme.colors.textMuted,
        textAlign: side === 'left' ? 'left' : 'right',
        shadow: shouldUseShadow(context),
      },
    },
    position: { x: columnX, y: pct(nameTopPct), width: `${bubbleWidthPct}%`, anchor: 'top-left' },
    animation: { type: 'fadeIn', duration: 0.4 },
  });
  layers.push({
    type: 'shape',
    id: 'bubble',
    content: {
      shape: 'rect',
      fill: bubbleFill,
      borderRadius: 18,
      ...(variant === 'tool' ? { stroke: scheme.accent, strokeWidth: 2 } : {}),
    },
    position: {
      x: columnX,
      y: pct(bubbleTopPct),
      width: `${bubbleWidthPct}%`,
      height: pct(bubbleHeightPct),
      anchor: 'top-left',
    },
    animation: { type: 'fadeIn', duration: 0.4, delay: 0.1 },
  });
  if (hasToolName) {
    layers.push({
      type: 'text',
      id: 'tool-name',
      content: {
        text: input.toolName!,
        style: {
          fontSize: themedFontSize(28, context, false),
          fontFamily: monoFont,
          fontWeight: 'bold',
          color: scheme.accent,
        },
      },
      position: { x: `${columnXPct + 2}%`, y: pct(bubbleTopPct + 3), anchor: 'top-left' },
      animation: { type: 'fadeIn', duration: 0.4, delay: 0.15 },
    });
  }
  layers.push({
    type: 'text',
    id: 'message',
    content: {
      text: input.text,
      style: {
        fontSize: textFontSize,
        fontFamily: messageFont,
        fontStyle: variant === 'thought' ? 'italic' : 'normal',
        color: textColor,
        lineHeight: MESSAGE_LINE_HEIGHT,
        maxLines: message.capacity,
      },
    },
    position: {
      x: `${columnXPct + 2}%`,
      y: pct(messageTopPct),
      width: pct((message.wrapWidthPx / W) * 100),
      anchor: 'top-left',
    },
    animation: { type: 'typewriter', duration: Math.min(2.5, 0.4 + input.text.length / 120) },
  });
  if (hasResult) {
    layers.push({
      type: 'text',
      id: 'tool-result',
      content: {
        text: input.resultText!,
        style: {
          fontSize: themedFontSize(26, context, false),
          fontFamily: monoFont,
          color: theme.colors.textMuted,
          lineHeight: 1.3,
          maxLines: 3,
        },
      },
      position: {
        x: columnX,
        y: pct(bubbleTopPct + bubbleHeightPct + 3),
        width: `${bubbleWidthPct}%`,
        anchor: 'top-left',
      },
      animation: { type: 'fadeIn', duration: 0.4, delay: 0.3 },
    });
  }
  if (input.meta) {
    layers.push({
      type: 'text',
      id: 'meta',
      content: {
        text: input.meta,
        style: { fontSize: metaFontSize, fontFamily: bodyFont, color: theme.colors.textMuted },
      },
      position: { x: '96%', y: '94%', anchor: 'bottom-right' },
    });
  }
  return layers;
}

/** Two speakers joined by an arrow, message centered beneath. */
function handoffLayers(
  input: TranscriptBlockInput,
  context: TemplateContext,
  accent: string,
  textColor: string,
  bubbleFill: string,
): Layer[] {
  const { theme } = context;
  const bodyFont = getThemeFont(context, 'body');
  const nameFontSize = themedFontSize(28, context, false);
  const textFontSize = themedFontSize(32, context, true);
  const layers: Layer[] = [
    ...avatarLayers('speaker', input.speaker, input.speakerImage, '26%', '28%', context),
    ...avatarLayers(
      'counterpart',
      input.counterpartName ?? '',
      input.counterpartImage,
      '74%',
      '28%',
      context,
    ),
    nameLayer('speaker-name', input.speaker, '26%', nameFontSize, bodyFont, theme.colors.textMuted),
    nameLayer(
      'counterpart-name',
      input.counterpartName ?? '',
      '74%',
      nameFontSize,
      bodyFont,
      theme.colors.textMuted,
    ),
    {
      type: 'path',
      id: 'handoff-arrow',
      content: { d: 'M 0 0 L 100 0', stroke: accent, strokeWidth: 4, endMarker: 'arrow' },
      position: { x: '50%', y: '28%', width: '28%', height: '1%', anchor: 'center' },
      animation: { type: 'fadeIn', duration: 0.4, delay: 0.2 },
    },
  ];
  if (input.text.length > 0) {
    const { width: W } = context.viewport;
    const message = fitMessage(
      input.text,
      textFontSize,
      themedFontSize(HANDOFF_FLOOR_PX, context, true),
      W * 0.6,
      bodyFont,
      // The message box below the arrow (26% of the frame).
      0.26 * context.viewport.height,
    );
    layers.push(
      {
        type: 'shape',
        id: 'bubble',
        content: { shape: 'rect', fill: bubbleFill, borderRadius: 18 },
        position: { x: '50%', y: '66%', width: '66%', height: '32%', anchor: 'center' },
        animation: { type: 'fadeIn', duration: 0.4, delay: 0.3 },
      },
      {
        type: 'text',
        id: 'message',
        content: {
          text: input.text,
          style: {
            fontSize: message.fontSize,
            fontFamily: bodyFont,
            color: textColor,
            textAlign: 'center',
            lineHeight: MESSAGE_LINE_HEIGHT,
            maxLines: message.capacity,
          },
        },
        // Centred, so a narrower wrap box keeps wide glyphs inside the 60% column.
        position: {
          x: '50%',
          y: '66%',
          width: pct((message.wrapWidthPx / W) * 100),
          height: '26%',
          anchor: 'center',
        },
        animation: { type: 'typewriter', duration: 2, delay: 0.4 },
      },
    );
  }
  if (input.meta) {
    layers.push({
      type: 'text',
      id: 'meta',
      content: {
        text: input.meta,
        style: {
          fontSize: themedFontSize(22, context, false),
          fontFamily: bodyFont,
          color: theme.colors.textMuted,
        },
      },
      position: { x: '96%', y: '94%', anchor: 'bottom-right' },
    });
  }
  return layers;
}

function nameLayer(
  id: string,
  text: string,
  x: string,
  fontSize: number,
  fontFamily: string,
  color: string,
): Layer {
  return {
    type: 'text',
    id,
    content: {
      text,
      style: { fontSize, fontFamily, fontWeight: 'bold', color, textAlign: 'center' },
    },
    position: { x, y: '42%', anchor: 'center' },
  };
}

/**
 * Avatar medallion: the speaker image when provided, otherwise an
 * initials circle derived from the name — transcripts must render
 * without media.
 */
function avatarLayers(
  idPrefix: string,
  name: string,
  imageSrc: string | undefined,
  x: string,
  y: string,
  context: TemplateContext,
): Layer[] {
  const { theme } = context;
  if (imageSrc) {
    return [
      {
        type: 'image',
        id: `${idPrefix}-avatar`,
        content: { src: imageSrc, alt: name, fit: 'contain' },
        position: { x, y, width: '9%', height: '16%', anchor: 'center' },
      },
    ];
  }
  const initials = name
    .split(/\s+/)
    .map((part) => part[0] ?? '')
    .join('')
    .slice(0, 2)
    .toUpperCase();
  return [
    {
      type: 'shape',
      id: `${idPrefix}-avatar-bg`,
      content: {
        shape: 'circle',
        fill: withAlpha(theme.colors.text, 0.1),
        stroke: theme.colors.textMuted,
        strokeWidth: 2,
      },
      position: { x, y, width: '9%', height: '16%', anchor: 'center' },
    },
    {
      type: 'text',
      id: `${idPrefix}-avatar-initials`,
      content: {
        text: initials || '?',
        style: {
          fontSize: themedFontSize(44, context, true),
          fontFamily: getThemeFont(context, 'body'),
          fontWeight: 'bold',
          color: theme.colors.text,
          textAlign: 'center',
          verticalAlign: 'middle',
        },
      },
      position: { x, y, width: '9%', height: '16%', anchor: 'center' },
    },
  ];
}
