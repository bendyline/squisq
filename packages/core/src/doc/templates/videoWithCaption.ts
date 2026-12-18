/**
 * Video With Caption Template
 *
 * Full-screen background video clip with text overlay. Mirrors the structure of
 * imageWithCaption but uses a VideoLayer instead of an ImageLayer. Interactive
 * players may play the video's own audio; muted and render-mode players keep it
 * silent.
 *
 * Adapts caption positioning and font sizes for different viewports.
 *
 * A hosted video (`videoSrc` is a YouTube/Vimeo/… page) plays in the
 * provider's own player instead, and its caption sits BELOW the frame rather
 * than over it: a band across an interactive player would cover its picture
 * and swallow clicks.
 *
 * A block may carry a clip per slide shape (`sources`: a tall film for a
 * portrait slide), chosen by the context's orientation, and the clip's own
 * length (`videoDuration`): a block longer than the clip holds its last frame
 * (players stop on it; frame capture clamps its seek to the clip's end).
 *
 * This is shared code used by both site and efb-app doc renderers.
 *
 * Related Files:
 * - shared/story/templates/imageWithCaption.ts — image equivalent
 * - schemas/StoryScript.ts — VideoLayer type
 * - site/src/components/story/layers/VideoLayer.tsx — rendering component
 */

import type { Layer } from '../../schemas/Doc.js';
import type { VideoWithCaptionInput, TemplateContext } from '../../schemas/BlockTemplates.js';
import { getThemeFont, themedFontSize } from '../utils/themeUtils.js';
import { withAlpha } from '../../schemas/colorUtils.js';
import { cleanCaption, createBackgroundLayer } from './captionUtils.js';
import { CAPTION_CENTER_Y_PCT, captionLayers } from './captionBackdrop.js';
import { isVideoEmbedUrl } from '../../markdown/videoEmbed.js';

export function videoWithCaption(input: VideoWithCaptionInput, context: TemplateContext): Layer[] {
  // A clip made for this slide's shape (`sources`) plays in place of `videoSrc`.
  const variant = input.sources?.[context.orientation];
  const videoSrc = variant?.videoSrc ?? input.videoSrc;
  const posterSrc = variant ? variant.posterSrc : input.posterSrc;
  const sourceDuration = variant?.videoDuration ?? input.videoDuration ?? input.sourceDuration;
  const {
    videoAlt,
    clipStart = 0,
    clipEnd,
    caption: rawCaption,
    captionPosition = 'bottom',
    videoCredit,
    videoLicense,
  } = input;
  const caption = rawCaption ? cleanCaption(rawCaption) : rawCaption;
  const { theme } = context;
  const resolvedClipEnd = Math.max(clipStart, clipEnd ?? clipStart + Math.max(0, input.duration));

  // Captions over the clip keep this size on a plate (see imageWithCaption);
  // a hosted player's caption sits below the frame and grows like body text.
  const captionFontSize = themedFontSize(40, context, false);
  const embedCaptionFontSize = themedFontSize(30, context, false);
  const creditFontSize = themedFontSize(16, context, false);

  if (isVideoEmbedUrl(videoSrc)) {
    const layers: Layer[] = [
      createBackgroundLayer('bg', theme.colors.background),
      {
        type: 'videoEmbed',
        id: 'bg-video',
        content: { url: videoSrc, ...(videoAlt ? { title: videoAlt } : {}) },
        position: caption
          ? { x: '4%', y: '4%', width: '92%', height: '78%' }
          : { x: '4%', y: '4%', width: '92%', height: '92%' },
      },
    ];
    if (caption) {
      layers.push({
        type: 'text',
        id: 'caption',
        content: {
          text: caption,
          style: {
            fontSize: embedCaptionFontSize,
            fontFamily: getThemeFont(context, 'body'),
            color: theme.colors.text,
            textAlign: 'center',
            lineHeight: 1.18,
            maxLines: 2,
          },
        },
        position: { x: '50%', y: '90%', anchor: 'center', width: '84%' },
        animation: { type: 'fadeIn', duration: 1.5, delay: 0.5 },
      });
    }
    return layers;
  }

  const layers: Layer[] = [
    // Background video clip
    {
      type: 'video',
      id: 'bg-video',
      content: {
        src: videoSrc,
        posterSrc,
        alt: videoAlt,
        fit: 'cover',
        clipStart,
        clipEnd: resolvedClipEnd,
        sourceDuration,
        credit: videoCredit,
        license: videoLicense,
      },
      position: { x: 0, y: 0, width: '100%', height: '100%' },
    },
  ];

  // The caption on the theme's caption backdrop (frosted glass, a label or a
  // fade; see captionBackdrop.ts), placed as imageWithCaption places it. Long
  // archival captions are clamped so they don't collide with player controls
  // or cover the frame.
  if (caption) {
    layers.push(
      ...captionLayers(context, {
        text: caption,
        position: captionPosition,
        centerYPct: CAPTION_CENTER_Y_PCT[captionPosition],
        fontSize: captionFontSize,
        maxLines: 2,
        animation: { type: 'fadeIn', duration: 1.5, delay: 0.5 },
      }),
    );
  }

  // Small credit text in bottom-right corner
  if (videoCredit) {
    layers.push({
      type: 'text',
      id: 'credit',
      content: {
        text: videoCredit,
        style: {
          fontSize: creditFontSize,
          fontFamily: getThemeFont(context, 'body'),
          color: withAlpha(theme.colors.text, 0.65),
          textAlign: 'right',
        },
      },
      position: {
        x: '96%',
        y: '96%',
        anchor: 'bottom-right',
      },
    });
  }

  return layers;
}
