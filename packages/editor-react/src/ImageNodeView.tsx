/**
 * ImageNodeView — Custom Tiptap NodeView for images.
 *
 * Resolves image `src` attributes through the EditorContext's MediaProvider,
 * converting relative paths (e.g. "images/hero.jpg") to displayable blob URLs.
 *
 * The ProseMirror node retains the original relative path so markdown roundtrip
 * is preserved — only the rendered DOM uses the resolved URL.
 *
 * When the image is hovered or selected, a small floating "Edit" affordance
 * appears in the top-right corner — clicking it calls `openImageEdit` on the
 * editor context, which `<EditorShell>` consumes to open a modal
 * `<ImageEditor>` on the source path. Only shown for paths that are
 * relative (i.e. live in the document's media container).
 *
 * An animated GIF / WebP / APNG carries play/pause controls
 * (`AnimatedImageControls` from squisq-react) and no Edit affordance.
 */

import { useEffect, useRef, useState } from 'react';
import { NodeViewWrapper, ReactNodeViewRenderer } from '@tiptap/react';
import type { NodeViewProps } from '@tiptap/react';
import Image from '@tiptap/extension-image';
import { mergeAttributes, type Attributes } from '@tiptap/core';
import { DOMSerializer } from '@tiptap/pm/model';
import { Plugin } from '@tiptap/pm/state';
import {
  AnimatedImageControls,
  useAnimatedImage,
  useSanitizedSvgImage,
} from '@bendyline/squisq-react';
import { isSvgImageSource } from '@bendyline/squisq/markdown';
import { useEditorContext } from './EditorContext';
import { normalizeMalformedAssetUrl } from './utils/normalizeMalformedAssetUrl';

