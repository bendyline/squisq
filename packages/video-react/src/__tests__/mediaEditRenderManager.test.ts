import { describe, expect, it, vi } from 'vitest';
import { markdownToDoc } from '@bendyline/squisq/doc';
import { parseMarkdown } from '@bendyline/squisq/markdown';
import {
  MEDIA_RENDER_MANIFEST_VERSION,
  mediaRenderKeyFor,
  parseMediaFx,
  serializeMediaRenderManifest,
} from '@bendyline/squisq/mediaEdit';
import { createMediaEditRenderManager } from '../mediaEdit/mediaEditRenderManager.js';
import type { MediaEditRenderer } from '../mediaEdit/mediaEditRenderer.js';
import { memoryProvider } from './memoryMediaProvider.js';

const TAKE = 'audio/take.webm';
const FX = 'denoise:0.8 loudness:-16';

function fakeRenderer(behavior: 'ok' | 'fail' = 'ok') {
  const render = vi.fn(async (_req: unknown, options?: { onProgress?: (f: number) => void }) => {
    options?.onProgress?.(0.5);
    if (behavior === 'fail') throw new Error('decode failed');
    return {
      bytes: new Uint8Array([1, 2, 3, 4]).buffer,
      mimeType: 'audio/webm' as const,
      extension: 'webm' as const,
      analysis: { integratedLufs: -30, loudnessGainDb: 14, breaths: [] },
      ignoredOps: [],
      sourceDuration: 12.5,
      engine: 'squisq-media-edit/1',
    };
  });
  const renderer: MediaEditRenderer = {
    render: render as unknown as MediaEditRenderer['render'],
    analyze: vi.fn(),
    preview: vi.fn(),
    dispose: vi.fn(),
  } as unknown as MediaEditRenderer;
  return { renderer, render };
}

function docWith(fx: string | null) {
  const annotation = fx
    ? `{[audio src=${TAKE} anchor=document fx="${fx}"]}`
    : `{[audio src=${TAKE} anchor=document]}`;
  return markdownToDoc(parseMarkdown(`${annotation}\n\n# One\n\nBody.\n`));
}

const key = mediaRenderKeyFor(TAKE, FX)!;
const clipOf = (doc: ReturnType<typeof docWith>) => doc.documentMedia![0];

/** A finished render as the store holds it: the file and its manifest. */
function seededRender({
  src = TAKE,
  fx = FX,
  sourceSize = 100,
  createdAt = '2026-09-20T00:00:00Z',
} = {}) {
  const renderKey = mediaRenderKeyFor(src, fx)!;
  const base = src.replace(/^audio\/(.*)\.webm$/, `.mediaEdits/$1.${renderKey}`);
  const file = `${base}.webm`;
  const manifest = serializeMediaRenderManifest({
    version: MEDIA_RENDER_MANIFEST_VERSION,
    src,
    key: renderKey,
    fx,
    ignoredOps: [],
    file,
    mimeType: 'audio/webm',
    sourceSize,
    sourceDuration: 12.5,
    engine: 'squisq-media-edit/1',
    createdAt,
  });
  return {
    file,
    files: {
      [file]: new Uint8Array(4),
      [`${base}.json`]: new TextEncoder().encode(manifest),
    },
  };
}

/** A manager over a store with the 100-byte take plus `seeded`. */
function setup(seeded: Record<string, Uint8Array> = {}, behavior?: 'ok' | 'fail') {
  const { provider, files, fetchImpl } = memoryProvider({ [TAKE]: new Uint8Array(100), ...seeded });
  // One failed read, as a storage or network fault gives.
  const failOnce = new Set<string>();
  const { renderer, render } = fakeRenderer(behavior);
  const manager = createMediaEditRenderManager({
    mediaProvider: provider,
    renderer,
    fetch: (async (url: string) =>
      failOnce.delete(url.replace(/^mem:/, ''))
        ? new Response(null, { status: 503 })
        : fetchImpl(url)) as typeof fetch,
    now: () => new Date('2026-09-24T00:00:00Z'),
  });
  return { manager, provider, files, render, failOnce };
}

