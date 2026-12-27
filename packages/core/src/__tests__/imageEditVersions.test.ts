import { describe, it, expect, beforeEach } from 'vitest';
import { MemoryContentContainer } from '../storage/ContentContainer';
import { scopeContainer } from '../storage/ScopedContentContainer';
import { createEmptyImageEditDoc, addLayer } from '../imageEdit/state';
import { writeImageEditDoc, readImageEditDoc } from '../imageEdit/persistence';
import {
  saveImageEditVersion,
  listImageEditVersions,
  readImageEditVersion,
  revertToImageEditVersion,
  pruneImageEditVersions,
} from '../imageEdit/versions';
import { ImageEditVersionManager } from '../imageEdit/ImageEditVersionManager';
import type { ImageEditLayer } from '../schemas/ImageEditDoc';

const text = (id: string): ImageEditLayer => ({
  id,
  type: 'text',
  position: { x: 0, y: 0 },
  content: { text: id, style: { fontSize: 16, color: '#000' } },
});

describe('imageEdit/persistence', () => {
  it('round-trips state.json', async () => {
    const sidecar = scopeContainer(new MemoryContentContainer(), 'image_files');
    const doc = addLayer(createEmptyImageEditDoc(640, 480), text('a'));
    await writeImageEditDoc(sidecar, doc);
    const read = await readImageEditDoc(sidecar);
    expect(read?.canvas.width).toBe(640);
    expect(read?.layers).toHaveLength(1);
    expect(read?.layers[0]!.id).toBe('a');
  });

  it('returns null when state.json is missing', async () => {
    const sidecar = scopeContainer(new MemoryContentContainer(), 'sc');
    expect(await readImageEditDoc(sidecar)).toBeNull();
  });

  it('rejects unsupported schema version', async () => {
    const sidecar = scopeContainer(new MemoryContentContainer(), 'sc');
    await writeRaw(sidecar, { version: 2, canvas: { width: 1, height: 1 }, layers: [] });
    await expect(readImageEditDoc(sidecar)).rejects.toThrow(/unsupported schema version/);
  });

  async function writeRaw(sidecar: ReturnType<typeof scopeContainer>, payload: unknown) {
    await sidecar.writeFile('state.json', new TextEncoder().encode(JSON.stringify(payload)));
  }

  it('rejects layer that is not an object', async () => {
    const sidecar = scopeContainer(new MemoryContentContainer(), 'sc');
    await writeRaw(sidecar, { version: 1, canvas: { width: 1, height: 1 }, layers: [null] });
    await expect(readImageEditDoc(sidecar)).rejects.toThrow(/layers\[0\] must be an object/);
  });

  it('rejects layer with missing id', async () => {
    const sidecar = scopeContainer(new MemoryContentContainer(), 'sc');
    await writeRaw(sidecar, {
      version: 1,
      canvas: { width: 1, height: 1 },
      layers: [{ type: 'text', position: { x: 0, y: 0 }, content: { text: 'hi', style: {} } }],
    });
    await expect(readImageEditDoc(sidecar)).rejects.toThrow(/must have a string id/);
  });

  it('rejects layer with invalid type', async () => {
    const sidecar = scopeContainer(new MemoryContentContainer(), 'sc');
    await writeRaw(sidecar, {
      version: 1,
      canvas: { width: 1, height: 1 },
      layers: [{ id: 'x', type: 'video', position: { x: 0, y: 0 }, content: {} }],
    });
    await expect(readImageEditDoc(sidecar)).rejects.toThrow(
      'readImageEditDoc: state.json layers[0] type must be one of image|text|shape|path, got video',
    );
    await expect(readImageEditVersion(sidecar, 'state.json')).rejects.toThrow(
      'readImageEditVersion: state.json layers[0] type must be one of',
    );
  });

  it('rejects image layer with missing content.src', async () => {
    const sidecar = scopeContainer(new MemoryContentContainer(), 'sc');
    await writeRaw(sidecar, {
      version: 1,
      canvas: { width: 1, height: 1 },
      layers: [{ id: 'x', type: 'image', position: { x: 0, y: 0 }, content: { alt: 'test' } }],
    });
    await expect(readImageEditDoc(sidecar)).rejects.toThrow(/content\.src must be a string/);
  });

  it('rejects text layer with missing content.text', async () => {
    const sidecar = scopeContainer(new MemoryContentContainer(), 'sc');
    await writeRaw(sidecar, {
      version: 1,
      canvas: { width: 1, height: 1 },
      layers: [{ id: 'x', type: 'text', position: { x: 0, y: 0 }, content: { style: {} } }],
    });
    await expect(readImageEditDoc(sidecar)).rejects.toThrow(/content\.text must be a string/);
  });

  it('rejects shape layer with missing content.shape', async () => {
    const sidecar = scopeContainer(new MemoryContentContainer(), 'sc');
    await writeRaw(sidecar, {
      version: 1,
      canvas: { width: 1, height: 1 },
      layers: [{ id: 'x', type: 'shape', position: { x: 0, y: 0 }, content: {} }],
    });
    await expect(readImageEditDoc(sidecar)).rejects.toThrow(/content\.shape must be a string/);
  });

  it('rejects layer with missing position', async () => {
    const sidecar = scopeContainer(new MemoryContentContainer(), 'sc');
    await writeRaw(sidecar, {
      version: 1,
      canvas: { width: 1, height: 1 },
      layers: [{ id: 'x', type: 'shape', content: { shape: 'rect' } }],
    });
    await expect(readImageEditDoc(sidecar)).rejects.toThrow(/position must have/);
  });
});

