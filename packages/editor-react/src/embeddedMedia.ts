/**
 * embeddedMedia
 *
 * Finds audio/video embedded directly in a block's body — recorder output
 * (`<video src="…">` / `<audio src="…">` HTML tags), dropped files, or markdown
 * links/images to a media file — as opposed to authored `{[audio …]}` clip
 * annotations. The timeline surfaces these so authors see (and can re-time) the
 * media they inserted. Inline media keeps its HTML tag when re-timed.
 */

import {
  extractPlainText,
  mediaKindForUrl,
  parseTimeSeconds,
  type HtmlElement,
  type MarkdownBlockNode,
} from '@bendyline/squisq/markdown';
import {
  createMediaTimeMap,
  mediaEditValuesFromAttributes,
  parseMediaEdits,
} from '@bendyline/squisq/mediaEdit';
import {
  scheduleMediaClip,
  type Block,
  type Doc,
  type MediaClip,
  type MediaEdits,
  type MediaScheduleOptions,
  type ScheduledClip,
} from '@bendyline/squisq/schemas';

/** Audio/video kind inferred from a URL, as every renderer infers it. */
export const mediaKindFromUrl = mediaKindForUrl;

export interface EmbeddedMedia {
  src: string;
  kind: 'audio' | 'video';
  /**
   * How the media is written: a standalone `<audio>`/`<video>` tag (which can
   * carry timing and edit-recipe attributes) or a markdown link/image.
   */
  form: 'html' | 'link';
  /** A link among other text, which has no way to carry timing of its own. */
  inText?: true;
  /** 1-based source line of the embed, for re-timing / relocation. */
  sourceLine?: number;
  /** Block-relative delay authored on an inline media element. */
  startAt?: number;
  /** Source-media in/out points authored on an inline media element. */
  clipStart?: number;
  clipEnd?: number;
  /** Edit recipe authored on an inline media element. */
  edits?: MediaEdits;
}

function mediaTimeAttribute(
  attributes: Record<string, string> | undefined,
  kind: EmbeddedMedia['kind'],
  name: string,
): number | undefined {
  const raw = attributes?.[`data-squisq-${kind}-${name}`];
  if (raw == null) return undefined;
  return parseTimeSeconds(raw) ?? undefined;
}

/** A media element's file: its own `src`, or that of a nested `<source>`. */
export function mediaElementSrc(element: HtmlElement): string | undefined {
  if (typeof element.attributes?.src === 'string') return element.attributes.src;
  for (const child of element.children ?? []) {
    if (child.type === 'htmlElement' && child.tagName === 'source' && child.attributes?.src) {
      return child.attributes.src;
    }
  }
  return undefined;
}

/**
 * The link or image a paragraph consists of, with its text, or null when the
 * paragraph holds anything else (a linked picture included).
 */
export function standaloneMediaLink(node: MarkdownBlockNode): { url: string; text: string } | null {
  if (node.type !== 'paragraph' || node.children.length !== 1) return null;
  const child = node.children[0];
  if (child.type === 'image') return { url: child.url, text: child.alt?.trim() ?? '' };
  if (child.type !== 'link' || child.children.some((part) => part.type === 'image')) return null;
  return { url: child.url, text: extractPlainText(child).trim() };
}

/** Recursively collect embedded audio/video from a block's body content. */
export function collectEmbeddedMedia(block: Block): EmbeddedMedia[] {
  const out: EmbeddedMedia[] = [];
  let inText = false;

  const visit = (node: unknown, line: number | undefined): void => {
    if (!node || typeof node !== 'object') return;
    const n = node as {
      type?: string;
      url?: unknown;
      tagName?: string;
      attributes?: Record<string, string>;
      children?: unknown;
      htmlChildren?: unknown;
      position?: { start?: { line?: number } };
    };
    const here = n.position?.start?.line ?? line;

    // Markdown image/link to a media file.
    if ((n.type === 'image' || n.type === 'link') && typeof n.url === 'string') {
      const kind = mediaKindFromUrl(n.url);
      if (kind) {
        out.push({
          src: n.url,
          kind,
          form: 'link',
          ...(inText ? { inText: true as const } : {}),
          sourceLine: here,
        });
      }
    }

    // Raw HTML `<video>` / `<audio>` element (recorder output). The src can be
    // on the element itself or on a nested `<source>`.
    if (n.type === 'htmlElement' && (n.tagName === 'video' || n.tagName === 'audio')) {
      const kind = n.tagName === 'video' ? 'video' : 'audio';
      const src = mediaElementSrc(node as HtmlElement);
      if (src) {
        const startAt = mediaTimeAttribute(n.attributes, kind, 'start-at');
        const clipStart = mediaTimeAttribute(n.attributes, kind, 'clip-start');
        const clipEnd = mediaTimeAttribute(n.attributes, kind, 'clip-end');
        const edits = parseMediaEdits(mediaEditValuesFromAttributes(kind, n.attributes ?? {}));
        out.push({
          src,
          kind,
          form: 'html',
          sourceLine: here,
          ...(startAt != null ? { startAt } : {}),
          ...(clipStart != null ? { clipStart } : {}),
          ...(clipEnd != null ? { clipEnd } : {}),
          ...(edits ? { edits } : {}),
        });
      }
    }

    if (Array.isArray(n.children)) n.children.forEach((c) => visit(c, here));
    if (Array.isArray(n.htmlChildren)) n.htmlChildren.forEach((c) => visit(c, here));
  };

  for (const node of block.contents ?? []) {
    inText = standaloneMediaLink(node) === null;
    visit(node, undefined);
  }
  return out;
}

