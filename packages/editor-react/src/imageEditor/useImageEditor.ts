/**
 * React hook that bundles the image-editor reducer with sidecar
 * persistence, versioning, and an object-URL cache for asset bytes.
 *
 * Hosts pass an already-scoped {@link ContentContainer} (typically built
 * with `scopeContainer(parent, basename + '_files')`); the hook never
 * looks above that root.
 */

import { useCallback, useEffect, useMemo, useReducer, useRef, useState } from 'react';
import type { ContentContainer } from '@bendyline/squisq/storage';
import type { ImageEditDoc, ImageEditLayer } from '@bendyline/squisq/schemas';
import {
  DEFAULT_INTERACTIVE_RESOURCE_POLICY,
  fetchResourceBytes,
  type ResourcePolicy,
} from '@bendyline/squisq/markdown';
import {
  IMAGE_EDIT_ASSETS_PREFIX,
  IMAGE_EDIT_STATE_FILENAME,
  ImageEditVersionManager,
  createEmptyImageEditDoc,
  readImageEditDoc,
  writeImageEditDoc,
} from '@bendyline/squisq/imageEdit';
import {
  imageEditorReducer,
  initialImageEditorState,
  type ImageEditorAction,
  type ImageEditorState,
} from './state.js';

export interface UseImageEditorOptions {
  /** Sidecar container for the image being edited. */
  container: ContentContainer;
  /**
   * Initial source image URL — used to seed layer 0 when the sidecar has
   * no `state.json` yet. Bytes are fetched and copied into
   * `assets/source.<ext>` so the doc is portable.
   */
  initialSrc?: string;
  /** Policy and byte/time limits for fetching `initialSrc`. */
  resourcePolicy?: ResourcePolicy;
  /** Override the state filename. Defaults to `state.json`. */
  stateFilename?: string;
  /** Enable version history. Default: `false`. */
  allowVersioning?: boolean;
  /** Auto-save idle delay (ms). `0` disables. Default: `5000`. */
  versioningAutoSaveIdleMs?: number;
  /** Debounced write delay for state.json (ms). Default: `500`. */
  persistDebounceMs?: number;
}

export interface UseImageEditorReturn {
  /** Current reducer state (or `null` while still loading the initial doc). */
  state: ImageEditorState | null;
  /** Dispatch a reducer action. No-op while loading. */
  dispatch: (action: ImageEditorAction) => void;
  /** Write `state.json` now instead of after the debounce. Rejects when the write fails. */
  flush: () => Promise<void>;
  /** Resolve an asset path inside the sidecar to a blob URL (cached). */
  resolveAssetUrl: (path: string) => Promise<string>;
  /**
   * Write a new asset (raster image) into `assets/` and return the
   * sidecar-relative path. The caller is then expected to push a layer
   * referencing that path.
   */
  uploadAsset: (file: Blob, suggestedName?: string) => Promise<string>;
  /** Versioning handle. `null` when `allowVersioning` is false. */
  versioning: ImageEditVersionManager | null;
  /** True after the initial load completes (either an existing doc or seeded). */
  ready: boolean;
  /** Why the image could not be loaded, if it could not. */
  error: Error | null;
  /**
   * Why the layers are not in `state.json`: the last write of it failed.
   * Cleared when a later write succeeds. The edits stay in `state`.
   */
  persistError: Error | null;
}