function ImageComponent({ node, selected, editor, updateAttributes }: NodeViewProps) {
  const { src, alt, title, width } = node.attrs as {
    src: string;
    alt: string;
    title: string | null;
    width: number | null;
    height: number | null;
  };
  const { mediaProvider, imageDisplayMode, openImageEdit, mediaRevision } = useEditorContext();
  const [resolution, setResolution] = useState<{
    src: string;
    provider: typeof mediaProvider;
    revision: number;
    url: string | null;
  } | null>(null);
  const [imageLoad, setImageLoad] = useState<{ url: string; failed: boolean } | null>(null);
  const isUploading = title?.startsWith('squisq-upload:') ?? false;
  const [hovered, setHovered] = useState(false);
  const imgRef = useRef<HTMLImageElement | null>(null);
  // Live preview width while a resize gesture is in flight. Null means
  // "use the persisted width attr". Committed to node attrs on pointerup.
  const [previewWidth, setPreviewWidth] = useState<number | null>(null);
  const isThumbnail = imageDisplayMode === 'thumbnail';
  const isEditable = editor.isEditable;

  // Imported pages can carry `http://<doc>_files/<asset>` for a relative path.
  const normalizedRelativePath = normalizeMalformedAssetUrl(src);
  const isRelative = !!src && !/^(?:blob:|https?:|data:|\/)/i.test(src);
  const resolveAs = normalizedRelativePath ?? (isRelative ? src : null);

  const needsResolution = !!mediaProvider && !!resolveAs;
  const currentResolution =
    resolution?.src === src &&
    resolution.provider === mediaProvider &&
    resolution.revision === mediaRevision
      ? resolution
      : null;
  const loadedSrc = isUploading ? '' : needsResolution ? (currentResolution?.url ?? '') : src;
  // An SVG shows as core's sanitized, sized re-serialization of the file —
  // the way an SVG island does — never the file as written.
  const isSvg = isSvgImageSource(resolveAs ?? src);
  const sanitizedSvg = useSanitizedSvgImage(loadedSrc, isSvg);
  const resolvedSrc = sanitizedSvg ?? '';
  const resolutionFailed =
    (needsResolution && currentResolution?.url === null) || sanitizedSvg === null;

  useEffect(() => {
    if (isUploading || !mediaProvider || !resolveAs) return;
    setImageLoad(null);
    let cancelled = false;
    const complete = (url: string | null) => {
      if (!cancelled) setResolution({ src, provider: mediaProvider, revision: mediaRevision, url });
    };
    void mediaProvider.resolveUrl(resolveAs).then(
      (resolved) =>
        complete(resolved && resolved !== src && resolved !== resolveAs ? resolved : null),
      () => complete(null),
    );
    return () => {
      cancelled = true;
    };
    // Re-resolve when the image editor writes back to the same path.
  }, [src, resolveAs, mediaProvider, mediaRevision, isUploading]);

  const playback = useAnimatedImage(resolveAs ?? src ?? '', resolvedSrc);
  const displaySrc = resolvedSrc ? playback.displaySrc || resolvedSrc : '';
  const loadFailed = imageLoad?.url === displaySrc && imageLoad.failed;
  const imageReady = !!displaySrc && imageLoad?.url === displaySrc && !imageLoad.failed;
  const failed = resolutionFailed || loadFailed;
  const state = isUploading ? 'uploading' : failed ? 'error' : imageReady ? 'ready' : 'loading';
  const label = alt || resolveAs?.split('/').pop() || 'Image';

  // The Edit affordance is only meaningful when:
  //  - the editor is editable (read-only previews skip it),
  //  - the path is relative (lives in the doc's container, so the editor
  //    can read+write it back),
  //  - a media provider is wired (the modal resolves the URL through it), and
  //  - the image is not animated: the editor saves one still frame back over
  //    the original path, which would silently destroy the animation, and
  //  - the image is not SVG, which the raster editor cannot save back.
  const canEdit =
    isEditable &&
    isRelative &&
    mediaProvider !== null &&
    !playback.animated &&
    !isSvg &&
    !isUploading &&
    !failed;
  const showAffordance = canEdit && (selected || hovered);
  // Resize handle is shown for any selected image in an editable view —
  // even non-relative ones (external URLs, data URIs) — so authors can
  // size remote pictures the same way as local ones.
  const canResize = isEditable && !isThumbnail && imageReady;
  const showResize = canResize && (selected || hovered);

  // Effective render width: live preview while dragging, otherwise the
  // persisted attr. Height is always derived from the natural aspect
  // ratio of the image element so authors can't accidentally squash it.
  const effectiveWidth = previewWidth ?? width;

  // Pointer Events, not mouse events: a finger dragging the grip never
  // produces mousedown/mousemove (phones synthesize those only for a tap),
  // so a mouse-only gesture could not start on a touch screen at all.
  const beginResize = (event: React.PointerEvent<HTMLSpanElement>) => {
    if (!canResize || !event.isPrimary || event.button !== 0) return;
    event.stopPropagation();
    // A mouse still needs its mousedown, which `blockMouseDown` cancels to
    // keep ProseMirror and the browser from starting a selection or a node
    // drag. Touch and pen have no such follow-up worth keeping.
    if (event.pointerType !== 'mouse') event.preventDefault();
    const imgEl = imgRef.current;
    if (!imgEl) return;
    const handle = event.currentTarget;
    const pointerId = event.pointerId;
    const startWidth = imgEl.getBoundingClientRect().width;
    const startX = event.clientX;
    // Cap at the image's natural width so dragging out doesn't upscale
    // past the source pixels (which just looks blurry).
    const maxWidth = imgEl.naturalWidth || Infinity;
    const minWidth = 24;
    const widthAt = (clientX: number) =>
      Math.round(Math.max(minWidth, Math.min(maxWidth, startWidth + (clientX - startX))));

    // Keep the moves coming to the grip even when the finger or mouse
    // leaves it. Synthetic or already-released pointers make this throw;
    // the window listeners below still see every move either way.
    try {
      handle.setPointerCapture(pointerId);
    } catch {
      // Nothing to capture — the window listeners carry the gesture.
    }

    const onMove = (e: PointerEvent) => {
      if (e.pointerId !== pointerId) return;
      setPreviewWidth(widthAt(e.clientX));
    };
    const onEnd = (e: PointerEvent) => {
      if (e.pointerId !== pointerId) return;
      window.removeEventListener('pointermove', onMove);
      window.removeEventListener('pointerup', onEnd);
      window.removeEventListener('pointercancel', onEnd);
      setPreviewWidth(null);
      // The system took the pointer (a scroll, a system gesture): it reports
      // no usable position, so the image keeps the size it had.
      if (e.type === 'pointercancel') return;
      const w = widthAt(e.clientX);
      const naturalW = imgEl.naturalWidth;
      const naturalH = imgEl.naturalHeight;
      const h = naturalW > 0 && naturalH > 0 ? Math.round((w * naturalH) / naturalW) : null;
      updateAttributes({ width: w, height: h });
    };
    window.addEventListener('pointermove', onMove);
    window.addEventListener('pointerup', onEnd);
    window.addEventListener('pointercancel', onEnd);
  };

  const blockMouseDown = (event: React.MouseEvent) => {
    if (!canResize) return;
    event.preventDefault();
    event.stopPropagation();
  };

  const resetSize = (event: React.MouseEvent) => {
    if (!canResize) return;
    event.preventDefault();
    event.stopPropagation();
    setPreviewWidth(null);
    updateAttributes({ width: null, height: null });
  };

  const baseStyle: React.CSSProperties = isThumbnail
    ? {
        maxWidth: '100px',
        maxHeight: '100px',
        width: 'auto',
        height: 'auto',
        objectFit: 'contain',
      }
    : effectiveWidth
      ? {
          width: `${effectiveWidth}px`,
          maxWidth: '100%',
          height: 'auto',
        }
      : { maxWidth: '100%', height: 'auto' };

  return (
    <NodeViewWrapper
      as="figure"
      // `data-drag-handle` tells ProseMirror that drags starting on this
      // wrapper are NODE moves (not OS-level image drags). Without it,
      // grabbing the inner `<img>` fires the browser's default image-drag
      // behaviour: the picture is packaged as a virtual file in
      // `dataTransfer.files`, the drop is treated as an external upload,
      // and the source node is never removed — producing a duplicate.
      // Combined with `draggable: true` in the node spec, this gives
      // ProseMirror's default dropHandler a real internal move which
      // preserves the `width`/`height` attrs and deletes the original.
      draggable
      data-drag-handle
      data-image-state={state}
      aria-busy={state === 'uploading' || state === 'loading'}
      style={{ margin: '0.5em 0', position: 'relative', display: 'inline-block', maxWidth: '100%' }}
      onMouseEnter={() => setHovered(true)}
      onMouseLeave={() => setHovered(false)}
    >
      {!imageReady && (
        <span
          className={
            isThumbnail
              ? 'squisq-image-placeholder squisq-image-placeholder--thumbnail'
              : 'squisq-image-placeholder'
          }
          data-error={failed ? 'true' : undefined}
          role={failed ? 'img' : 'status'}
          aria-label={failed ? 'Image unavailable: ' + label : undefined}
          contentEditable={false}
        >
          <svg
            width="24"
            height="24"
            viewBox="0 0 24 24"
            fill="none"
            stroke="currentColor"
            strokeWidth="1.5"
            strokeLinecap="round"
            strokeLinejoin="round"
            aria-hidden="true"
          >
            {failed ? (
              <>
                <rect x="3" y="3" width="18" height="18" rx="3" />
                <circle cx="8" cy="8" r="1.5" />
                <path d="m4 17 5-5 4 4 3-3 4 4M3 3l18 18" />
              </>
            ) : (
              <>
                <path d="M6 3h12M6 21h12M7 3v4c0 2 3 3 5 5-2 2-5 3-5 5v4M17 3v4c0 2-3 3-5 5 2 2 5 3 5 5v4" />
                <path d="M9 6h6M9 18h6" />
              </>
            )}
          </svg>
          <span className="squisq-image-placeholder__text">
            <span>
              {failed ? 'Image unavailable' : isUploading ? 'Adding image…' : 'Loading image…'}
            </span>
            <span className="squisq-image-placeholder__label">{label}</span>
          </span>
        </span>
      )}
      {displaySrc && !failed && (
        <img
          ref={imgRef}
          src={displaySrc}
          alt={alt || ''}
          title={title || undefined}
          className={isThumbnail ? 'squisq-image squisq-image--thumbnail' : 'squisq-image'}
          style={{ ...baseStyle, display: imageReady ? 'block' : 'none' }}
          aria-hidden={!imageReady}
          onLoad={() => setImageLoad({ url: displaySrc, failed: false })}
          onError={() => setImageLoad({ url: displaySrc, failed: true })}
          // Disable the inner `<img>`'s native HTML5 drag so the gesture is
          // captured by the wrapper's `data-drag-handle` instead. (Without
          // this the browser still emits its own dragstart on the image
          // and ProseMirror sees an external file drop.)
          draggable={false}
          onDragStart={(e) => e.preventDefault()}
          data-selected={selected ? 'true' : undefined}
        />
      )}
      {imageReady && <AnimatedImageControls playback={playback} imageRef={imgRef} />}
      {showAffordance && (
        <button
          type="button"
          className="squisq-image-edit-affordance"
          data-testid="image-edit-affordance"
          // Stop the click from re-selecting the ProseMirror node and from
          // bubbling to host handlers like file-drop overlays.
          onMouseDown={(e) => e.preventDefault()}
          onClick={(e) => {
            e.preventDefault();
            e.stopPropagation();
            openImageEdit(src);
          }}
          title="Edit image"
          aria-label={`Edit image ${alt || src}`}
        >
          <span aria-hidden="true" style={{ fontSize: '0.95em', lineHeight: 1 }}>
            ✎
          </span>
          <span>Edit</span>
        </button>
      )}
      {showResize && (
        <>
          <span
            className="squisq-image-resize-handle"
            data-testid="image-resize-handle"
            // The grip runs its own touch drag; a full-width picture puts it
            // inside the navigation sheet's edge zone, where a leftward drag
            // would otherwise open the outline instead of shrinking the image.
            data-squisq-touch-drag=""
            onPointerDown={beginResize}
            onMouseDown={blockMouseDown}
            // Double-click clears the persisted width/height so the image
            // returns to its natural rendered size.
            onDoubleClick={resetSize}
            title="Drag to resize · double-click to reset"
            aria-label="Resize image"
            role="separator"
          />
          {effectiveWidth != null && (
            <span className="squisq-image-resize-readout" aria-hidden="true">
              {Math.round(effectiveWidth)}px
            </span>
          )}
        </>
      )}
    </NodeViewWrapper>
  );
}