describe('imageEdit/versions', () => {
  let parent: MemoryContentContainer;
  let sidecar: ReturnType<typeof scopeContainer>;

  beforeEach(() => {
    parent = new MemoryContentContainer();
    sidecar = scopeContainer(parent, 'image_files');
  });

  it('saves a snapshot when state.json exists', async () => {
    const doc = addLayer(createEmptyImageEditDoc(100, 100), text('a'));
    await writeImageEditDoc(sidecar, doc);
    const result = await saveImageEditVersion(sidecar, { now: new Date('2026-04-01T10:00:00Z') });
    expect(result.saved).toBe(true);
    expect(result.version?.path).toMatch(/^\.versions\/state\.\d{8}T\d{6}Z\.json$/);
    // snapshot is inside the sidecar, visible to the parent under the prefix
    expect(await parent.exists(`image_files/${result.version!.path}`)).toBe(true);
    const gitignore = await parent.readFile('image_files/.gitignore');
    expect(gitignore && new TextDecoder().decode(gitignore)).toBe('.versions/\n');
  });

  it('returns no-state when sidecar is empty', async () => {
    const result = await saveImageEditVersion(sidecar);
    expect(result).toEqual({ saved: false, version: null, reason: 'no-state' });
  });

  it('skips saving when content is unchanged', async () => {
    const doc = createEmptyImageEditDoc(100, 100, { now: new Date('2026-01-01') });
    await writeImageEditDoc(sidecar, doc);
    const first = await saveImageEditVersion(sidecar, {
      doc,
      now: new Date('2026-04-01T10:00:00Z'),
    });
    expect(first.saved).toBe(true);
    const second = await saveImageEditVersion(sidecar, {
      doc,
      now: new Date('2026-04-01T10:01:00Z'),
    });
    expect(second).toEqual({ saved: false, version: null, reason: 'unchanged' });
  });

  it('appends a collision suffix when saves land in the same second', async () => {
    const same = new Date('2026-04-01T10:00:00Z');
    const docA = addLayer(createEmptyImageEditDoc(100, 100), text('a'));
    const docB = addLayer(createEmptyImageEditDoc(100, 100), text('b'));
    const r1 = await saveImageEditVersion(sidecar, { doc: docA, now: same });
    const r2 = await saveImageEditVersion(sidecar, { doc: docB, now: same });
    expect(r1.saved).toBe(true);
    expect(r2.saved).toBe(true);
    expect(r1.version!.path).not.toBe(r2.version!.path);
    expect(r2.version!.path).toMatch(/-2\.json$/);
  });

  it('lists versions newest-first', async () => {
    await saveImageEditVersion(sidecar, {
      doc: addLayer(createEmptyImageEditDoc(100, 100), text('a')),
      now: new Date('2026-01-01T00:00:00Z'),
    });
    await saveImageEditVersion(sidecar, {
      doc: addLayer(createEmptyImageEditDoc(100, 100), text('b')),
      now: new Date('2026-02-01T00:00:00Z'),
    });
    const versions = await listImageEditVersions(sidecar);
    expect(versions).toHaveLength(2);
    expect(versions[0]!.timestamp.getUTCFullYear()).toBe(2026);
    expect(versions[0]!.timestamp.getUTCMonth()).toBe(1); // Feb
  });

  it('readImageEditVersion returns the parsed snapshot', async () => {
    const doc = addLayer(createEmptyImageEditDoc(100, 100), text('a'));
    const result = await saveImageEditVersion(sidecar, {
      doc,
      now: new Date('2026-03-01T00:00:00Z'),
    });
    const read = await readImageEditVersion(sidecar, result.version!);
    expect(read?.layers[0]!.id).toBe('a');
  });

  it('revertToImageEditVersion restores state.json and snapshots current first', async () => {
    const docA = addLayer(createEmptyImageEditDoc(100, 100), text('a'));
    await writeImageEditDoc(sidecar, docA);
    const v1 = await saveImageEditVersion(sidecar, {
      doc: docA,
      now: new Date('2026-01-01T00:00:00Z'),
    });

    const docB = addLayer(createEmptyImageEditDoc(100, 100), text('b'));
    await writeImageEditDoc(sidecar, docB);
    const result = await revertToImageEditVersion(sidecar, v1.version!);

    expect(result.reverted).toBe(true);
    expect(result.snapshotted).not.toBeNull();
    const current = await readImageEditDoc(sidecar);
    expect(current?.layers[0]!.id).toBe('a');
  });

  it('revertToImageEditVersion snapshots the caller-supplied live state', async () => {
    // An editor holding unsaved in-memory edits must get THOSE bytes
    // snapshotted, not the stale state.json the container still holds.
    const docA = addLayer(createEmptyImageEditDoc(100, 100), text('a'));
    await writeImageEditDoc(sidecar, docA);
    const v1 = await saveImageEditVersion(sidecar, {
      doc: docA,
      now: new Date('2026-01-01T00:00:00Z'),
    });

    const unsaved = addLayer(createEmptyImageEditDoc(100, 100), text('unsaved-in-editor'));
    const result = await revertToImageEditVersion(sidecar, v1.version!, { doc: unsaved });

    expect(result.reverted).toBe(true);
    const snapshot = await readImageEditVersion(sidecar, result.snapshotted!);
    expect(snapshot?.layers[0]!.id).toBe('unsaved-in-editor');
  });

  it('revertToImageEditVersion abandons the revert when there is no state to snapshot', async () => {
    // No state.json to snapshot means the current state is not
    // recoverable — reverting anyway would destroy it silently.
    const docA = addLayer(createEmptyImageEditDoc(100, 100), text('a'));
    const v1 = await saveImageEditVersion(sidecar, {
      doc: docA,
      now: new Date('2026-01-01T00:00:00Z'),
    });

    const result = await revertToImageEditVersion(sidecar, v1.version!);

    expect(result.reverted).toBe(false);
    expect(result.reason).toBe('snapshot-failed');
    expect(await readImageEditDoc(sidecar)).toBeNull();
  });

  /**
   * `readImageEditVersion` bare-cast the parsed JSON, so a corrupt snapshot
   * survived the revert and was written straight into `state.json` — after
   * which every `readImageEditDoc` threw and the editor was wedged on a file
   * that had loaded fine moments earlier. Validating on read means the revert
   * aborts and the current state survives.
   */
  it('refuses to revert to a corrupt snapshot, leaving state.json intact', async () => {
    const good = addLayer(createEmptyImageEditDoc(100, 100), text('keep-me'));
    await writeImageEditDoc(sidecar, good);
    const v1 = await saveImageEditVersion(sidecar, {
      doc: good,
      now: new Date('2026-01-01T00:00:00Z'),
    });

    // Hand-corrupt the snapshot the way a bad merge or an editor would.
    await sidecar.writeFile(
      v1.version!.path,
      new TextEncoder().encode('{"version":1,"canvas":{"width":"wide"},"layers":[]}'),
      'application/json',
    );

    await expect(revertToImageEditVersion(sidecar, v1.version!)).rejects.toThrow(
      /readImageEditVersion/,
    );
    // The live state is untouched and still loads.
    expect((await readImageEditDoc(sidecar))?.layers[0]!.id).toBe('keep-me');
  });

  it('refuses to revert to a snapshot that is not valid JSON', async () => {
    const good = addLayer(createEmptyImageEditDoc(100, 100), text('keep-me'));
    await writeImageEditDoc(sidecar, good);
    const v1 = await saveImageEditVersion(sidecar, {
      doc: good,
      now: new Date('2026-01-01T00:00:00Z'),
    });
    await sidecar.writeFile(
      v1.version!.path,
      new TextEncoder().encode('{ truncated'),
      'application/json',
    );

    await expect(revertToImageEditVersion(sidecar, v1.version!)).rejects.toThrow(/not valid JSON/);
    expect((await readImageEditDoc(sidecar))?.layers[0]!.id).toBe('keep-me');
  });

  it('revertToImageEditVersion reports a missing snapshot', async () => {
    const result = await revertToImageEditVersion(sidecar, '.versions/state.20260101T000000Z.json');
    expect(result.reverted).toBe(false);
    expect(result.reason).toBe('missing-snapshot');
  });

  it('pruneImageEditVersions keep-last-n drops older snapshots', async () => {
    for (let i = 0; i < 5; i++) {
      await saveImageEditVersion(sidecar, {
        doc: addLayer(createEmptyImageEditDoc(100, 100), text(`v${i}`)),
        now: new Date(`2026-01-0${i + 1}T00:00:00Z`),
      });
    }
    const deleted = await pruneImageEditVersions(sidecar, { type: 'keep-last-n', n: 2 });
    expect(deleted).toHaveLength(3);
    const remaining = await listImageEditVersions(sidecar);
    expect(remaining).toHaveLength(2);
  });
});

