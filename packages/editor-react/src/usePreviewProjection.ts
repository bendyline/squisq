/**
 * Shared player-document projection for every surface that previews the
 * document: the Use views, block previews, Summarize and the timeline. Keeping
 * this in one hook guarantees they all apply narration timing, transforms, and
 * player materialization in the same order.
 */

import { useEffect, useState } from 'react';
import type { AudioTrack, Doc } from '@bendyline/squisq/schemas';
import {
  resolveAudioMapping,
  resolveDataReferences,
  type DataSourceTable,
} from '@bendyline/squisq/doc';
import { applyTransform } from '@bendyline/squisq/transform';
import type { ContentContainer } from '@bendyline/squisq/storage';
import { buildPreviewDoc } from './buildPreviewDoc';

/** Preview window size for `{[dataTable src=…]}` sidecar references. */
const DATA_PREVIEW_ROWS = 50;

/**
 * Per-container memo of full reader reads for the resolver's `tableCache`
 * seam. The projection re-resolves on EVERY editor debounce, and a reader
 * read parses the sidecar's full body (view state applies before
 * windowing) — for a 20 MB CSV that is seconds of main-thread work per
 * keystroke without this. Scoped by container (WeakMap — dropped with the
 * workspace) and cleared whenever mediaRevision moves (re-uploads/saves).
 * The Document preview shares it: both key reads the same way.
 */
const dataTableCaches = new WeakMap<
  ContentContainer,
  { revision: number; cache: Map<string, Promise<DataSourceTable>> }
>();

export function dataTableCacheFor(
  container: ContentContainer,
  revision: number,
): Map<string, Promise<DataSourceTable>> {
  let entry = dataTableCaches.get(container);
  if (!entry || entry.revision !== revision) {
    entry = { revision, cache: new Map() };
    dataTableCaches.set(container, entry);
  }
  return entry.cache;
}

/**
 * Fill `{[dataTable src=…]}` sidecar references with bounded previews.
 * The readers live in `@bendyline/squisq-formats` and are loaded lazily —
 * a document with no data references costs nothing. Any failure (module
 * load, file read, parse) falls back to the input doc: the body link still
 * renders, matching the resolver's own never-throw contract.
 */
export async function resolveDataPreviews(
  doc: Doc,
  container: ContentContainer,
  mediaRevision: number,
): Promise<Doc> {
  try {
    const { defaultDataReaders } = await import('@bendyline/squisq-formats/data');
    const resolved = await resolveDataReferences(doc, container, {
      readers: defaultDataReaders(),
      maxPreviewRows: DATA_PREVIEW_ROWS,
      tableCache: dataTableCacheFor(container, mediaRevision),
    });
    return resolved.doc;
  } catch {
    return doc;
  }
}

/**
 * The document with its narration timing and its data previews. They are
 * independent: a timing file that cannot be read costs only the narration.
 */
export async function resolvePreviewSource(
  doc: Doc,
  container: ContentContainer,
  mediaRevision: number,
): Promise<Doc> {
  const timed = await resolveAudioMapping(doc, container).catch((err: unknown) => {
    console.warn('The preview plays without its narration timing:', err);
    return doc;
  });
  return resolveDataPreviews(timed, container, mediaRevision);
}

export interface PreviewProjection {
  /** Transformed content model shared by Page and Document. */
  contentDoc: Doc;
  /** Flattened/timed player model shared by Slideshow and Video. */
  playerDoc: Doc;
}

function hasEquivalentAudio(left: AudioTrack, right: AudioTrack): boolean {
  if (left === right) return true;
  if (left.segments.length !== right.segments.length) return false;
  return left.segments.every((segment, index) => {
    const other = right.segments[index];
    return (
      segment.src === other.src &&
      segment.name === other.name &&
      segment.duration === other.duration &&
      segment.startTime === other.startTime
    );
  });
}

/**
 * Re-parsing frontmatter creates a fresh Doc (and therefore a fresh AudioTrack)
 * even when the playable timeline did not change. DocPlayer intentionally
 * resets for a genuinely new track, so retain the previous track identity for
 * equivalent projections and let cosmetic document updates remain in place.
 */
function preserveEquivalentAudio(
  previous: PreviewProjection | null,
  next: PreviewProjection,
): PreviewProjection {
  const previousAudio = previous?.playerDoc.audio;
  if (!previousAudio || !hasEquivalentAudio(previousAudio, next.playerDoc.audio)) return next;
  return {
    ...next,
    playerDoc: { ...next.playerDoc, audio: previousAudio },
  };
}

export function usePreviewProjection(
  doc: Doc | null,
  transformStyle: string,
  workspaceContainer?: ContentContainer | null,
  documentTitle?: string,
  /**
   * Bump to re-run container discovery (audio + data previews) without a
   * document change — e.g. after a sidecar file is re-uploaded.
   */
  mediaRevision?: number,
  /**
   * Leave out drawings and layouts still exactly as Insert left them, as an
   * exported deck does. The Use views and Summaries pass true; the Write view's rail keeps
   * them, a preview of what the author just inserted.
   */
  omitUntouchedPlaceholders = false,
): PreviewProjection | null {
  const [projection, setProjection] = useState<PreviewProjection | null>(null);

  useEffect(() => {
    if (!doc || !doc.blocks.length) {
      setProjection(null);
      return;
    }

    // Audio resolution precedes transform so narration timing is inherited by
    // any generated slides before the player-ready document is materialized.
    const build = (sourceDoc: Doc): PreviewProjection => {
      const contentDoc = transformStyle ? applyTransform(sourceDoc, transformStyle).doc : sourceDoc;
      return {
        contentDoc,
        playerDoc: buildPreviewDoc(contentDoc, { documentTitle, omitUntouchedPlaceholders }),
      };
    };
    const commit = (next: PreviewProjection) => {
      setProjection((previous) => preserveEquivalentAudio(previous, next));
    };

    if (workspaceContainer) {
      let cancelled = false;
      const immediate = build(doc);
      void resolvePreviewSource(doc, workspaceContainer, mediaRevision ?? 0).then((resolvedDoc) => {
        if (!cancelled) commit(build(resolvedDoc));
      });
      // Audio discovery is authoritative for workspace previews. On first
      // projection show the un-timed build immediately rather than an empty
      // pane; on re-parses keep the previous (narration-timed) projection on
      // screen until discovery lands. Committing the un-timed build here made
      // every timeline edit double-jump: raw sequential geometry for a beat,
      // then the narration-timed layout snapping in. Retaining the previous
      // projection whole also keeps the resolved audio track, so a transient
      // synthetic track cannot rewind the player.
      setProjection((previous) => previous ?? immediate);
      return () => {
        cancelled = true;
      };
    }

    commit(build(doc));
  }, [
    doc,
    transformStyle,
    workspaceContainer,
    documentTitle,
    mediaRevision,
    omitUntouchedPlaceholders,
  ]);

  return projection;
}
