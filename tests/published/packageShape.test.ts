import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { spawnSync } from 'node:child_process';
import { describe, expect, it } from 'vitest';
import { loadPublicPackages } from './_packages';

interface PackFile {
  path: string;
  size: number;
}

interface PackResult {
  name: string;
  size: number;
  unpackedSize: number;
  files: PackFile[];
}

function isPackResult(value: unknown): value is PackResult {
  if (!value || typeof value !== 'object') return false;
  const candidate = value as Partial<PackResult>;
  return (
    typeof candidate.name === 'string' &&
    typeof candidate.size === 'number' &&
    Array.isArray(candidate.files)
  );
}

function parsePackResult(stdout: string, directory: string): PackResult {
  const parsed: unknown = JSON.parse(stdout);
  const candidates = Array.isArray(parsed)
    ? parsed
    : isPackResult(parsed)
      ? [parsed]
      : parsed && typeof parsed === 'object'
        ? Object.values(parsed).flatMap((value) => (Array.isArray(value) ? value : [value]))
        : [];
  const packed = candidates.find(isPackResult);
  if (!packed) {
    throw new Error(`npm pack returned no package for ${directory}:\n${stdout}`);
  }
  return packed;
}

const PACKED_SIZE_BUDGETS: Record<string, number> = {
  // These are coarse release guardrails, not byte-level regression targets.
  // Keep enough headroom that normal feature work does not require continually
  // ratcheting the limits while still catching accidental payload additions.
  // Core packs to ~870 KB with presentation planning/compiler support and
  // AI slide suggestion/wording, the ten concept templates, list shapes and
  // caption files. Leave roughly 15% headroom for normal runtime and
  // declaration growth.
  '@bendyline/squisq': 1_000_000,
  // Includes the three Font Awesome OpenType faces embedded for portable
  // DOCX/PDF/PPTX/EPUB inline-icon export (~477 KB packed), plus the PDF
  // writer's DejaVu Sans regular/bold/mono Unicode fallback (~1.16 MB packed),
  // and its Noto Emoji, Noto Sans SC and Noto Sans KR emoji/CJK fallback
  // (~11.8 MB packed), and the four Tinos faces of paged documents (~1.3 MB
  // packed), each loaded only when a document needs it. Packs to ~12.8 MB in
  // total; leave roughly 15% headroom.
  '@bendyline/squisq-formats': 15_600_000,
  // Ships the ESM entries plus the light and full standalone players, and each
  // again as an embeddable string (`standalone-source`, and the Mermaid-bearing
  // `standalone-source/full`, ~1.7 MB packed on its own) — so anything the
  // player renders is paid roughly four times over. Packs to ~5.27 MB since
  // Mermaid 12, with its ELK layout engine left out of the full player; leave
  // roughly 15% headroom.
  '@bendyline/squisq-react': 6_050_000,
  // Columnar store + kernel + TanStack-Virtual renderer; tiny by design.
  '@bendyline/squisq-grid-react': 60_000,
  '@bendyline/squisq-calc': 110_000,
  // Pure-TS layout engine plus its self-contained worker entry.
  '@bendyline/squisq-graph': 60_000,
  '@bendyline/squisq-video': 35_000,
  // Ships the MP4/GIF export graph plus the single-frame cover-image and
  // dashboard-image entries, with mediabunny's MP4/Matroska demuxers bundled
  // so exports decode clip frames directly (~90 KB packed), plus the
  // media-edit render engine: mediabunny's audio demuxers for imported
  // formats and its WebM/WAV writers (~60 KB packed; RNNoise stays an
  // external dependency), plus the audio-file encoder's audio-only MP4
  // writer (loaded lazily), plus the
  // media-bake engine — a clip's recipe rendered into one ordinary file —
  // which adds mediabunny's video decode sink and encode source to the
  // media-edit worker and to its main-thread fallback (~19 KB packed for
  // the pair). Packs to ~306 KB; leave roughly 15% headroom.
  '@bendyline/squisq-video-react': 350_000,
  // Also ships the background markdown parser as one self-contained worker
  // file (loaded by URL, so it cannot share core's copy): remark, parse5 for
  // inline HTML, and the icon catalog for {[icon]} tokens, minified to ~240 KB
  // packed. Packs to ~1.24 MB; leave roughly 15% headroom.
  '@bendyline/squisq-editor-react': 1_420_000,
  // Includes the light and full (Mermaid-bearing, ~1.67 MB packed on its own)
  // standalone players plus one shared Font Awesome webfont payload so CLI
  // video export remains self-contained without duplicating the fonts into
  // both player variants. Grows with every template the player renders.
  // Packs to ~2.62 MB since Mermaid 12; leave roughly 15% headroom.
  '@bendyline/squisq-cli': 3_000_000,
};

function dryRunPack(directory: string, cache: string): PackResult {
  const npmCli = process.env.npm_execpath;
  const command = npmCli ? process.execPath : process.platform === 'win32' ? 'npm.cmd' : 'npm';
  const args = [
    ...(npmCli ? [npmCli] : []),
    'pack',
    '.',
    '--dry-run',
    '--json',
    '--ignore-scripts',
    '--workspaces=false',
    '--cache',
    cache,
  ];
  const result = spawnSync(command, args, {
    cwd: directory,
    encoding: 'utf8',
    shell: false,
  });
  if (result.status !== 0) {
    throw new Error(`npm pack failed:\n${result.stderr || result.stdout}`);
  }
  return parsePackResult(result.stdout, directory);
}

describe('npm pack JSON compatibility', () => {
  const packed: PackResult = {
    name: '@bendyline/example',
    size: 1,
    unpackedSize: 2,
    files: [],
  };

  it.each([
    ['array', [packed]],
    ['direct object', packed],
    ['package-keyed object', { [packed.name]: packed }],
  ])('accepts the %s response shape', (_shape, response) => {
    expect(parsePackResult(JSON.stringify(response), '/example')).toEqual(packed);
  });
});

describe('published npm package shape', () => {
  it('ships only runtime artifacts, licenses, and bounded tarballs', () => {
    const cache = mkdtempSync(join(tmpdir(), 'squisq-pack-cache-'));
    try {
      for (const pkg of loadPublicPackages()) {
        const packed = dryRunPack(pkg.dir, cache);
        const paths = packed.files.map((file) => file.path.replaceAll('\\', '/'));
        expect(paths, pkg.name).toContain('LICENSE');
        expect(
          paths.filter(
            (path) =>
              path.endsWith('.map') ||
              path.includes('/__tests__/') ||
              /(?:^|\/)src\//.test(path) ||
              /\.test\.[cm]?[jt]sx?$/.test(path),
          ),
          `${pkg.name} contains development-only files`,
        ).toEqual([]);
        expect(packed.size, `${pkg.name} packed size`).toBeLessThanOrEqual(
          PACKED_SIZE_BUDGETS[pkg.name]!,
        );
      }
    } finally {
      rmSync(cache, { recursive: true, force: true });
    }
  }, 30_000);
});