/**
 * Image extension with a custom React NodeView that resolves URLs
 * through the EditorContext's MediaProvider, plus author-controlled
 * width/height attributes for in-editor resizing.
 *
 * When `width` (and optionally `height`) is set, the markdown serializer
 * (`tiptapToMarkdown` in `tiptapBridge.ts`) emits an HTML `<img>` tag
 * rather than the `![alt](src)` shorthand so dimensions survive a
 * markdown ↔ WYSIWYG round-trip.
 */
export const ImageWithMediaProvider = Image.extend({
  // A drag is an internal move: see the NodeViewWrapper above and `handleDrop`.
  draggable: true,
  addAttributes() {
    const parent: Attributes = this.parent?.() ?? {};
    return {
      ...parent,
      src: {
        ...parent.src,
        parseHTML: (element) =>
          element.getAttribute('data-squisq-image-src') ?? element.getAttribute('src'),
      },
      width: {
        default: null,
        parseHTML: (element) => {
          const raw = element.getAttribute('width');
          if (!raw) return null;
          const n = parseInt(raw, 10);
          return Number.isFinite(n) && n > 0 ? n : null;
        },
        renderHTML: (attrs: { width?: number | null }) =>
          attrs.width ? { width: String(attrs.width) } : {},
      },
      height: {
        default: null,
        parseHTML: (element) => {
          const raw = element.getAttribute('height');
          if (!raw) return null;
          const n = parseInt(raw, 10);
          return Number.isFinite(n) && n > 0 ? n : null;
        },
        renderHTML: (attrs: { height?: number | null }) =>
          attrs.height ? { height: String(attrs.height) } : {},
      },
      // A linked image (`[![alt](src)](url)`, a README badge). This image is
      // a block node, which a link mark cannot wrap, so the parser lifts it
      // out of its `<a>` and the link was lost on every save. Keep the target
      // as an attribute the Markdown bridge writes back around the image.
      href: {
        default: null,
        parseHTML: (element) =>
          element.getAttribute('data-squisq-image-href') ??
          element.closest('a[href]')?.getAttribute('href') ??
          null,
        renderHTML: (attrs: { href?: string | null }) =>
          attrs.href ? { 'data-squisq-image-href': attrs.href } : {},
      },
      // An image that shares its line with the one before it: the space between.
      row: {
        default: null,
        parseHTML: (element) => element.getAttribute('data-squisq-image-row'),
        renderHTML: (attrs: { row?: string | null }) =>
          typeof attrs.row === 'string' ? { 'data-squisq-image-row': attrs.row } : {},
      },
      linkTitle: {
        default: null,
        parseHTML: (element) =>
          element.getAttribute('data-squisq-image-link-title') ??
          element.closest('a[href]')?.getAttribute('title') ??
          null,
        renderHTML: (attrs: { linkTitle?: string | null }) =>
          attrs.linkTitle ? { 'data-squisq-image-link-title': attrs.linkTitle } : {},
      },
    };
  },
  parseHTML() {
    return [
      {
        tag: this.options.allowBase64
          ? 'img[data-squisq-image-src]'
          : 'img[data-squisq-image-src]:not([data-squisq-image-src^="data:"])',
      },
      ...(this.parent?.() ?? []),
    ];
  },
  renderHTML({ HTMLAttributes }) {
    // Tiptap mounts its default DOM before React node views are attached, and
    // again during teardown. Keep workspace paths inert in that fallback and
    // in getHTML(); only the node view should load the provider-resolved URL.
    const { src, ...attributes } = mergeAttributes(this.options.HTMLAttributes, HTMLAttributes);
    return ['img', { ...attributes, 'data-squisq-image-src': src }];
  },
  addProseMirrorPlugins() {
    const serializer = DOMSerializer.fromSchema(this.editor.schema);
    return [
      ...(this.parent?.() ?? []),
      new Plugin({
        props: {
          // Clipboard HTML is consumed outside this editor. Keep ordinary
          // image attributes there so copying into other applications works.
          clipboardSerializer: new DOMSerializer(
            {
              ...serializer.nodes,
              image: (node) => {
                const { src, alt, title, width, height, href, linkTitle } = node.attrs;
                return [
                  'img',
                  mergeAttributes(this.options.HTMLAttributes, {
                    src,
                    alt,
                    title,
                    ...(width ? { width } : {}),
                    ...(height ? { height } : {}),
                    ...(href ? { 'data-squisq-image-href': href } : {}),
                    ...(linkTitle ? { 'data-squisq-image-link-title': linkTitle } : {}),
                  }),
                ];
              },
            },
            serializer.marks,
          ),
        },
      }),
    ];
  },
  addNodeView() {
    return ReactNodeViewRenderer(ImageComponent);
  },
});