describe('createMediaEditRenderManager', () => {
  it('renders a missing recipe, writes render + manifest, and serves it', async () => {
    const { manager, files, render } = setup();
    const doc = docWith(FX);
    expect(manager.processedAudio(clipOf(doc))).toBeUndefined();
    await manager.whenReady(doc);
    expect(render).toHaveBeenCalledTimes(1);
    expect(render.mock.calls[0][0]).toMatchObject({ fx: 'denoise:0.8 loudness:-16' });
    const renderPath = `.mediaEdits/take.${key}.webm`;
    expect(manager.processedAudio(clipOf(doc))).toBe(renderPath);
    expect(manager.status(clipOf(doc))).toEqual({ key, state: 'ready' });
    const manifest = JSON.parse(
      new TextDecoder().decode(files.get(`.mediaEdits/take.${key}.json`)!.data),
    );
    expect(manifest).toMatchObject({ src: TAKE, key, sourceSize: 100, file: renderPath });
  });

  it('reuses a current render without re-rendering', async () => {
    const { manager, render } = setup(seededRender({ sourceSize: 100 }).files);
    await manager.whenReady(docWith(FX));
    expect(render).not.toHaveBeenCalled();
    expect(manager.processedAudio(clipOf(docWith(FX)))).toBe(`.mediaEdits/take.${key}.webm`);
  });

  it('replaces a render whose source changed size', async () => {
    const { manager, render } = setup(seededRender({ sourceSize: 50 }).files);
    const doc = docWith(FX);
    // The first notification says the index is loaded; the new render comes later.
    const served: Array<string | undefined> = [];
    manager.subscribe(() => served.push(manager.processedAudio(clipOf(doc))));
    await manager.whenReady(doc);
    expect(served.length).toBeGreaterThan(1);
    expect(served[0]).toBeUndefined();
    expect(render).toHaveBeenCalledTimes(1);
    expect(manager.processedAudio(clipOf(doc))).toBe(`.mediaEdits/take.${key}.webm`);
  });

  it('reports failures, settles whenReady, and retries on request', async () => {
    const { manager, render } = setup({}, 'fail');
    const doc = docWith(FX);
    await manager.whenReady(doc);
    expect(manager.status(clipOf(doc))).toMatchObject({ state: 'failed', error: 'decode failed' });
    expect(manager.processedAudio(clipOf(doc))).toBeUndefined();
    // A failed recipe is not retried by sync alone…
    manager.sync(doc);
    await manager.whenReady(doc);
    expect(render).toHaveBeenCalledTimes(1);
    // …only by an explicit retry.
    manager.retry(clipOf(doc));
    await manager.whenReady(doc);
    expect(render).toHaveBeenCalledTimes(2);
  });

  it('settles whenReady for a provider that cannot list its media', async () => {
    const { manager, provider, render } = setup();
    provider.listMedia = () => Promise.reject(new Error('no media folder'));
    await manager.whenReady(docWith(null));
    await manager.whenReady(docWith(FX));
    expect(render).toHaveBeenCalledTimes(1);
  });

  it('keeps the renders whenReady waits for when another document is synced', async () => {
    const { manager, render } = setup({ 'audio/b.webm': new Uint8Array(50) });
    const two = markdownToDoc(
      parseMarkdown(
        `{[audio src=${TAKE} anchor=document fx="${FX}"]}\n\n` +
          '{[audio src=audio/b.webm anchor=document fx="loudness:-20"]}\n\n# One\n\nBody.\n',
      ),
    );
    // Before the index is read, and again while the first render runs.
    const before = manager.whenReady(two);
    manager.sync(docWith(null));
    await before;
    expect(render).toHaveBeenCalledTimes(2);
  });

  it('rejects a wait when the manager is disposed', async () => {
    const { manager, render } = setup();
    render.mockImplementation(() => new Promise<never>(() => {}));
    const waiting = manager.whenReady(docWith(FX));
    await vi.waitFor(() => expect(render).toHaveBeenCalled());
    manager.dispose();
    await expect(waiting).rejects.toMatchObject({ name: 'AbortError' });
    await expect(manager.whenReady(docWith(FX))).rejects.toMatchObject({ name: 'AbortError' });
    // Nothing to wait for: a host that keeps a disposed manager can still export.
    await manager.whenReady(docWith(null));
  });

  it('reads a manifest again when loading it failed', async () => {
    const stale = seededRender({ sourceSize: 50 });
    const { manager, render, failOnce } = setup(stale.files);
    failOnce.add(stale.file.replace(/webm$/, 'json'));
    await manager.whenReady(docWith(FX));
    await manager.whenReady(docWith(FX));
    expect(render).toHaveBeenCalledTimes(1);
  });

  it('records the recipe steps it does not know, and no misspelt value of one it does', async () => {
    const { manager, files } = setup();
    await manager.whenReady(docWith(`${FX} deess:4 debreath:oops`));
    const manifest = files.get(`.mediaEdits/take.${key}.json`)!;
    expect(JSON.parse(new TextDecoder().decode(manifest.data)).ignoredOps).toEqual(['deess:4']);
  });

  it('forgets the renders it deleted when a later delete fails', async () => {
    const old = seededRender({ createdAt: '2026-08-01T00:00:00Z' });
    const locked = seededRender({ fx: 'loudness:-20', createdAt: '2026-08-01T00:00:00Z' });
    const { manager, provider, files, render } = setup({ ...old.files, ...locked.files });
    const remove = provider.removeMedia.bind(provider);
    provider.removeMedia = async (path) => {
      if (path === locked.file) throw new Error('file in use');
      await remove(path);
    };
    const doc = docWith(null);
    await manager.whenReady(doc);
    const removed = await manager.collectGarbage(doc, new Date('2026-09-24T00:00:00Z'));
    expect(removed).toContain(old.file);
    expect(removed).not.toContain(locked.file);
    expect(files.has(locked.file)).toBe(true);
    await manager.whenReady(docWith(FX));
    expect(render).toHaveBeenCalledTimes(1);
  });

  it('notifies subscribers as work progresses', async () => {
    const { manager } = setup();
    const seen: string[] = [];
    const doc = docWith(FX);
    manager.subscribe(() => {
      const s = manager.status(clipOf(doc));
      if (s) seen.push(`${s.state}${s.progress != null ? `:${s.progress}` : ''}`);
    });
    await manager.whenReady(doc);
    expect(seen).toContain('rendering:0.5');
    expect(seen[seen.length - 1]).toBe('ready');
  });

  it('collects unreferenced renders older than the GC age', async () => {
    const old = seededRender({ fx: 'loudness:-20', createdAt: '2026-08-01T00:00:00Z' });
    const { manager, files } = setup(old.files);
    const doc = docWith(FX);
    await manager.whenReady(doc);
    const removed = await manager.collectGarbage(doc, new Date('2026-09-24T00:00:00Z'));
    expect(removed.sort()).toEqual(Object.keys(old.files).sort());
    expect(files.has(`.mediaEdits/take.${key}.webm`)).toBe(true);
    expect(files.has(old.file)).toBe(false);
  });

  it('never collects renders of sources the document does not use', async () => {
    const other = seededRender({
      src: 'audio/other.webm',
      fx: 'loudness:-20',
      createdAt: '2026-01-01T00:00:00Z',
    });
    const { manager, files } = setup(other.files);
    const doc = docWith(null);
    expect(await manager.collectGarbage(doc, new Date('2026-09-24T00:00:00Z'))).toEqual([]);
    expect(files.has(other.file)).toBe(true);
  });

  it('renders extra clips an editor supplies, and keeps them across whenReady', async () => {
    const { manager, render } = setup();
    const doc = docWith(null);
    const embedded = {
      id: 'embedded:b:0',
      src: TAKE,
      kind: 'audio' as const,
      startAt: 0,
      anchor: 'block' as const,
      edits: { fx: parseMediaFx(FX)! },
    };
    manager.sync(doc, [embedded]);
    await manager.whenReady(doc);
    expect(render).toHaveBeenCalledTimes(1);
    expect(manager.processedAudio(embedded)).toBe(`.mediaEdits/take.${key}.webm`);
  });

  it('does nothing for a document without recipes', async () => {
    const { manager, render } = setup();
    const doc = docWith(null);
    await manager.whenReady(doc);
    expect(render).not.toHaveBeenCalled();
    expect(manager.status(clipOf(doc))).toBeNull();
  });
});
