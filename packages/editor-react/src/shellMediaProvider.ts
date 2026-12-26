/**
 * The media provider an EditorShell works with.
 */

import { useMemo } from 'react';
import type { MediaProvider } from '@bendyline/squisq/schemas';
import { createMediaProviderFromContainer, type ContentContainer } from '@bendyline/squisq/storage';

/** `provider` for a document that cannot be edited: its files are listed and opened only. */
function readOnlyMediaProvider(provider: MediaProvider): MediaProvider {
  return {
    resolveUrl: (path) => provider.resolveUrl(path),
    listMedia: () => provider.listMedia(),
    addMedia: () => Promise.reject(new Error('This document is read-only.')),
    async removeMedia(path) {
      console.warn(`[squisq-editor] "${path}" was not removed: this document is read-only.`);
    },
    dispose: () => provider.dispose(),
  };
}

/**
 * The host's provider, or one over its `workspaceContainer`, so that a dropped
 * file always has somewhere to go.
 */
export function useShellMediaProvider(
  hostProvider: MediaProvider | null | undefined,
  container: ContentContainer | null,
  readOnly: boolean,
): MediaProvider | null | undefined {
  return useMemo(() => {
    const provider =
      hostProvider === undefined && container
        ? createMediaProviderFromContainer(container)
        : hostProvider;
    return provider && readOnly ? readOnlyMediaProvider(provider) : provider;
  }, [hostProvider, container, readOnly]);
}
