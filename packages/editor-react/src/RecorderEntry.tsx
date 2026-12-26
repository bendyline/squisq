/**
 * RecorderEntry — wires `RecorderPanel` into the editor. It draws only the
 * dialog: the Insert menu and the Attachments panel own the buttons.
 *
 * Reads `mediaProvider`, `workspaceContainer`, `activeView`,
 * `tiptapEditor`, and the markdown editing helpers from
 * `useEditorContext()`. On a successful save it:
 *   - inserts an HTML5 media element at the cursor — `<video>` for
 *     camera / screen recordings, `<audio>` for narration / mic
 *     recordings — which the markdown renderer turns into an inline
 *     `<InlineVideoPlayer>` / `<InlineAudioPlayer>` with native
 *     controls;
 *   - for narration, also annotates the nearest heading with
 *     `{[audio=filename]}` so `resolveAudioMapping()` continues to tie
 *     the recording to that block during slideshow playback;
 *   - bumps `mediaRevision` so any blob URLs the media bin cached for
 *     the previous file list are invalidated.
 *
 * The component returns `null` when no `mediaProvider` is wired —
 * recording without a place to write the captured bytes is a
 * misconfiguration, not a feature.
 */

import { useCallback, useMemo, useRef } from 'react';
import { resolveThemeForDoc } from '@bendyline/squisq/doc';
import { parsePandocAttrTokens, splitKeyValueToken } from '@bendyline/squisq/markdown';
import { VIEWPORT_PRESETS } from '@bendyline/squisq/schemas';
import { RecorderPanel } from './recorder/RecorderPanel.js';
import type {
  RecorderNarrationOptions,
  RecorderSaveResult,
  RecorderSlidesOptions,
} from './recorder/RecorderModal.js';
import { insertMediaBlock, insertMediaBlocks } from './recorder/insertMediaBlock.js';
import { buildDualClipInsertion } from './recorder/dualClipInsertion.js';
import {
  buildDocumentNarrationTags,
  insertDocumentNarration,
} from './recorder/documentNarrationInsertion.js';
import { useEditorContext } from './EditorContext';
import { usePreviewSettingsOptional } from './PreviewControls';
import { splitHeadingLine } from './headingTemplateLine';
import { markdownFencedCodeLineMask } from './markdownCodeFence';
import { setHeadingLineParam } from './timelineSource';

/** Whether a heading line already names a recording, in either trailing block. */
function headingNamesAudio(line: string): boolean {
  const parts = splitHeadingLine(line);
  if (!parts) return false;
  if (parts.params.some((token) => splitKeyValueToken(token)?.key === 'audio')) return true;
  return (
    parts.pandocInner !== null &&
    parsePandocAttrTokens(parts.pandocInner).params?.audio !== undefined
  );
}

/**
 * Set `audio=filename` in the `{[…]}` tag of the heading line currently above
 * the cursor in the Monaco editor, the shape `resolveAudioMapping()` reads.
 * Returns true if a heading line was found.
 */