/** Resolve the timeline window represented by an inline media element. */
export function resolveEmbeddedMediaTiming(
  block: Block,
  media: EmbeddedMedia,
): Pick<ScheduledClip, 'absoluteStart' | 'absoluteEnd' | 'sourceIn'> {
  const startAt = Math.max(0, media.startAt ?? 0);
  const sourceIn = Math.max(0, media.clipStart ?? 0);
  const absoluteStart = block.startTime + startAt;
  const blockEnd = block.startTime + block.duration;
  const authoredLength =
    media.clipEnd == null
      ? null
      : createMediaTimeMap({ clipStart: sourceIn, clipEnd: media.clipEnd, cuts: media.edits?.cuts })
          .playedDuration;
  const absoluteEnd =
    authoredLength == null ? blockEnd : Math.min(blockEnd, absoluteStart + authoredLength);
  return {
    absoluteStart,
    absoluteEnd: Math.max(absoluteStart, absoluteEnd),
    sourceIn,
  };
}

/**
 * Adapt body-embedded audio/video to the scheduled-clip shape consumed by
 * timeline playback. Embedded media is block-scoped; timing data attributes
 * can delay/trim a clip while keeping its HTML element in the document.
 */
export function collectEmbeddedMediaSchedule(
  doc: Doc,
  opts?: MediaScheduleOptions,
): ScheduledClip[] {
  const schedule: ScheduledClip[] = [];

  const visit = (blocks: Block[]): void => {
    for (const block of blocks) {
      collectEmbeddedMedia(block).forEach((media, index) => {
        const timing = resolveEmbeddedMediaTiming(block, media);
        const clip: MediaClip = {
          id: `embedded:${block.id}:${index}`,
          src: media.src,
          kind: media.kind,
          startAt: media.startAt ?? 0,
          anchor: 'block',
          ...(media.clipStart != null ? { clipStart: timing.sourceIn } : {}),
          ...(media.clipEnd != null ? { clipEnd: media.clipEnd } : {}),
          ...(media.edits ? { edits: media.edits } : {}),
          ...(media.sourceLine != null ? { sourceLine: media.sourceLine } : {}),
        };
        schedule.push(
          ...scheduleMediaClip(
            clip,
            timing.absoluteStart,
            timing.absoluteEnd,
            'block',
            block.id,
            opts,
          ),
        );
      });
      if (block.children?.length) visit(block.children);
    }
  };

  visit(doc.blocks);
  return schedule;
}

/**
 * Video-only projection used by the docked timeline monitors.
 *
 * Audio ownership remains with the timeline's off-screen media host so opening
 * or closing a monitor cannot duplicate or suppress a clip's sound.
 */
export function collectEmbeddedVideoSchedule(doc: Doc): ScheduledClip[] {
  return collectEmbeddedMediaSchedule(doc).filter((clip) => clip.kind === 'video');
}

/**
 * Build the complete set of media elements owned by Timeline playback.
 *
 * Scheduled clips can overlap and intentionally remain independent: the
 * browser mixes every active audible element. Body embeds are added because
 * they do not appear in `resolveMediaSchedule()`. Legacy narration segments
 * are added only when their source is not already represented by a scheduled
 * clip, preventing the same narration take from playing twice.
 */
export function collectTimelinePlaybackSchedule(
  doc: Doc,
  scheduled: ScheduledClip[],
  opts?: MediaScheduleOptions,
): ScheduledClip[] {
  const scheduledSources = new Set(scheduled.map((clip) => clip.src));
  const narration = doc.audio.segments
    .map<ScheduledClip | null>((segment, index) => {
      if (scheduledSources.has(segment.src)) return null;
      return {
        id: `narration:${index}`,
        kind: 'audio',
        src: segment.src,
        absoluteStart: Math.max(0, segment.startTime),
        absoluteEnd: Math.max(0, segment.startTime) + Math.max(0, segment.duration),
        sourceIn: 0,
        anchor: 'document',
      };
    })
    .filter(
      (clip): clip is ScheduledClip => clip !== null && clip.absoluteEnd > clip.absoluteStart,
    );

  return [...scheduled, ...collectEmbeddedMediaSchedule(doc, opts), ...narration];
}