describe('ImageEditVersionManager', () => {
  it('mirrors operations against the captured container', async () => {
    const sidecar = scopeContainer(new MemoryContentContainer(), 'image_files');
    const mgr = new ImageEditVersionManager(sidecar);
    const doc = addLayer(createEmptyImageEditDoc(100, 100), text('a'));
    await writeImageEditDoc(sidecar, doc);
    const r = await mgr.saveVersion({ now: new Date('2026-04-01T00:00:00Z') });
    expect(r.saved).toBe(true);
    expect((await mgr.listVersions())[0]!.path).toBe(r.version!.path);
  });

  it('files the pre-revert snapshot under its own basename', async () => {
    const sidecar = scopeContainer(new MemoryContentContainer(), 'image_files');
    const mgr = new ImageEditVersionManager(sidecar, { basename: 'hero' });
    const doc = createEmptyImageEditDoc(100, 100);
    await writeImageEditDoc(sidecar, doc);
    const { version } = await mgr.saveVersion({ now: new Date('2026-04-01T00:00:00Z') });
    await writeImageEditDoc(sidecar, addLayer(doc, text('a')));

    const { snapshotted } = await mgr.revertToVersion(version!);
    expect((await mgr.listVersions()).map((v) => v.path)).toEqual([
      snapshotted!.path,
      version!.path,
    ]);
  });
});
