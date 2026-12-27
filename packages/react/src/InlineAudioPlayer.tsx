/**
 * InlineAudioPlayer
 *
 * Small inline HTML5 audio player for `<audio>` tags embedded directly in
 * a markdown document — e.g. a narration recording the user wants to
 * audition in the editor. Resolves the `src` through `MediaContext` so a
 * container-backed `audio/foo.webm` path returns a playable blob URL.
 *
 * Deliberately thin: native browser controls, no autoplay. The
 * MarkdownRenderer swaps this in for raw `<audio>` htmlElements; the
 */
import { useRef } from 'react';
import type { MediaEdits } from '@bendyline/squisq/schemas';
import { useMediaUrl } from './hooks/MediaContext.js';
import { useCutTimeMap, useSkipCuts } from './mediaRecipePlayback.js';

export interface InlineAudioPlayerProps {
  /** Source path — resolved through MediaContext when relative. */
  src: string;
  /** Base path used when no MediaProvider is in context. */
  basePath?: string;
  /** Whether to show native controls. Defaults to true. */
  controls?: boolean;
  /** Starts without sound. */
  muted?: boolean;
  /** Starts again at its end. */
  loop?: boolean;
  /** `preload` attribute passthrough. Defaults to `'metadata'`. */
  preload?: 'none' | 'metadata' | 'auto';
  /** Extra className on the wrapper. */
  className?: string;
  /** Accessible name — a markdown reference's alt text; `<audio>` has no `alt`. */
  label?: string;
  /** The clip's edit recipe (`data-squisq-audio-*`); the player skips its cuts. */
  edits?: MediaEdits;
}

export function InlineAudioPlayer({
  src,
  basePath = '',
  controls = true,
  muted,
  loop,
  preload = 'metadata',
  className,
  label,
  edits,
}: InlineAudioPlayerProps) {
  const resolvedSrc = useMediaUrl(src, basePath);
  const audioRef = useRef<HTMLAudioElement>(null);
  useSkipCuts(audioRef, useCutTimeMap(edits?.cuts), resolvedSrc);

  if (!resolvedSrc) return null;

  return (
    <span className={`squisq-inline-audio-player ${className ?? ''}`.trim()}>
      <audio
        ref={audioRef}
        src={resolvedSrc}
        controls={controls}
        muted={muted}
        loop={loop}
        preload={preload}
        aria-label={label}
        title={label}
      />
    </span>
  );
}