export function useImageEditor(options: UseImageEditorOptions): UseImageEditorReturn {
  const {
    container,
    initialSrc,
    resourcePolicy = DEFAULT_INTERACTIVE_RESOURCE_POLICY,
    stateFilename = IMAGE_EDIT_STATE_FILENAME,
    allowVersioning = false,
    versioningAutoSaveIdleMs = 5000,
    persistDebounceMs = 500,
  } = options;

  const target = useMemo(
    () => ({ container, stateFilename, initialSrc, resourcePolicy }),
    [container, stateFilename, initialSrc, resourcePolicy],
  );
  const [loadedTarget, setLoadedTarget] = useState<typeof target | null>(null);
  const [loadedState, dispatch] = useReducer(
    (s: ImageEditorState | null, a: ImageEditorAction): ImageEditorState | null => {
      if (s === null) return a.type === 'load' ? initialImageEditorState(a.doc) : null;
      return imageEditorReducer(s, a);
    },
    null,
  );
  const state = loadedTarget === target ? loadedState : null;
  const [ready, setReady] = useState(false);
  const [error, setError] = useState<Error | null>(null);
  const [persistError, setPersistError] = useState<Error | null>(null);
  // Set to true inside the initial-load effect when we just seeded the
  // sidecar (no prior `state.json`). The versioning effect below reads
  // this flag to write an "original" snapshot once the manager exists.
  const seededOnLoadRef = useRef(false);

  // ── Initial load (or seed from initialSrc) ────────────────────────────
  useEffect(() => {
    let cancelled = false;
    const controller = new AbortController();
    setReady(false);
    setError(null);
    setPersistError(null);
    seededOnLoadRef.current = false;

    (async () => {
      try {
        await writeQueueRef.current;
        const existing = await readImageEditDoc(container, stateFilename);
        if (cancelled) return;
        if (existing) {
          dispatch({ type: 'load', doc: existing });
          setLoadedTarget(target);
          setReady(true);
          return;
        }
        // No existing state — seed.
        const seeded = await seedFromSource(
          container,
          initialSrc,
          resourcePolicy,
          controller.signal,
        );
        if (cancelled) return;
        await writeImageEditDoc(container, seeded, stateFilename);
        if (cancelled) return;
        dispatch({ type: 'load', doc: seeded });
        setLoadedTarget(target);
        setReady(true);
        // Capture an initial snapshot of the freshly-seeded state so the
        // version history always has an "original" entry the user can
        // revert to after their first edit.
        seededOnLoadRef.current = true;
      } catch (err: unknown) {
        if (cancelled) return;
        setError(err instanceof Error ? err : new Error(String(err)));
        setReady(true);
      }
    })();

    return () => {
      cancelled = true;
      controller.abort();
    };
  }, [container, stateFilename, initialSrc, resourcePolicy, target]);

  // ── Debounced persistence of state.json ────────────────────────────────
  const persistTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const docRef = useRef<ImageEditDoc | null>(null);
  const dirtyRef = useRef(false);
  const revisionRef = useRef(0);
  const previousDocRef = useRef<ImageEditDoc | null>(null);
  const nextDoc = loadedState?.doc ?? null;
  if (nextDoc !== previousDocRef.current) {
    previousDocRef.current = nextDoc;
    revisionRef.current += 1;
  }
  if (loadedTarget === target) {
    docRef.current = nextDoc;
    dirtyRef.current = state?.dirty ?? false;
  }
  const writeQueueRef = useRef<Promise<void>>(Promise.resolve());
  const persistTargetRef = useRef({ container, stateFilename });
  if (loadedTarget === target) persistTargetRef.current = target;

  const enqueueWrite = useCallback(
    (doc: ImageEditDoc, revision: number): Promise<void> => {
      const write = writeQueueRef.current
        .catch(() => undefined)
        .then(() => writeImageEditDoc(container, doc, stateFilename));
      writeQueueRef.current = write.catch(() => undefined);
      return write.then(
        () => {
          if (persistTargetRef.current !== target) return;
          setPersistError(null);
          if (revision === revisionRef.current && docRef.current === doc) {
            dispatch({ type: 'mark-clean' });
          }
        },
        (err: unknown) => {
          if (persistTargetRef.current === target) {
            // A new object for each failure, so a dismissed message comes back.
            setPersistError(new Error(err instanceof Error ? err.message : String(err)));
          }
          throw err;
        },
      );
    },
    [container, stateFilename, target],
  );

  useEffect(() => {
    if (!state?.dirty) return;
    if (persistTimerRef.current) clearTimeout(persistTimerRef.current);
    persistTimerRef.current = setTimeout(() => {
      const doc = state.doc;
      if (!doc) return;
      const revision = revisionRef.current;
      enqueueWrite(doc, revision).catch((err: unknown) => {
        console.warn(
          '[squisq-editor] image-edit state persist failed:',
          err instanceof Error ? err.message : err,
        );
      });
    }, persistDebounceMs);
    return () => {
      if (persistTimerRef.current) clearTimeout(persistTimerRef.current);
    };
  }, [state?.dirty, state?.doc, persistDebounceMs, enqueueWrite]);

  const flush = useCallback(async () => {
    if (loadedTarget !== target) return;
    const doc = docRef.current;
    if (!doc) return;
    if (persistTimerRef.current) {
      clearTimeout(persistTimerRef.current);
      persistTimerRef.current = null;
    }
    await enqueueWrite(doc, revisionRef.current);
  }, [enqueueWrite, loadedTarget, target]);

  // A quick modal close must not discard the final edit that is still inside
  // the debounce window. Queue it behind any in-flight write on unmount.
  useEffect(
    () => () => {
      if (persistTimerRef.current) clearTimeout(persistTimerRef.current);
      const doc = docRef.current;
      if (!dirtyRef.current || !doc) return;
      const target = persistTargetRef.current;
      const write = writeQueueRef.current
        .catch(() => undefined)
        .then(() => writeImageEditDoc(target.container, doc, target.stateFilename));
      writeQueueRef.current = write.catch((err: unknown) => {
        console.warn(
          '[squisq-editor] image-edit final persist failed:',
          err instanceof Error ? err.message : err,
        );
      });
    },
    [target],
  );

  // ── Versioning ─────────────────────────────────────────────────────────
  const versioning = useMemo(
    () => (allowVersioning ? new ImageEditVersionManager(container, { stateFilename }) : null),
    [allowVersioning, container, stateFilename],
  );

  // Drop the "original" snapshot once versioning is wired and we just
  // seeded a fresh sidecar. Guarded by `seededOnLoadRef` so we never
  // duplicate-snapshot on subsequent renders. Uses `force: true` so the
  // initial entry always lands even though no diff has occurred yet.
  useEffect(() => {
    if (!versioning) return;
    if (!ready) return;
    if (!seededOnLoadRef.current) return;
    seededOnLoadRef.current = false;
    versioning.saveVersion({ force: true }).catch((err: unknown) => {
      console.warn(
        '[squisq-editor] image-edit initial snapshot failed:',
        err instanceof Error ? err.message : err,
      );
    });
  }, [versioning, ready]);

  useEffect(() => {
    if (!versioning) return;
    if (versioningAutoSaveIdleMs <= 0) return;
    if (!state?.doc) return;
    const timer = setTimeout(() => {
      versioning.saveVersion({ doc: docRef.current ?? undefined }).catch((err: unknown) => {
        console.warn(
          '[squisq-editor] image-edit auto-save version failed:',
          err instanceof Error ? err.message : err,
        );
      });
    }, versioningAutoSaveIdleMs);
    return () => clearTimeout(timer);
  }, [versioning, versioningAutoSaveIdleMs, state?.doc]);

  // ── Asset URL cache ────────────────────────────────────────────────────
  const urlCacheRef = useRef<Map<string, string>>(new Map());
  const urlCacheGenerationRef = useRef(0);

  const resolveAssetUrl = useCallback(
    async (path: string): Promise<string> => {
      const cache = urlCacheRef.current;
      const generation = urlCacheGenerationRef.current;
      const cached = cache.get(path);
      if (cached) return cached;
      const data = await container.readFile(path);
      if (generation !== urlCacheGenerationRef.current) {
        throw new Error('useImageEditor: asset resolution cancelled');
      }
      if (!data) throw new Error(`useImageEditor: missing asset "${path}"`);
      const list = await container.listFiles(path);
      const mime = list.find((e) => e.path === path)?.mimeType ?? 'application/octet-stream';
      const url = URL.createObjectURL(new Blob([data], { type: mime }));
      if (generation !== urlCacheGenerationRef.current) {
        URL.revokeObjectURL(url);
        throw new Error('useImageEditor: asset resolution cancelled');
      }
      cache.set(path, url);
      return url;
    },
    [container],
  );

  // Revoke all cached object URLs on unmount / container swap
  useEffect(() => {
    const cache = urlCacheRef.current;
    return () => {
      urlCacheGenerationRef.current += 1;
      for (const url of cache.values()) URL.revokeObjectURL(url);
      cache.clear();
    };
  }, [container]);

  const uploadAsset = useCallback(
    async (file: Blob, suggestedName?: string): Promise<string> => {
      const ext = guessExtensionFromMime(file.type) ?? extensionFromName(suggestedName) ?? 'bin';
      const id = randomId();
      const path = `${IMAGE_EDIT_ASSETS_PREFIX}${id}.${ext}`;
      const buf = await file.arrayBuffer();
      await container.writeFile(path, buf, file.type || undefined);
      return path;
    },
    [container],
  );

  return {
    state,
    dispatch: (action) => {
      if (loadedTarget !== target) return;
      // A loaded doc is one that storage already holds.
      if (action.type === 'load') setPersistError(null);
      dispatch(action);
    },
    flush,
    resolveAssetUrl,
    uploadAsset,
    versioning,
    ready: loadedTarget === target && ready,
    error,
    persistError,
  };
}

