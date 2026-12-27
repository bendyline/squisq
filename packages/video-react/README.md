# @bendyline/squisq-video-react

React components and hooks for exporting Squisq documents to MP4 video or animated GIF directly in the browser. MP4 uses WebCodecs for hardware-accelerated H.264 encoding (with an ffmpeg.wasm worker fallback); GIF uses that compact video as an intermediate for an ffmpeg.wasm global-palette pass. html2canvas provides deterministic frame capture. MP4 carries an **audio** track (narration + timed media); GIF is silent by design.

Part of the [Squisq](https://github.com/bendyline/squisq) monorepo.

[![npm](https://img.shields.io/npm/v/@bendyline/squisq-video-react)](https://www.npmjs.com/package/@bendyline/squisq-video-react)
[![MIT License](https://img.shields.io/badge/license-MIT-blue.svg)](https://github.com/bendyline/squisq/blob/main/LICENSE)

## Install

```bash
npm install @bendyline/squisq-video-react @bendyline/squisq-video @bendyline/squisq-react @bendyline/squisq
```

**Peer dependencies:** `react` and `react-dom` (v18 or v19).

## Quick Start

### Drop-in Export Button

```tsx
import { VideoExportButton } from '@bendyline/squisq-video-react';

function App() {
  return <VideoExportButton doc={myDoc} images={imageMap} audio={audioMap} />;
}
```

To open directly in the compact GIF preset:

```tsx
<VideoExportButton doc={myDoc} defaultConfig={{ outputFormat: 'gif' }} />
```

Animated GIF export defaults to standard captions when the document has a
caption track. Pass `captionMode: 'off'` in `defaultConfig` to disable them, or
choose None in the export modal. MP4 continues to default to captions off.

The browser export captures frames from a live in-page `DocPlayer`; the
`playerScript` prop is deprecated and has no effect. The
`defaultConfig?: Partial<VideoExportConfig>` prop seeds the modal's initial
quality/fps/orientation/caption selections.
Both components also accept `colorScheme="light" | "dark"` so their portaled
modal can match the host application; the default remains `light`. Hosts with
their own theme tokens can pass `uiPalette?: Partial<VideoExportPalette>` to
override dialog surfaces, controls, status colors, and the shared primary color
used by the export action and progress bar. By default the completed action is
labelled **Save MP4/GIF to Downloads** and uses the browser download directory.
Hosts with a native or File System Access picker can provide `saveOutput` and
`saveActionLabel` to offer a **Save … as...** flow instead.

### Full Export Modal

```tsx
import { VideoExportModal } from '@bendyline/squisq-video-react';

function App() {
  const [open, setOpen] = useState(false);

  return (
    <>
      <button onClick={() => setOpen(true)}>Export Video</button>
      {open && (
        <VideoExportModal
          doc={myDoc}
          images={imageMap}
          audio={audioMap}
          onClose={() => setOpen(false)}
        />
      )}
    </>
  );
}
```

## Components

| Component               | Description                                                                        |
| ----------------------- | ---------------------------------------------------------------------------------- |
| `VideoExportModal`      | Full modal UI — configure MP4/GIF, captions, motion, quality, fps, and orientation |
| `VideoExportButton`     | Drop-in button that opens the export modal via portal                              |
| `CoverImageExportModal` | Save the managed cover as PNG, JPEG, or WebP with bounded resolution controls      |

Import `CoverImageExportModal` from
`@bendyline/squisq-video-react/cover-image` when a surface only needs cover
capture. This entry point excludes the MP4/GIF encoder worker graph.

## Hooks

| Hook              | Description                                                                   |
| ----------------- | ----------------------------------------------------------------------------- |
| `useVideoExport`  | Orchestrates the full export lifecycle — capture, encode, download            |
| `useFrameCapture` | Mounts a hidden DocPlayer and captures frames as ImageBitmaps via html2canvas |

## Export Options

The `VideoExportModal` lets users configure:

- **Format:** MP4 video or animated GIF
- **Quality:** draft, normal, or high
- **FPS:** 10, 15, 24, or 30; MP4 defaults to 30 fps and GIF to 10 fps
- **Orientation:** MP4 defaults to 1920x1080/1080x1920; GIF defaults to 960x540/540x960
- **Captions:** off, standard, or social
- **Animations & transitions:** enabled by default for MP4 and disabled by default for GIF

Managed covers inherit `squisq-cover-duration` and `squisq-cover-playback`
from document frontmatter. `preroll` adds the cover before story frame zero
and shifts audio; `overlay` keeps the exported duration unchanged while the
story and audio advance underneath the visible cover.

## Using the Hook Directly

For custom export UIs, use `useVideoExport` directly:

```tsx
import { useVideoExport } from '@bendyline/squisq-video-react';

function CustomExport({ doc, images, audio }) {
  const {
    state, // 'idle' | 'preparing' | 'capturing' | 'encoding' | 'complete' | 'error'
    progress, // 0–100
    outputFormat, // 'mp4' | 'gif'
    backend, // 'webcodecs' | 'ffmpeg-wasm' | null
    elapsed,
    estimatedRemaining,
    downloadUrl,
    outputBlob, // completed Blob for host-provided save flows
    fileSize,
    audioIncluded, // whether an audio track was muxed in
    audioSkippedReason, // null when the doc had no audio; a string explains a shortfall
    error,
    startExport,
    cancel,
    reset,
  } = useVideoExport();

  return (
    <div>
      <button
        onClick={() =>
          startExport(doc, {
            outputFormat: 'gif',
            images,
            animationsEnabled: false,
          })
        }
      >
        Export GIF
      </button>
      {state === 'capturing' && <p>Progress: {progress}%</p>}
      {downloadUrl && (
        <a href={downloadUrl} download={`document.${outputFormat}`}>
          Download
        </a>
      )}
    </div>
  );
}
```

## Browser Requirements

WebCodecs H.264 encoding requires Chrome 94+, Edge 94+ or a current Safari. When it
is unavailable, the export automatically falls back to an ffmpeg.wasm worker.
Animated GIF always performs an ffmpeg.wasm palette pass. The pinned
`@ffmpeg/core` is single-threaded and runs on any page; only a multithreaded core
(one configured with `workerURL`) needs `SharedArrayBuffer`, that is,
cross-origin isolation headers on the host page. The packaged class worker is
bundler-safe.

Video dimensions must be **even**: an odd `width`/`height` is rejected before
capture starts rather than rounded (H.264's `yuv420p` cannot encode odd
dimensions, and GIF export muxes an H.264 intermediate).

### ffmpeg.wasm runtime assets (required)

`@ffmpeg/core` is pinned as a runtime dependency. Hosts **must** publish its ESM
`ffmpeg-core.js` and `ffmpeg-core.wasm` files from the same origin and pass their
URLs. Every ffmpeg.wasm path — the encoder fallback, the GIF palette pass, and
tier-2 audio muxing — throws an actionable error when `coreURL` is absent:

```ts
const config = {
  ffmpegWasm: {
    // Copy from node_modules/@ffmpeg/core/dist/esm/ during your build.
    coreURL: '/ffmpeg-core/ffmpeg-core.js',
    wasmURL: '/ffmpeg-core/ffmpeg-core.wasm',
    // workerURL: only for a multithreaded core, which needs cross-origin isolation.
  },
};
```

This is not merely recommended for offline/CSP deployments — it is required.
`@ffmpeg/ffmpeg`'s `load()` otherwise falls back to a hard-coded
`https://unpkg.com/@ffmpeg/core@<version>/…` URL, silently fetching and executing
unpinned third-party code mid-export. Squisq refuses to trigger that fallback; a
GIF export with no `ffmpegWasm` fails before it captures a frame. `packages/site/vite.config.ts` + `packages/site/src/ffmpegWasmConfig.ts`
are a complete worked example for Vite (including the GPL notice that must travel
with the core files). To deliberately use a remote core, name that URL as
`coreURL` explicitly.

Use `supportsWebCodecs()` to probe at runtime:

```ts
import {
  supportsWebCodecs,
  supportsWebCodecsH264,
  supportsWebCodecsAac,
} from '@bendyline/squisq-video-react';

if (!supportsWebCodecs()) {
  // The ffmpeg.wasm fallback will be used (needs ffmpegWasm.coreURL)
}
```

**Audio tiers.** MP4 audio is muxed via WebCodecs AAC when available
(`supportsWebCodecsAac()`), then via ffmpeg.wasm when a core is
configured, and otherwise skipped with `audioIncluded: false` plus an
`audioSkippedReason`. That last step needs `audioPolicy: 'best-effort'`: by default
(`'require'`) audio that cannot be loaded, encoded or muxed fails the export, and `'omit'`
leaves it out. GIF skips audio preparation entirely. `supportsWebCodecsH264(config)` checks whether a
specific encoder configuration is reported as supported. Hosts that drive `createEncoder` themselves
should call `probeWebCodecsH264(config)` instead and pass its `profile` to `createEncoder` as
`h264Profile`. WebKit (Safari and every iOS WebView) reports H.264 High profile as supported but stalls
once five frames are pending, so it gets Baseline. The probe detects the stall by test-encoding the
same batch of frames the export queues before each flush. `EncoderConfig`
and `FfmpegWasmLoadConfig` are also exported.

### RNNoise WASM for Vite hosts (recommended)

Media-edit denoise uses RNNoise, whose package embeds a 3.6 MB WASM as base64.
A host that bundles the media-edit worker and its main-thread fallback gets that
payload twice. Add the plugin to both the page and the worker builds and it
ships once, as an emitted `rnnoise-*.wasm` fetched on first use:

```ts
// vite.config.ts
import { rnnoiseWasmPlugin } from '@bendyline/squisq-video-react/vite';

export default defineConfig({
  plugins: [rnnoiseWasmPlugin()],
  worker: { plugins: () => [rnnoiseWasmPlugin()] },
});
```

It works for ES and IIFE (Vite's default) worker formats and follows `base`
the way Vite's own asset URLs do. The fetch must be allowed by `connect-src`.
Without the plugin, everything still works with the self-contained modules.

## Audio export

`@bendyline/squisq-video-react/encoder` also exports a streaming audio-file
encoder and a whole-document audio mix for hosts that export audio on its own
(or save generated narration):

```ts
import {
  createAudioFileEncoder,
  renderDocumentAudio,
  supportedAudioFileFormats,
} from '@bendyline/squisq-video-react/encoder';

const formats = await supportedAudioFileFormats(); // 'm4a' (AAC), 'opus-webm', 'wav' (always)
const mixed = await renderDocumentAudio(doc, { readMedia: (src) => container.readFile(src) });
if (mixed) {
  const encoder = await createAudioFileEncoder({
    format: formats[0],
    sampleRate: mixed.sampleRate,
    channels: 2,
  });
  await encoder.append([mixed.getChannelData(0), mixed.getChannelData(1)]);
  const file = await encoder.finish(); // encoder.mimeType / encoder.extension
}
```

M4A is an audio-only MP4; input at rates the codec rejects (24 kHz TTS for
AAC) is resampled in-stream. See the
[host guide](https://github.com/bendyline/squisq/blob/main/docs/narration-and-audio-export.md).

## Full API Reference

See [docs/API.md](https://github.com/bendyline/squisq/blob/main/docs/API.md)
for complete prop tables, `VideoExportConfig`, and the encoder utilities.

## Related Packages

| Package                                                                          | Description                                       |
| -------------------------------------------------------------------------------- | ------------------------------------------------- |
| [@bendyline/squisq-video](https://www.npmjs.com/package/@bendyline/squisq-video) | Headless video/GIF rendering and WASM helpers     |
| [@bendyline/squisq](https://www.npmjs.com/package/@bendyline/squisq)             | Headless core — schemas, templates, markdown      |
| [@bendyline/squisq-react](https://www.npmjs.com/package/@bendyline/squisq-react) | React components for rendering docs               |
| [@bendyline/squisq-cli](https://www.npmjs.com/package/@bendyline/squisq-cli)     | CLI for document conversion and MP4/GIF rendering |

## License

Squisq-authored code in this package is
[MIT licensed](https://github.com/bendyline/squisq/blob/main/LICENSE).

The separately distributed `@ffmpeg/core` WebAssembly runtime has an upstream
dependency on FFmpeg and external libraries. The 0.12.10 package declares
GPL-2.0-or-later and is distributed under those terms. This package ships
[`NOTICE.md`](./NOTICE.md) and the complete
[`COPYING.GPL-2.0.txt`](./COPYING.GPL-2.0.txt). Hosts that publish
`ffmpeg-core.js` or `ffmpeg-core.wasm` must publish those materials with the
runtime and preserve equivalent access to the exact corresponding source
identified in the notice.
