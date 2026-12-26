<!-- Canonical file. After editing, run `cp AGENTS.md CLAUDE.md` in this folder; `tests/docs-sync.test.ts` checks it. -->

# @bendyline/squisq-video

Repo-wide rules are in the root `AGENTS.md`. Paths below are relative to the repository root unless they start inside this package.

- `@bendyline/squisq-video` — Cross-runtime render/timeline/preset helpers, shared GIF palette arguments, and a browser-only ffmpeg.wasm MP4 encoder. Node MP4/GIF export uses the CLI's native FFmpeg path.

## Source map

```
video/                  # @bendyline/squisq-video
  src/
    renderHtml.ts       # Generates standalone player HTML for headless frame capture
                        #   (mounts 'slideshow' or 'dashboard' via displayMode/dashboard opts)
    dashboardImage.ts   # Dashboard image export presets (DASHBOARD_RESOLUTIONS) + dimension
                        #   validator/resolver shared by `squisq image` and the browser dialog
    wasmEncoder.ts      # ffmpeg.wasm frame → MP4 encoder
    ffmpegArgs.ts       # Shared MP4/audio flags + compression-friendly GIF palette graph
    ffmpegCore.ts       # Where ffmpeg.wasm loads its core from (never a CDN)
    audioTimeline.ts    # computeAudioTimeline: a doc's narration and clips on the export clock
    frameClock.ts       # Frame count and time of each frame in the CLI export
    types.ts            # VideoQuality, QualityPreset, orientation/dimension helpers
```

## Exports

`@bendyline/squisq-video` (browser-pure, no Node deps) is the underlying foundation:

- `generateRenderHtml(doc, options)` — produces standalone HTML that loads a doc into the player for headless frame capture (used by `cli video`/`cli image`; `displayMode: 'dashboard'` + `dashboard: { layout, title, documentTitle }` mount the dashboard rendition)
- `framesToMp4Wasm(frames, audio, options)` — browser-only ffmpeg.wasm encoder for frame sequences → MP4
- Dashboard image presets: `DASHBOARD_RESOLUTIONS` (hd/fhd/4k/square/square-2k/portrait/portrait-4k/standard, each naming its `VIEWPORT_PRESETS` family) + `validateDashboardImageDimensions` (cover-image ruleset — whole pixels, 64–7680/axis, ≤33 MP; deliberately NOT the H.264 even-dimension rule) + `resolveDashboardDimensions` (preset XOR custom width/height) — the one resolution vocabulary shared by `squisq image` and the browser export dialog
- Types: `VideoExportOptions`, `VideoQuality`, `VideoOrientation`, `QualityPreset`, `EncoderResult`; helpers `QUALITY_PRESETS`, `ORIENTATION_DIMENSIONS`, `resolveDimensions`