function annotateMonacoHeading(
  editor: NonNullable<ReturnType<typeof useEditorContext>['monacoEditor']>,
  filename: string,
): boolean {
  const model = editor.getModel();
  if (!model) return false;
  const position = editor.getPosition();
  if (!position) return false;
  const fencedLines = markdownFencedCodeLineMask(model.getValue());
  // Walk upward from the cursor to find the nearest heading line.
  for (let line = position.lineNumber; line >= 1; line--) {
    if (fencedLines[line - 1]) continue;
    const text = model.getLineContent(line);
    if (!/^#{1,6}\s/.test(text)) continue;
    // The author's own choice of recording for this heading stays.
    if (headingNamesAudio(text)) return true;
    const next = setHeadingLineParam(text, 'audio', filename);
    if (next === null) continue;
    editor.executeEdits('recorder-annotation', [
      {
        range: {
          startLineNumber: line,
          startColumn: 1,
          endLineNumber: line,
          endColumn: text.length + 1,
        },
        text: next,
      },
    ]);
    return true;
  }
  return false;
}

/**
 * Where a save lands.
 *
 * - `'cursor'` (default) — an ordinary "Record media" insert: the clip goes in
 *   at the caret and, for video, stays locked to the block that hosts it.
 * - `'document-narration'` — the take runs alongside the WHOLE document: the
 *   tag is written at the top of the first block (so it starts at t=0) and
 *   video is emitted unlocked, as a document-anchored overlay. See
 *   `recorder/documentNarrationInsertion.ts`.
 */
export type RecorderEntryMode = 'cursor' | 'document-narration';

export interface RecorderEntryProps {
  open?: boolean;
  onOpenChange?: (open: boolean) => void;
  /** Insertion behaviour for a successful save. Defaults to `'cursor'`. */
  mode?: RecorderEntryMode;
}

export function RecorderEntry({ open, onOpenChange, mode = 'cursor' }: RecorderEntryProps = {}) {
  const {
    mediaProvider,
    workspaceContainer,
    activeView,
    monacoEditor,
    tiptapEditor,
    insertAtCursor,
    bumpMediaRevision,
    markdownSource,
    setMarkdownSource,
    colorScheme,
    doc,
    allowNarrate,
  } = useEditorContext();

  // A save finishes long after the click that started it; read the document then.
  const markdownSourceRef = useRef(markdownSource);
  markdownSourceRef.current = markdownSource;

  // Prefer the live preview theme (respects the theme dropdown + custom-theme
  // registry) when a PreviewSettingsProvider is in scope; hosts composing
  // RecorderEntry outside one fall back to plain doc-scoped resolution, which
  // lacks preview-controls overrides.
  const previewSettings = usePreviewSettingsOptional();
  const theme = previewSettings?.activeTheme ?? resolveThemeForDoc(doc);

  const isDocumentNarration = mode === 'document-narration';

  const narration = useMemo<RecorderNarrationOptions | null>(() => {
    // Document narration uses the prompter as a reading aid while the
    // capture recorder owns the take, slide timings, and replacement insertion.
    if (!allowNarrate || !mediaProvider) return null;
    return {
      doc,
      theme,
      recording: isDocumentNarration
        ? null
        : {
            mediaProvider,
            container: workspaceContainer ?? null,
            markdownSource,
            getMarkdownSource: () => markdownSourceRef.current,
            setMarkdownSource,
            bumpMediaRevision,
          },
    };
  }, [
    isDocumentNarration,
    allowNarrate,
    mediaProvider,
    doc,
    theme,
    workspaceContainer,
    markdownSource,
    setMarkdownSource,
    bumpMediaRevision,
  ]);

  // Slides mode is offered in BOTH entries — it is a presenter aid in its own
  // right. Only document narration sets `captureTimings`, because only its
  // take becomes a document-anchored clip, and that is the one kind of clip
  // `applyNarrationTiming` ever reads a timing sidecar for.
  const slides = useMemo<RecorderSlidesOptions | null>(() => {
    if (!doc) return null;
    return {
      doc,
      theme,
      viewport: previewSettings?.activeViewport ?? VIEWPORT_PRESETS.landscape,
      mediaProvider,
      captureTimings: isDocumentNarration,
    };
  }, [doc, theme, previewSettings?.activeViewport, mediaProvider, isDocumentNarration]);

  const handleSave = useCallback(
    (result: RecorderSaveResult) => {
      bumpMediaRevision();
      const markdownSource = markdownSourceRef.current;

      // Document narration ignores the caret entirely — the take belongs at the
      // top of the first block regardless of which view is active, and every
      // view is fed from the same markdown source. One write, from the current
      // snapshot (the single-write rule).
      if (isDocumentNarration) {
        const tags = buildDocumentNarrationTags(result);
        setMarkdownSource(insertDocumentNarration(markdownSource, tags));
        return;
      }

      if (result.mediaKind === 'audio') {
        // Every audio-only result gets compact playback controls. Narration
        // additionally annotates the nearest heading (drives the slideshow
        // audio-mapping pipeline); a camera/screen request that happened to
        // produce only audio remains an ordinary embedded clip.
        if (result.source === 'mic' && activeView === 'raw' && monacoEditor) {
          annotateMonacoHeading(monacoEditor, result.filename);
        }
        const audioTag = `<audio src="${result.relativePath}" controls></audio>`;
        if (activeView === 'wysiwyg' && tiptapEditor) {
          insertMediaBlock(tiptapEditor, {
            type: 'audio',
            attrs: { src: result.relativePath, controls: true },
          });
          return;
        }
        if (activeView === 'raw' && monacoEditor) {
          // Keep the player on a fresh line at the cursor.
          insertAtCursor(`\n\n${audioTag}\n`);
          return;
        }
        setMarkdownSource(markdownSource ? `${markdownSource}\n\n${audioTag}` : audioTag);
        return;
      }

      // Screen + camera — two files composed as scheduled clips: the screen
      // as a full-frame overlay, the camera as a picture-in-picture bubble,
      // both document-anchored so playback shows the composed replay. Screen
      // tag first (DOM order = z-order → the bubble sits on top).
      if (result.source === 'screen+camera' && result.camera) {
        const dual = buildDualClipInsertion(result);
        if (dual) {
          if (activeView === 'wysiwyg' && tiptapEditor) {
            insertMediaBlocks(tiptapEditor, [
              { type: 'video', attrs: dual.screenAttrs },
              { type: 'video', attrs: dual.cameraAttrs },
            ]);
            return;
          }
          const pair = `${dual.screenTag}\n\n${dual.cameraTag}`;
          if (activeView === 'raw' && monacoEditor) {
            insertAtCursor(`\n\n${pair}\n`);
            return;
          }
          setMarkdownSource(markdownSource ? `${markdownSource}\n\n${pair}` : pair);
          return;
        }
      }

      // Camera / screen / screen+mic — inline video player. We pin
      // width=480 so the editor preview doesn't blow up to natural
      // resolution on big monitors; the height is intrinsic, so the
      // aspect ratio is preserved regardless of source dimensions.
      const videoTag = `<video src="${result.relativePath}" controls width="480"></video>`;
      if (activeView === 'wysiwyg' && tiptapEditor) {
        insertMediaBlock(tiptapEditor, {
          type: 'video',
          attrs: { src: result.relativePath, controls: true, width: 480 },
        });
        return;
      }
      if (activeView === 'raw' && monacoEditor) {
        insertAtCursor(`\n\n${videoTag}\n`);
        return;
      }
      setMarkdownSource(markdownSource ? `${markdownSource}\n\n${videoTag}` : videoTag);
    },
    [
      isDocumentNarration,
      activeView,
      monacoEditor,
      tiptapEditor,
      insertAtCursor,
      bumpMediaRevision,
      setMarkdownSource,
    ],
  );

  if (!mediaProvider) return null;

  return (
    <RecorderPanel
      mediaProvider={mediaProvider}
      container={workspaceContainer}
      colorScheme={colorScheme}
      narration={narration}
      slides={slides}
      onSave={handleSave}
      open={open}
      onOpenChange={onOpenChange}
      showTrigger={false}
      // A document narration is a talking head over the whole doc, so start
      // the dialog on the camera rather than the mic.
      initialMode={isDocumentNarration ? 'camera' : 'mic'}
      title={isDocumentNarration ? 'Record document narration' : 'Record media'}
    />
  );
}
