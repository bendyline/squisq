import { describe, it } from 'mocha';
import { expect } from 'chai';
import { mkdtemp, mkdir, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { collectImagePaths } from '@bendyline/squisq-formats/html';
import { MemoryContentContainer } from '@bendyline/squisq/storage';
import { mediaPathCandidates, readReferencedFile } from '../util/containerMedia.js';
import { readInput } from '../util/readInput.js';

describe('media references of a document', () => {
  it('finds a file under every spelling a document may use', async () => {
    const container = new MemoryContentContainer();
    await container.writeFile('images/my photo.png', new Uint8Array([1]));
    await container.writeFile('50%.png', new Uint8Array([2]));
    await container.writeFile('a%20b.png', new Uint8Array([3]));
    await container.writeFile('a b.png', new Uint8Array([4]));

    const first = async (reference: string) => {
      const data = await readReferencedFile(container, reference);
      return data ? new Uint8Array(data)[0] : null;
    };
    expect(await first('images/my photo.png')).to.equal(1);
    expect(await first('./images/my%20photo.png')).to.equal(1);
    expect(await first('images/my%20photo.png?v=2#t=2')).to.equal(1);
    expect(await first('50%.png')).to.equal(2);
    expect(await first('a%20b.png'), 'the name as written wins').to.equal(3);
    expect(await first('missing.png')).to.equal(null);
  });

  it('names no path outside the document folder', () => {
    for (const reference of ['../a.png', '%2e%2e/a.png', '/a.png', 'C:\\a.png', 'https://x/a.png'])
      expect(mediaPathCandidates(reference), reference).to.deep.equal(
        reference === '%2e%2e/a.png' ? ['%2e%2e/a.png'] : [],
      );
  });

  it('reads every picture and clip a bare Markdown file references', async () => {
    const dir = await mkdtemp(join(tmpdir(), 'squisq-media-'));
    try {
      await mkdir(join(dir, 'images'));
      await writeFile(join(dir, 'images', 'my photo.png'), 'photo');
      await writeFile(join(dir, '50%.png'), 'half');
      await writeFile(join(dir, 'clip.mp4'), 'clip');
      const file = join(dir, 'doc.md');
      await writeFile(
        file,
        '# A\n\n![Photo](./images/my%20photo.png)\n\n![Half](50%.png)\n\n' +
          '<video src="clip.mp4#t=2" controls></video>\n',
      );
      const { doc, container } = await readInput(file);
      for (const path of collectImagePaths(doc)) {
        expect(await readReferencedFile(container, path), path).to.not.equal(null);
      }
      expect([...collectImagePaths(doc)]).to.include('./images/my%20photo.png');
    } finally {
      await rm(dir, { recursive: true, force: true });
    }
  });
});
