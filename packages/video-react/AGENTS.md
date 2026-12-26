<!-- Canonical file. After editing, run `cp AGENTS.md CLAUDE.md` in this folder; `tests/docs-sync.test.ts` checks it. -->

# @bendyline/squisq-video-react

Repo-wide rules are in the root `AGENTS.md`. Paths below are relative to the repository root unless they start inside this package.

- `@bendyline/squisq-video-react` — React components for browser-based MP4/GIF export (WebCodecs primary, ffmpeg.wasm fallback/palette pass; MP4 muxes narration audio, GIF is silent) + single-frame image export dialogs (cover + dashboard) sharing the capture pipeline + audio export for hosts (`/encoder`: streaming M4A/Opus/WAV `createAudioFileEncoder`, whole-document `renderDocumentAudio`)

## Source map

```
video-react/            # @bendyline/squisq-video-react
  src/
    VideoExportModal.tsx  # Modal dialog for export config + progress
    VideoExportButton.tsx # Drop-in button wrapper
    CoverImageExportModal.tsx     # Single-frame cover image export dialog (/cover-image entry)
    DashboardImageExportModal.tsx # Dashboard image export dialog (/dashboard-image entry;
                        #   named resolutions + custom pixels + layout picker + title toggle)
    imageExportShared.ts # Shared single-frame helpers (format details, canvasToBlob, which
                        #   rejects a format the browser cannot write, FS-Access save flow,
                        #   download fallback, filename sanitizer)
    hooks/              # useVideoExport, useFrameCapture
    workers/            # encode.worker (ffmpeg.wasm only: the page starts it once WebCodecs is
                        #   ruled out) and mediaEdit.worker
    ffmpegSupport.ts    # ffmpegWasmProblem: why ffmpeg.wasm cannot run here, or null
    vite/               # rnnoiseWasmPlugin (/vite entry): emits RNNoise's WASM once for hosts
    mp4Mux.ts           # mp4-muxer wrapper for WebCodecs path
    gifTranscode.ts     # Bounded MP4 intermediate → global-palette animated GIF
    audioTrack.ts       # renderAudioTimeline (OfflineAudioContext mix; `onUndecodable` names a
                        #   sound it leaves out) + AAC tier helpers
    documentAudio.ts    # doc → timeline → sources → mix; shared by useVideoExport and
                        #   renderDocumentAudio (/encoder)
    audioFile/          # Streaming audio-file encoder (/encoder): M4A/Opus via mediabunny
                        #   (lazy), streaming WAV writer, windowed-sinc resampler
```

## Exports

`@bendyline/squisq-video-react` exports everything from the root except the `/dashboard-image` dialog and the `/vite` plugin:

- Components: VideoExportModal, VideoExportButton, CoverImageExportModal (`/cover-image` entry), DashboardImageExportModal (`/dashboard-image` entry — renders the Dashboard rendition through the capture pipeline with named resolutions from `DASHBOARD_RESOLUTIONS`, custom pixels, layout picker, cell-style picker, title toggle, PNG/JPEG/WebP; both image entries exclude the MP4/GIF encoder worker graph and share `imageExportShared.ts`)
- Hooks: useVideoExport, useFrameCapture (render options thread `displayMode`/`dashboard` through to the mounted DocPlayer)
- Worker: the encoding worker is built from `src/workers/encode.worker.ts` for internal use by the exported hooks/components; there is no public `/worker` subpath today
- Audio export (`/encoder` entry, also re-exported from the root): `createAudioFileEncoder({ format: 'm4a' | 'opus-webm' | 'wav', sampleRate, channels, bitrate? })` → a STREAMING `AudioFileEncoder` (`append(planarFloat32[])` / `finish(): Blob` / `cancel()`, plus `mimeType`/`extension`) and `supportedAudioFileFormats()` (runtime probe; WAV always, `m4a` = WebCodecs AAC — absent on Linux Chromium). M4A is an AUDIO-ONLY MP4 written by mediabunny's `Mp4OutputFormat` (the video export's `createMp4Muxer` always declares an AVC track, so it cannot make `.m4a`); Opus goes in WebM; WAV is our own streaming 16-bit writer (`audioFile/wavStream.ts` — Blob parts, header with the final sizes prepended at finish, 4 GiB RIFF guard). When the codec rejects the input rate (WebCodecs AAC takes only 44.1/48 kHz; TTS emits 24 kHz) the encoder resamples IN-STREAM with a windowed-sinc converter (`audioFile/resampler.ts`, chunk-boundary invariant, `ceil(n·out/in)` frames) — it never switches format silently. Appends are consumed in 0.5 s slices so a whole document's buffer is never copied, and the mediabunny half (`audioFile/lossyEncoder.ts`, NAMED imports so only the writers it needs are bundled) loads behind a dynamic import — the entry's static graph stays mediabunny-free (`tests/published/audioExportApi.test.ts`). `renderDocumentAudio(doc, { readMedia, sampleRate?, signal?, processedAudio?, missingMedia? })` mixes every clip the doc schedules into one stereo `AudioBuffer` spanning the doc's duration (null when silent); it and `useVideoExport` share ONE pipeline in `documentAudio.ts` (`documentAudioTimeline` → `computeAudioTimeline` with media-edit `processedAudio`, `loadAudioTimelineSources`, `mixAudioTimeline` → `renderAudioTimeline`, also exported). Host guide: `docs/narration-and-audio-export.md`
- Media edits (`/media-edit` entry, also re-exported from the root): `createMediaEditRenderer` (renders/previews/analyses/pause detection/waveform peaks in `workers/mediaEdit.worker.ts`; RNNoise is bundled statically there because host worker builds may be IIFE and cannot code-split; main-thread fallback loads engine + RNNoise lazily), `createMediaEditRenderManager` (keeps `.mediaEdits/` renders in step with a doc's `fx` recipes; `bake(clip)` makes, on demand only, a BAKED clip — the whole recipe in one ordinary audio/video file, `<stem>.<key>.baked.<ext>` — for players that cannot apply a recipe; a bake a caller asked for stays until ten minutes after the last bake), hooks `useProcessedAudio` / `useMediaEditStatus` / `useMediaEditRenders`. The client module must stay in a dist-ROOT chunk so its `new URL('./workers/mediaEdit.worker.js', import.meta.url)` resolves (`tests/published/mediaEditWorkerAsset.test.ts`). Contract: `docs/media-edits.md`
- Vite plugin (`/vite` entry, build-time only, never re-exported from the root): `rnnoiseWasmPlugin()` extracts RNNoise's base64-embedded 3.6 MB WASM to one emitted `rnnoise-*.wasm`, so a host bundling the media-edit worker and its main-thread fallback ships it once instead of twice. Hosts (and the site) add it to `plugins` AND `worker.plugins`. Typed structurally, so the package takes no Vite dependency. It writes the asset URL in `renderChunk`, by Vite's rule for its own assets (absolute `base` → `base + fileName`; relative → resolved against the chunk), never through `import.meta.ROLLUP_FILE_URL`: Vite 8 rewrites `import.meta` to `{}` in an IIFE worker (Vite's default worker format), and the fetch then throws. Pinned to the exact `@shiguredo/rnnoise-wasm` output and fails the build on any change (`tests/rnnoiseWasmPlugin.test.ts` runs ES and IIFE builds of the real dependency)
- Encoding backends: WebCodecs on the page (preferred, streaming H.264), else ffmpeg.wasm in the encode worker (batched). `@ffmpeg/core` is single-threaded and needs no cross-origin isolation; only a host's multithreaded core (`workerURL`) does
- `useFrameCapture().destroy()` takes the player off the page at once and unmounts its React root in a later task, so a React effect cleanup may call it; it rejects an `init` that is still running
- Output: MP4 export muxes narration audio (WebCodecs path); animated GIF uses a bounded MP4 intermediate plus an ffmpeg.wasm diff-palette pass and omits audio. `VideoExportConfig.outputFormat` selects `mp4`/`gif`, and `animationsEnabled` can disable authored layer animations plus block transitions without freezing media/timing. The result reports `VideoExportResult.audioIncluded` / `audioSkippedReason`; the reason also names the files a partial `best-effort` mix left out, while `audioIncluded` is true. `useVideoExport().startExport(doc, config)` takes the doc first. `playerScript` on `VideoExportButton` / `VideoExportModal` / `VideoExportConfig` is deprecated and has no effect: frames come from an in-page `DocPlayer`. Both components accept `colorScheme="light" | "dark"` for host-matched portaled UI (default `light`).
- Depends on `@bendyline/squisq-video` for shared types/encoder + `@bendyline/squisq-react` + `html2canvas`; bundles `mp4-muxer` and `mediabunny`