// ============================================
// Helpers
// ============================================

async function seedFromSource(
  container: ContentContainer,
  initialSrc: string | undefined,
  resourcePolicy: ResourcePolicy,
  signal: AbortSignal,
): Promise<ImageEditDoc> {
  if (!initialSrc) {
    return createEmptyImageEditDoc(800, 600);
  }
  // Fetch the source bytes (works for blob:, data:, http(s):, and same-origin
  // relative URLs).
  const resource = await fetchResourceBytes(initialSrc, {
    policy: resourcePolicy,
    signal,
    contentTypePrefixes: ['image/', 'application/octet-stream'],
  });
  const mime = resource.contentType || 'application/octet-stream';
  const blob = new Blob([resource.bytes.slice().buffer as ArrayBuffer], { type: mime });

  // Probe the already-bounded bytes. Do not trigger a second network request.
  const objectUrl = URL.createObjectURL(blob);
  const dims = await probeImageDimensions(objectUrl);
  URL.revokeObjectURL(objectUrl);
  // An editor seeded without the picture would save a blank canvas over it.
  if (!dims) throw new Error('the picture could not be decoded');
  const { width: w, height: h } = dims;
  if (w * h > 100_000_000) {
    throw new Error('useImageEditor: source image exceeds the 100-megapixel safety limit');
  }

  const ext = guessExtensionFromMime(mime) ?? extensionFromName(resource.finalUrl) ?? 'png';
  const assetPath = `${IMAGE_EDIT_ASSETS_PREFIX}source.${ext}`;
  await container.writeFile(assetPath, resource.bytes, mime || undefined);

  const layer: ImageEditLayer = {
    id: 'base',
    type: 'image',
    name: 'Background',
    position: { x: 0, y: 0, width: w, height: h },
    content: { src: assetPath, alt: '', fit: 'fill' },
  };
  return {
    version: 1,
    canvas: { width: w, height: h, background: 'transparent' },
    layers: [layer],
    meta: {
      sourcePath: assetPath,
      createdAt: new Date().toISOString(),
      updatedAt: new Date().toISOString(),
    },
  };
}

function probeImageDimensions(src: string): Promise<{ width: number; height: number } | null> {
  return new Promise((resolve) => {
    const img = new Image();
    img.onload = () => resolve({ width: img.naturalWidth, height: img.naturalHeight });
    img.onerror = () => resolve(null);
    img.src = src;
  });
}

function guessExtensionFromMime(mime: string | undefined): string | null {
  if (!mime) return null;
  if (mime.includes('png')) return 'png';
  if (mime.includes('jpeg') || mime.includes('jpg')) return 'jpg';
  if (mime.includes('webp')) return 'webp';
  if (mime.includes('gif')) return 'gif';
  if (mime.includes('svg')) return 'svg';
  return null;
}

function extensionFromName(name: string | undefined): string | null {
  if (!name) return null;
  const dot = name.lastIndexOf('.');
  return dot >= 0 ? name.slice(dot + 1).toLowerCase() : null;
}

function randomId(): string {
  return Math.random().toString(36).slice(2, 10);
}
