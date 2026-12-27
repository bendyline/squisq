import { before, describe, it } from 'mocha';
import { expect } from 'chai';
import { execFile } from 'node:child_process';
import { readFile, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { promisify } from 'node:util';

import { markdownToDoc } from '@bendyline/squisq/doc';
import { parseMarkdown } from '@bendyline/squisq/markdown';
import { MemoryContentContainer } from '@bendyline/squisq/storage';
import { buildMixedAudioTrack, clipFilterChain, loadAudioClips } from '../util/audioMix.js';
import { detectFfmpegDetailed } from '../util/detectFfmpeg.js';
import { requireNativeTools, useTempDir } from './helpers.js';

describe('clipFilterChain', () => {
  it('trims, resets timestamps and delays a plain clip', () => {
    expect(
      clipFilterChain({ src: 'a.mp3', startSec: 1.5, sourceInSec: 2, durationSec: 3 }),
    ).to.equal('atrim=start=2:end=5,asetpts=PTS-STARTPTS,adelay=1500:all=1');
  });

  it('applies recipe gain and fades before the delay', () => {
    expect(
      clipFilterChain({
        src: 'a.mp3',
        startSec: 0,
        sourceInSec: 0,
        durationSec: 10,
        gainDb: -6,
        fadeInSec: 0.5,
        fadeOutSec: 1,
      }),
    ).to.equal(
      'atrim=start=0:end=10,asetpts=PTS-STARTPTS,volume=-6dB,' +
        'afade=t=in:st=0:d=0.5,afade=t=out:st=9:d=1,adelay=0:all=1',
    );
  });

  it('scales fades that are longer than the clip', () => {
    expect(
      clipFilterChain({
        src: 'a.mp3',
        startSec: 0,
        sourceInSec: 0,
        durationSec: 2,
        fadeInSec: 3,
        fadeOutSec: 3,
      }),
    ).to.contain('afade=t=in:st=0:d=1,afade=t=out:st=1:d=1');
  });
});

describe('audio of a CLI render', () => {
  const docOf = (tag: string) => markdownToDoc(parseMarkdown(`# A\n\n${tag}\n\nText.\n`));

  it('loads a clip written with ./ or percent-encoding', async () => {
    const container = new MemoryContentContainer();
    await container.writeFile('my voice.mp3', new Uint8Array([1]));
    const { clips, missing } = await loadAudioClips(
      docOf('{[audio src=./my%20voice.mp3 startAt=0 clipEnd=3]}'),
      container,
      0,
    );
    expect(clips.map(({ buffer }) => buffer.byteLength)).to.deep.equal([1]);
    expect(missing).to.deep.equal([]);
  });

  it('includes the sound of a scheduled video clip', async () => {
    const container = new MemoryContentContainer();
    await container.writeFile('interview.mp4', new Uint8Array([1, 2]));
    const { clips } = await loadAudioClips(
      docOf('{[video src=interview.mp4 startAt=0 clipEnd=3]}'),
      container,
      0,
    );
    expect(clips.map(({ clip }) => [clip.src, clip.sourceKind])).to.deep.equal([
      ['interview.mp4', 'video'],
    ]);
  });

  it('names an audio file the document has no copy of', async () => {
    const mixed = await buildMixedAudioTrack(
      docOf('{[audio src=audio/tpyo.mp3 startAt=0 clipEnd=2]}'),
      new MemoryContentContainer(),
      'unused-ffmpeg',
      0,
    );
    expect(mixed.bytes).to.equal(null);
    expect(mixed.warnings.join()).to.contain('audio/tpyo.mp3');
  });
});

describe('native audio mix', () => {
  let ffmpeg = '';
  let dir = '';
  const run = promisify(execFile);

  before(async function () {
    await requireNativeTools(this, 'ffmpeg');
    ffmpeg = (await detectFfmpegDetailed())!.path;
  });
  useTempDir('squisq-audio-mix-', (path) => (dir = path));

  /** A WAV of a tone, `seconds` long, in `channels` channels. */
  async function tone(channels: string, seconds = 1): Promise<Uint8Array> {
    const path = join(dir, 'tone.wav');
    const source = `sine=frequency=440:duration=${seconds},aformat=sample_rates=48000`;
    await run(ffmpeg, ['-y', '-f', 'lavfi', '-i', source, '-af', channels, path]);
    return new Uint8Array(await readFile(path));
  }

  /** Loudest level (dB) of the mix between two times. */
  async function peak(bytes: Uint8Array, from: number, to: number): Promise<number> {
    const path = join(dir, 'mix.mp3');
    await writeFile(path, bytes);
    const args = ['-i', path, '-af', `atrim=${from}:${to},volumedetect`, '-f', 'null', '-'];
    const { stderr } = await run(ffmpeg, args);
    return Number(/max_volume: (\S+) dB/.exec(stderr)?.[1]);
  }

  it('delays every channel of a surround clip', async () => {
    const container = new MemoryContentContainer();
    await container.writeFile(
      'tour.wav',
      await tone('pan=5.1|c0=c0|c1=c0|c2=c0|c3=c0|c4=c0|c5=c0'),
    );
    const doc = markdownToDoc(parseMarkdown('# A\n\n{[audio src=tour.wav startAt=0 clipEnd=1]}\n'));
    const { bytes } = await buildMixedAudioTrack(doc, container, ffmpeg, 2);
    expect(await peak(bytes!, 0, 1.5)).to.be.below(-60);
    expect(await peak(bytes!, 2.2, 2.8)).to.be.above(-30);
  });

  it('leaves out a sound it cannot decode, names it, and keeps the rest', async () => {
    const container = new MemoryContentContainer();
    await container.writeFile('good.wav', await tone('anull'));
    await container.writeFile('broken.mp3', new TextEncoder().encode('not a sound file'));
    const doc = markdownToDoc(
      parseMarkdown(
        '# A\n\n{[audio src=good.wav startAt=0 clipEnd=1]}\n\n{[audio src=broken.mp3 startAt=0 clipEnd=1]}\n',
      ),
    );
    const { bytes, warnings } = await buildMixedAudioTrack(doc, container, ffmpeg, 0);
    expect(await peak(bytes!, 0, 1)).to.be.above(-30);
    expect(warnings.join()).to.contain('broken.mp3').and.not.contain('good.wav');
  });
});
