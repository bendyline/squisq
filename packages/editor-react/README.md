# @bendyline/squisq-editor-react

React editor shell for Squisq documents with three integrated views: a Monaco-powered raw Markdown editor, a Tiptap WYSIWYG rich text editor, and a live block preview. Switching between views keeps the document in sync automatically.

Part of the [Squisq](https://github.com/bendyline/squisq) monorepo.

[![npm](https://img.shields.io/npm/v/@bendyline/squisq-editor-react)](https://www.npmjs.com/package/@bendyline/squisq-editor-react)
[![MIT License](https://img.shields.io/badge/license-MIT-blue.svg)](https://github.com/bendyline/squisq/blob/main/LICENSE)

## Install

```bash
npm install @bendyline/squisq-editor-react @bendyline/squisq @bendyline/squisq-react monaco-editor
```

**Peer dependencies:** `react` and `react-dom` (v18 or v19), plus
`monaco-editor` (~0.50.0). Monaco is loaded lazily at runtime, but it is a
required peer because the package's public TypeScript declarations expose
Monaco editor types. Tiptap is bundled as a regular dependency — you don't
need to install it yourself.

## Quick Start

```tsx
import { EditorShell } from '@bendyline/squisq-editor-react';
import '@bendyline/squisq-editor-react/styles';

function App() {
  return <EditorShell initialMarkdown="# Hello World" />;
}
```

## Editor Views

| View        | Powered By    | Description                                           |
| ----------- | ------------- | ----------------------------------------------------- |
| **Raw**     | Monaco Editor | Full Markdown source editing with syntax highlighting |
| **WYSIWYG** | Tiptap        | Rich text editing with a formatting toolbar           |
| **Preview** | DocPlayer     | Live rendered block preview with theme selection      |

## Components

| Component                                            | Description                                                      |
| ---------------------------------------------------- | ---------------------------------------------------------------- |
| `EditorShell`                                        | Top-level editor — combines all three views with a view switcher |
| `EditorProvider`                                     | Context provider for editor state management                     |
| `RawEditor` / `WysiwygEditor` / `PreviewPanel`       | The individual views, exported for custom layouts                |
| `JsonEditor`                                         | Editable form for JSON values bound to a Squisq-annotated schema |
| `ImageEditor` / `ImageFileEditor` / `ImageViewer`    | Layered raster authoring, outside-in file editing, viewer        |
| `RecorderPanel` / `RecorderButton` / `RecorderModal` | Browser audio/camera/screen recording (MediaRecorder)            |
| `FolderView`                                         | Standalone folder browser surface                                |

Beyond components, the package also exports Tiptap extensions for authored
ASCII diagrams, trees, and timelines. Timeline fences become a shared-scale
rail canvas in WYSIWYG mode: click the line or a keyboard-accessible Add button
to add a point, select any dot to edit its label/callout, and keep multiple
tracks and branches visible. Every safe edit is written back as regenerated,
verified fence text, so Raw Markdown stays the source of truth; visual mutation
pauses if unmodeled source would be lost. The package also exports heading template annotations, the markdown ↔ Tiptap bridge
(`markdownToTiptap` / `tiptapToMarkdown`), drag-and-drop helpers
(`useFileDrop`, `processMediaFiles`), file-kind detection (`resolveFileKind`),
and block-at-a-time / timeline editing primitives (`useBlockNavigator`,
`BlockCardView`, `TimelineTrack`).

## Notable `EditorShell` features

- **Versioning** — pass `allowVersioning` + `workspaceContainer` to auto-save
  snapshots on idle (`versioningAutoSaveIdleMs`, default 5000ms) with pruning
  (`versioningPrunePolicy`, default keep-last-50); a Version History panel
  appears in the toolbar.
- **Recording** — with a `mediaProvider` wired, the Insert menu offers **Record
  media** and **Document narration** (`allowRecording`, default `true`). Screen capture exposes **What to
  record** above Advanced settings: a surface preference, a screen/window picker
  action, and whole-surface or coordinate-region capture. Coordinates are pixels
  relative to the chosen surface's top-left; the live preview and encoded video
  use the same crop, leaving audio unchanged. Invalid or out-of-bounds regions
  fail visibly and release capture. Region recording uses a canvas at 30 fps,
  also while the page is hidden when the host's CSP has `worker-src blob:`;
  shrinking a window past the region or stopping screen sharing ends the take.
  The browser or host still owns the source picker and available surface types.
  The recorder's Advanced device
  settings expando discovers microphones/cameras, shows only capture
  constraints advertised by the browser, separates camera and screen
  constraints for dual recordings, and exposes MediaRecorder codec, bitrate,
  and keyframe hints. Preferred constraints use the closest available setting;
  Required microphone/camera constraints fail when the selected input cannot
  satisfy them (screen settings remain preferences, as required by
  `getDisplayMedia`).
- **Presentation mode** — every Use view can fill the Squisq control, open a
  synchronized audience window, or take over the entire screen. Slideshow/video
  playback, Page/Document scrolling, and the Narrate surface remain linked to
  the main view.
- **Flashcards mode** — the View menu's Use views can project the original nested
  block tree as progressively revealed study cards and multiple-choice quizzes. Ordinary
  headings are inferred automatically; `{study=flashcard}` disambiguates a card
  boundary and `{study=multiple-choice-flashcard}` makes child one the question,
  child two the default correct answer, and remaining children distractors.
- **Panels** — `outline` (heading outline pane) and `inlinePreview` (per-block
  SVG preview gutter, `inlinePreviewWidth` default 320). Block previews include
  ordinary sections and heading-less introductory text; template tags are optional.
  Below ~720px, where those panes hide, the **navigation sheet** stands in: a
  popover from the right edge with Outline and Block previews tabs. On touch,
  swipe in from the right edge for the outline, or turn the swipe downward for
  previews; choosing a section closes it. Control it with `navigationSheet` /
  `onNavigationSheetChange` to close it from host input such as a Back button.
- **View menu** — the toolbar shows only the active view, on one button (its
  icon, its name, ▾), which opens a three-column menu: Navigation (the host's
  own panes — pass `viewMenuNavigation`, an array of
  `{ id, label, checked, onToggle }` rows — then the Outline, in screen order
  left to right), every Edit and Use view, and the
  editor's other panes, block-tag visibility, and spelling check. With
  `showViewTabs={false}` it is an icon button listing only the panes.
  `hostViews` adds views of your own under Use. `allowBlockTools={false}`
  leaves only Write and Source to edit in, without block previews, block tags,
  block types or Custom layouts, for documents that are only read as text.
  `allowDocumentSettings={false}` drops Document settings and Header and footer,
  and `editingTools` names the formatting buttons and Insert entries to offer.
- **Code & image modes** — pass `fileName` / `language` to get a Monaco-only
  code editor, or `imageSrc` (+ `imageMode: 'edit'`) for the image surface.
  `.jsonc` files, `language="jsonc"`, and fenced `jsonc` snippets use JSON
  highlighting with line and block comment support.
- **Host-triggered Find mode** — control `findMode` and
  `onFindModeChange` (or call `setFindMode` from context) to replace the
  toolbar's editing actions with live search, Match case / Whole word,
  previous/next navigation, highlighted matches, and Replace / Replace all in
  editable documents. `findRequest` opens Find at a given query and match;
  `findShortcut` opts in to Ctrl/Cmd+F and Ctrl+H (Cmd+Option+F on Apple). No
  Find trigger button is added unless the host supplies one.
- **Embedding** — `readOnly`, `placeholder`, `submitOnEnter`, `fullWidth`,
  `thinMargins`, `minHeight`/`maxHeight` auto-grow for chat-composer use, plus
  host-controlled Write typography through `writeCanvasSettings` (`textSize`
  and `lineSpacing`). Set `hostMode="chat"` to keep the shell in Write view,
  remove its view button, and hide Custom layouts, Transform, the View menu, and
  Document settings. `showCodeCopyButton` opts Document/Page previews into a
  subtle fenced-code Copy control; use `onCopyCode` to bridge clipboard writes
  in Electron or native hosts (browser hosts fall back to
  `navigator.clipboard.writeText`).
- **Color scheme** — pass `colorScheme="light" | "dark"` for the editor chrome
  (**v1.5:** renamed from the old `theme` prop; `RawEditor`'s own `theme` prop is
  now `monacoTheme`).

Also exported (v1.5): `useMonacoLoader` (share the load-once Monaco bootstrap),
and the custom theme / template provider stacks — `CustomThemeProvider` /
`useCustomThemes` / `useDocCustomThemes` and `CustomTemplateProvider` /
`useCustomTemplates` / `useDocCustomTemplates`.

## Context API

Use `useEditorContext()` to access editor state and actions from child
components. The context value is flat — state fields and action methods live
side by side:

```tsx
import { useEditorContext } from '@bendyline/squisq-editor-react';

function MyComponent() {
  const { markdownSource, doc, activeView, setMarkdownSource, setActiveView, setFindMode } =
    useEditorContext();
  // markdownSource: string, doc: Doc | null, activeView: 'raw' | 'wysiwyg' | 'preview'
}
```

## Styles

Import the editor CSS:

```ts
import '@bendyline/squisq-editor-react/styles';
```

## Full API Reference

See [docs/API.md](https://github.com/bendyline/squisq/blob/main/docs/API.md)
for the complete `EditorShellProps` reference, context API, and every exported
component, hook, and helper.

## Related Packages

| Package                                                                              | Description                                                    |
| ------------------------------------------------------------------------------------ | -------------------------------------------------------------- |
| [@bendyline/squisq](https://www.npmjs.com/package/@bendyline/squisq)                 | Headless core — schemas, templates, spatial, markdown, storage |
| [@bendyline/squisq-react](https://www.npmjs.com/package/@bendyline/squisq-react)     | React components for rendering docs                            |
| [@bendyline/squisq-formats](https://www.npmjs.com/package/@bendyline/squisq-formats) | DOCX, PDF, HTML import/export                                  |

## License

[MIT](https://github.com/bendyline/squisq/blob/main/LICENSE)
