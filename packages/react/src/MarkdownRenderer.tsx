/**
 * MarkdownRenderer Component
 *
 * Converts a MarkdownBlockNode[] AST into React elements for rendering
 * markdown content as readable HTML: page sections, flashcards, running
 * headers and footers, and JSON rich-text values.
 *
 * A paragraph that is only a link to a YouTube/Vimeo/… page, or an HTML
 * block holding that provider's `<iframe>` embed code, renders as the
 * provider's player — see `findBlockVideoEmbed`.
 *
 * All elements use the `squisq-md-*` CSS class prefix for styling.
 */

import { Component, Fragment, useEffect, useMemo, useRef, useState } from 'react';
import type { CSSProperties, MouseEvent, ReactNode } from 'react';
import {
  ALERT_ICONS,
  ALERT_ICON_SIZE,
  TASK_BOX_LABEL,
  alertAccent,
  type Theme,
} from '@bendyline/squisq/schemas';
import type { FenceRendererMap } from '@bendyline/squisq/fence';
import { mayBeAnimatedImage } from '@bendyline/squisq/imageEdit';
import {
  DEFAULT_MARKDOWN_SAFETY_LIMITS,
  enclosedMarkdown,
  findBlockVideoEmbed,
  nestHtmlBlocks,
  parseHtmlToNodes,
  sanitizeHtmlNodes,
  mediaKindForUrl,
  readAlert,
  resolveReferenceNodes,
  sanitizeUrl,
  videoEmbedFromIframe,
  type BlockVideoEmbed,
  type HtmlPolicy,
  type HtmlElement,
  type HtmlNode,
  type MarkdownAlert,
  MarkdownBlockNode,
  MarkdownInlineNode,
  MarkdownListItem,
  MarkdownTableRow,
  MarkdownTableCell,
  withoutAccessorySectionNodes,
} from '@bendyline/squisq/markdown';
import { useMediaProvider, useMediaUrl } from './hooks/MediaContext';
import { useFenceRenderers } from './hooks/FenceRendererContext';
import { mediaEditValuesFromAttributes, parseMediaEdits } from '@bendyline/squisq/mediaEdit';
import { InlineVideoPlayer } from './InlineVideoPlayer.js';
import { InlineAudioPlayer } from './InlineAudioPlayer.js';
import { VideoEmbedFrame } from './VideoEmbedFrame.js';
import { AnimatedImageControls } from './animatedImage/AnimatedImageControls.js';
import { useAnimatedImage } from './animatedImage/useAnimatedImage.js';
import { MermaidDiagram } from './mermaid/MermaidDiagram.js';
import { SvgIslandImage } from './svgIsland/SvgIslandImage.js';
import { svgDataImageSrc } from './svgIsland/svgImageUrl.js';

// ── Props ──────────────────────────────────────────────────────────

export interface CodeBlockCopyContext {
  /** Authored fence language, when one was supplied. */
  language?: string;
}

/**
 * Host-owned clipboard adapter for fenced code blocks.
 *
 * The callback runs directly from the button's click handler so Electron
 * bridges and browser Clipboard APIs retain their user-gesture context.
 */
export type CodeBlockCopyHandler = (
  code: string,
  context: CodeBlockCopyContext,
) => void | Promise<void>;

/**
 * Host-owned link handling: `href` as the document has it, and the event of the
 * click, middle click or Enter. The browser follows the link unless the handler
 * calls `event.preventDefault()`.
 */
export type MarkdownLinkClickHandler = (href: string, event: MouseEvent<HTMLElement>) => void;

export interface MarkdownRendererProps {
  /**
   * Block-level AST nodes to render. A link or picture by reference
   * (`[text][id]`) finds its definition among them.
   */
  nodes: MarkdownBlockNode[];
  /** Optional CSS class for the wrapper element */
  className?: string;
  /**
   * Prefix for relative media paths when no media provider is in context.
   * Defaults to `'.'`, the page's own folder.
   */
  basePath?: string;
  /**
   * Raw HTML policy. Defaults to `sanitize`, which removes unsafe tags,
   * event handlers, and executable URL schemes before rendering.
   */
  htmlPolicy?: HtmlPolicy;
  /**
   * Extra URL schemes to allow on links (e.g. a host app's internal
   * navigation scheme it intercepts on click). Executable schemes are
   * never allowed regardless. See {@link SanitizeUrlOptions}.
   */
  linkSchemes?: readonly string[];
  /**
   * Called for every link that the person follows, Markdown or HTML. For a host
   * that opens links itself, such as an Electron window that must not navigate.
   */
  onLinkClick?: MarkdownLinkClickHandler;
  /**
   * A paragraph that is only a link to a YouTube/Vimeo/… page, and a
   * provider's `<iframe>`: `'player'` (default) shows the provider's player,
   * `'link'` a link to the page. For a host whose content policy or whose
   * readers' privacy leaves no room for a player.
   */
  videoEmbeds?: 'player' | 'link';
  /** Resolved Squisq theme inherited by embedded Mermaid diagrams. */
  theme?: Theme;
  /** Show a subtle Copy button on ordinary fenced code blocks (default: false). */
  showCodeCopyButton?: boolean;
  /**
   * Optional host clipboard adapter. When omitted, enabled copy buttons use
   * `navigator.clipboard.writeText`. Supply this for Electron, native shells,
   * or hosts with their own clipboard permission/error handling.
   */
  onCopyCode?: CodeBlockCopyHandler;
  /**
   * Host fence-renderer registry (`@bendyline/squisq/fence`): fenced code
   * blocks whose language is claimed render through the host's widget
   * instead of the default code block. Wins over the built-in mermaid
   * handling and over an ambient `FenceRendererContext`; a renderer that
   * throws falls back to the plain code block via an error boundary.
   */
  fenceRenderers?: FenceRendererMap;
}

/** Options threaded through the recursive renderers. */
interface RenderCtx {
  basePath: string;
  htmlPolicy: HtmlPolicy;
  linkSchemes?: readonly string[];
  videoEmbeds: 'player' | 'link';
  theme?: Theme;
  showCodeCopyButton?: boolean;
  onCopyCode?: CodeBlockCopyHandler;
  fenceRenderers?: FenceRendererMap;
  accessoryPaths?: ReadonlySet<string>;
  /**
   * Inside a list item, blockquote, or other container. A video link there
   * stays a link: only a top-level paragraph that is nothing but a link to a
   * video page renders as the player.
   */
  nested?: boolean;
  /** How many inline HTML elements stand around the node. */
  htmlDepth?: number;
}

function nestedCtx(ctx: RenderCtx): RenderCtx {
  return ctx.nested ? ctx : { ...ctx, nested: true };
}

type CodeCopyStatus = 'idle' | 'copying' | 'copied' | 'failed';

const CODE_COPY_LABELS: Record<CodeCopyStatus, string> = {
  idle: 'Copy',
  copying: 'Copying\u2026',
  copied: 'Copied',
  failed: 'Copy failed',
};

async function writeCodeToClipboard(
  code: string,
  language: string | undefined,
  onCopyCode: CodeBlockCopyHandler | undefined,
): Promise<void> {
  if (onCopyCode) {
    await onCopyCode(code, language === undefined ? {} : { language });
    return;
  }
  if (typeof navigator === 'undefined' || !navigator.clipboard?.writeText) {
    throw new Error('Clipboard access is unavailable in this host');
  }
  await navigator.clipboard.writeText(code);
}

function CodeBlock({
  value,
  language,
  ctx,
}: {
  value: string;
  language?: string | null;
  ctx: RenderCtx;
}) {
  const [status, setStatus] = useState<CodeCopyStatus>('idle');
  const resetTimer = useRef<ReturnType<typeof setTimeout>>();

  useEffect(
    () => () => {
      if (resetTimer.current !== undefined) clearTimeout(resetTimer.current);
    },
    [],
  );

  const pre = (
    <pre className="squisq-md-code-block">
      <code className={language ? `language-${language}` : undefined}>{value}</code>
    </pre>
  );

  if (!ctx.showCodeCopyButton) return pre;

  const handleCopy = async () => {
    if (status === 'copying') return;
    setStatus('copying');
    try {
      await writeCodeToClipboard(value, language ?? undefined, ctx.onCopyCode);
      setStatus('copied');
    } catch {
      setStatus('failed');
    }
    if (resetTimer.current !== undefined) clearTimeout(resetTimer.current);
    resetTimer.current = setTimeout(() => setStatus('idle'), 1600);
  };

  return (
    <div className="squisq-md-code-frame">
      {pre}
      <button
        type="button"
        className="squisq-md-code-copy"
        data-copy-state={status}
        disabled={status === 'copying'}
        onClick={() => void handleCopy()}
        aria-label="Copy code to clipboard"
      >
        {CODE_COPY_LABELS[status]}
      </button>
    </div>
  );
}

/**
 * Containment for host fence widgets: a renderer that throws during
 * render falls back to the plain code block, so one broken widget never
 * takes the whole document down. A new `source` is a new try.
 */
class FenceWidgetBoundary extends Component<
  { source: string; fallback: ReactNode; children: ReactNode },
  { source: string; failed: boolean }
> {
  state = { source: this.props.source, failed: false };

  static getDerivedStateFromError(): { failed: boolean } {
    return { failed: true };
  }

  static getDerivedStateFromProps(
    { source }: { source: string },
    state: { source: string; failed: boolean },
  ): { source: string; failed: boolean } | null {
    return source === state.source ? null : { source, failed: false };
  }

  override render(): ReactNode {
    return this.state.failed ? this.props.fallback : this.props.children;
  }
}

function HostFence({
  node,
  lang,
  ctx,
}: {
  node: Extract<MarkdownBlockNode, { type: 'code' }>;
  lang: string;
  ctx: RenderCtx;
}) {
  const renderer = ctx.fenceRenderers?.[lang];
  if (!renderer) return null;
  return (
    <div className={`squisq-md-fence-widget squisq-md-fence-widget-${lang}`} data-fence-lang={lang}>
      {
        renderer({
          lang,
          ...(node.meta != null ? { meta: node.meta } : {}),
          value: node.value,
          ...(ctx.theme ? { theme: ctx.theme } : {}),
          mode: 'read',
        }) as ReactNode
      }
    </div>
  );
}

// ── Inline Renderer ────────────────────────────────────────────────

/** An inline HTML element and what stands between its two tags. */
interface InlineHtmlPair {
  type: 'htmlPair';
  element: HtmlElement;
  children: InlineItem[];
}

type InlineItem = MarkdownInlineNode | InlineHtmlPair;

/**
 * Markdown gives each inline HTML tag a node of its own, so `<a href>text</a>`
 * arrives as three siblings. Match the tags up again; one with no partner
 * stays as it is. `depth` elements are open around `nodes`: the parser limits
 * the depth of Markdown, but not of tags in a row.
 */
function pairInlineHtml(nodes: InlineItem[], depth: number): InlineItem[] {
  if (!nodes.some((node) => node.type === 'htmlInline')) return nodes;
  const out: InlineItem[] = [];
  const open: { at: number; element: HtmlElement }[] = [];
  for (const node of nodes) {
    const closing = closingTagName(node);
    const match = closing
      ? open.map(({ element }) => element.tagName.toLowerCase()).lastIndexOf(closing)
      : -1;
    if (match >= 0) {
      const { at, element } = open[match]!;
      open.length = match;
      // HTML knows no link inside a link: the inner one stays, as in a browser.
      if (closing === 'a' && out.slice(at).some(holdsLink)) {
        out.push(node);
        continue;
      }
      const children = out.splice(at).slice(1);
      // The element keeps the tags inside it too: a clip's <source> is one.
      const tags = children.flatMap((child) => (child.type === 'htmlInline' ? htmlOf(child) : []));
      out.push({ type: 'htmlPair', element: { ...element, children: tags }, children });
      continue;
    }
    const element = openTagElement(node);
    if (element && depth + open.length < DEFAULT_MARKDOWN_SAFETY_LIMITS.maxDepth) {
      open.push({ at: out.length, element });
    }
    out.push(node);
  }
  return out;
}

function holdsLink(node: InlineItem): boolean {
  if (node.type === 'link') return true;
  if (node.type === 'htmlPair' && node.element.tagName === 'a') return true;
  return 'children' in node && node.children.some(holdsLink);
}

/** The element an inline tag opens, or null for a closing, void or complete one. */
function openTagElement(node: InlineItem): HtmlElement | null {
  if (node.type !== 'htmlInline') return null;
  const [element, ...rest] = htmlOf(node);
  if (element?.type !== 'htmlElement' || rest.length > 0) return null;
  if (element.selfClosing || element.children.length > 0) return null;
  // React accepts nothing but a string inside it.
  if (element.tagName === 'textarea') return null;
  return /^<[a-z]/i.test(node.rawHtml) && !/<\/|\/>$/.test(node.rawHtml) ? element : null;
}

/** The lowercase name in a closing inline tag; undefined for any other node. */
function closingTagName(node: InlineItem): string | undefined {
  if (node.type !== 'htmlInline') return undefined;
  return /^<\/([a-z][^\s/>]*)\s*>$/i.exec(node.rawHtml)?.[1]?.toLowerCase();
}

/** Inline HTML: marked as such, but with nothing between an element and those inside it. */
function wrapInlineHtml(key: string, depth: number, children: ReactNode): ReactNode {
  if (depth > 0) return <Fragment key={key}>{children}</Fragment>;
  return (
    <span key={key} className="squisq-md-html-inline">
      {children}
    </span>
  );
}

function renderInline(nodes: InlineItem[], keyPrefix: string, ctx: RenderCtx): React.ReactNode[] {
  const htmlDepth = ctx.htmlDepth ?? 0;
  const items = ctx.htmlPolicy === 'strip' ? nodes : pairInlineHtml(nodes, htmlDepth);
  return items.map((node, i) => {
    const key = `${keyPrefix}i${i}`;
    switch (node.type) {
      case 'text': {
        // Soft breaks (newlines without two trailing spaces) become \n in
        // text nodes. HTML collapses \n to whitespace, which loses the visual
        // line break the author wanted, so render <br> for each newline.
        if (!node.value.includes('\n')) {
          return <Fragment key={key}>{node.value}</Fragment>;
        }
        const parts = node.value.split('\n');
        return (
          <Fragment key={key}>
            {parts.map((part, j) => (
              <Fragment key={j}>
                {j > 0 && <br />}
                {part}
              </Fragment>
            ))}
          </Fragment>
        );
      }

      case 'emphasis':
        return (
          <em key={key} className="squisq-md-em">
            {renderInline(node.children, key, ctx)}
          </em>
        );

      case 'strong':
        return (
          <strong key={key} className="squisq-md-strong">
            {renderInline(node.children, key, ctx)}
          </strong>
        );

      case 'delete':
        return (
          <del key={key} className="squisq-md-del">
            {renderInline(node.children, key, ctx)}
          </del>
        );

      case 'superscript':
        return (
          <sup key={key} className="squisq-md-sup">
            {renderInline(node.children, key, ctx)}
          </sup>
        );

      case 'subscript':
        return (
          <sub key={key} className="squisq-md-sub">
            {renderInline(node.children, key, ctx)}
          </sub>
        );

      case 'inlineCode':
        return (
          <code key={key} className="squisq-md-inline-code">
            {node.value}
          </code>
        );

      case 'link': {
        if (ctx.accessoryPaths?.has(node.url)) {
          return (
            <span
              key={key}
              className="squisq-md-attachment"
              data-attachment-path={node.url}
              title={node.title ?? `Attachment: ${node.url}`}
            >
              <i className="fa-solid fa-paperclip" aria-hidden="true" />
              <span className="squisq-md-attachment-label">
                {renderInline(node.children, key, ctx)}
              </span>
            </span>
          );
        }
        const href = sanitizeUrl(node.url, 'link', { extraLinkSchemes: ctx.linkSchemes });
        if (!href) {
          return (
            <span key={key} className="squisq-md-link squisq-md-link--blocked">
              {renderInline(node.children, key, ctx)}
            </span>
          );
        }
        return (
          <a
            key={key}
            className="squisq-md-link"
            href={href}
            title={node.title ?? undefined}
            target="_blank"
            rel="noopener noreferrer"
          >
            {renderInline(node.children, key, ctx)}
          </a>
        );
      }

      case 'image': {
        // Image syntax is markdown's only embed, so `![A bell](bell.mp3)`
        // and `![A clip](clip.mp4)` play inline instead of drawing a broken
        // picture. The alt text names the player for assistive technology.
        const kind = mediaKindForUrl(node.url);
        if (kind) {
          const src = sanitizeUrl(node.url, 'media');
          if (!src) return null;
          const label = node.alt || node.title || undefined;
          return kind === 'video' ? (
            <InlineVideoPlayer key={key} src={src} basePath={ctx.basePath} label={label} />
          ) : (
            <InlineAudioPlayer key={key} src={src} basePath={ctx.basePath} label={label} />
          );
        }
        return (
          <MdImage
            key={key}
            basePath={ctx.basePath}
            src={node.url}
            alt={node.alt ?? ''}
            title={node.title ?? undefined}
            width={node.width}
            height={node.height}
          />
        );
      }

      case 'break':
        return <br key={key} />;

      case 'inlineMath':
        return (
          <code key={key} className="squisq-md-inline-math">
            {node.value}
          </code>
        );

      case 'inlineIcon':
        return (
          <i
            key={key}
            className={`fa-${node.family} fa-${node.name}`}
            data-icon={node.token}
            aria-hidden="true"
          />
        );

      case 'htmlInline':
        if (ctx.htmlPolicy === 'strip') return null;
        // Reconstruct every subtree as React. Besides routing media through
        // MediaContext, this keeps event-handler attributes and unsafe URLs
        // out of the DOM even when the caller selected `trusted` structure.
        return wrapInlineHtml(
          key,
          htmlDepth,
          renderHtmlNodes(resolveHtmlNodes(htmlOf(node), ctx), `${key}h`, ctx),
        );

      case 'htmlPair': {
        const inner = renderInline(node.children, key, { ...ctx, htmlDepth: htmlDepth + 1 });
        // For a tag that may not be drawn the policy returns what is inside it.
        const [element] = resolveHtmlNodes([node.element], ctx);
        const drawn =
          element?.type === 'htmlElement' && element.tagName === node.element.tagName
            ? renderHtmlElement(element, `${key}h`, ctx, inner)
            : null;
        return wrapInlineHtml(key, htmlDepth, drawn ?? inner);
      }

      case 'footnoteReference':
        return (
          <sup key={key} className="squisq-md-footnote-ref">
            <a href={`#fn-${node.identifier}`}>[{node.label ?? node.identifier}]</a>
          </sup>
        );

      case 'linkReference':
        // No definition among the nodes, or `resolveReferenceNodes` had made it a link.
        return (
          <span key={key} className="squisq-md-link-ref">
            {renderInline(node.children, key, ctx)}
          </span>
        );

      case 'imageReference':
        return (
          <span key={key} className="squisq-md-image-ref">
            [{node.alt ?? node.identifier}]
          </span>
        );

      case 'textDirective':
        return (
          <span key={key} className="squisq-md-text-directive" data-directive={node.name}>
            {renderInline(node.children, key, ctx)}
          </span>
        );

      case 'mention':
        return (
          <span
            key={key}
            className="squisq-md-mention mention"
            data-mention="true"
            data-kind={node.targetKind}
            data-id={node.targetId}
            data-label={node.displayName}
          >
            @{node.displayName}
          </span>
        );

      default:
        return null;
    }
  });
}

// ── Block Renderer ─────────────────────────────────────────────────

function renderBlock(node: MarkdownBlockNode, key: string, ctx: RenderCtx): React.ReactNode {
  switch (node.type) {
    case 'paragraph': {
      const video = ctx.nested || ctx.videoEmbeds === 'link' ? null : findBlockVideoEmbed(node);
      if (video) return <VideoEmbedFrame key={key} embed={video.embed} title={video.title} />;
      return (
        <p key={key} className="squisq-md-p">
          {renderInline(node.children, key, ctx)}
        </p>
      );
    }

    case 'heading': {
      const Tag = `h${node.depth}` as 'h1' | 'h2' | 'h3' | 'h4' | 'h5' | 'h6';
      return (
        <Tag
          key={key}
          id={node.attributes?.id}
          className={`squisq-md-heading squisq-md-h${node.depth}`}
        >
          {renderInline(node.children, key, ctx)}
        </Tag>
      );
    }

    case 'blockquote': {
      const alert = readAlert(node);
      if (alert) return renderAlert(alert, key, ctx);
      return (
        <blockquote key={key} className="squisq-md-blockquote">
          {renderBlocks(node.children, key, nestedCtx(ctx))}
        </blockquote>
      );
    }

    case 'list':
      if (node.ordered) {
        return (
          <ol key={key} className="squisq-md-list squisq-md-ol" start={node.start ?? undefined}>
            {node.children.map((item, i) => renderListItem(item, `${key}li${i}`, ctx))}
          </ol>
        );
      }
      return (
        <ul key={key} className="squisq-md-list squisq-md-ul">
          {node.children.map((item, i) => renderListItem(item, `${key}li${i}`, ctx))}
        </ul>
      );

    case 'code': {
      const fenceLang = node.lang?.trim().toLowerCase();
      // Host-registered renderers win over the built-in mermaid handling —
      // that's the point of registering. A throwing renderer degrades to
      // the plain code block via the boundary.
      if (fenceLang && ctx.fenceRenderers?.[fenceLang]) {
        return (
          <FenceWidgetBoundary
            key={key}
            source={`${fenceLang} ${node.meta ?? ''}\n${node.value}`}
            fallback={<CodeBlock value={node.value} language={node.lang} ctx={ctx} />}
          >
            <HostFence node={node} lang={fenceLang} ctx={ctx} />
          </FenceWidgetBoundary>
        );
      }
      if (fenceLang === 'mermaid') {
        return (
          <MermaidDiagram
            key={key}
            source={node.value}
            className="squisq-md-mermaid"
            ariaLabel="Mermaid diagram"
            theme={ctx.theme}
          />
        );
      }
      if (fenceLang === 'svg') {
        return (
          <SvgIslandImage
            key={key}
            source={node.value}
            fallback={<CodeBlock value={node.value} language={node.lang} ctx={ctx} />}
          />
        );
      }
      return <CodeBlock key={key} value={node.value} language={node.lang} ctx={ctx} />;
    }

    case 'thematicBreak':
      return <hr key={key} className="squisq-md-hr" />;

    case 'table':
      return renderTable(node.children, node.align, key, ctx);

    case 'htmlBlock': {
      if (ctx.htmlPolicy === 'strip') return null;
      // Pasted provider embed code: the same player a link paragraph gets,
      // not the snippet's fixed-size iframe and wrapper divs.
      const video = findBlockVideoEmbed(node);
      if (video && ctx.videoEmbeds === 'link') {
        return (
          <p key={key} className="squisq-md-p">
            {videoLink(video, key)}
          </p>
        );
      }
      if (video) return <VideoEmbedFrame key={key} embed={video.embed} title={video.title} />;
      // The structural walker is deliberately the only rendering path: raw
      // HTML strings never bypass the tag, attribute, and URL policy below.
      return (
        <div key={key} className="squisq-md-html-block">
          {renderHtmlNodes(resolveHtmlNodes(htmlOf(node), ctx), `${key}h`, ctx)}
        </div>
      );
    }

    case 'math':
      return (
        <pre key={key} className="squisq-md-math-block">
          <code>{node.value}</code>
        </pre>
      );

    case 'definition':
      // Link definitions aren't rendered visually
      return null;

    case 'footnoteDefinition':
      return (
        <div key={key} className="squisq-md-footnote-def" id={`fn-${node.identifier}`}>
          <sup>{node.label ?? node.identifier}</sup>
          {renderBlocks(node.children, key, nestedCtx(ctx))}
        </div>
      );

    case 'containerDirective': {
      const alert = readAlert(node);
      if (alert) return renderAlert(alert, key, ctx);
      return (
        <div
          key={key}
          className={`squisq-md-directive squisq-md-directive-${node.name}`}
          data-directive={node.name}
        >
          {node.label && <div className="squisq-md-directive-label">{node.label}</div>}
          {renderBlocks(node.children, key, nestedCtx(ctx))}
        </div>
      );
    }

    case 'leafDirective':
      return (
        <div
          key={key}
          className={`squisq-md-directive squisq-md-directive-${node.name}`}
          data-directive={node.name}
        >
          {renderInline(node.children, key, ctx)}
        </div>
      );

    case 'definitionList':
      return (
        <dl key={key} className="squisq-md-dl">
          {node.children.map((child, i) => {
            if (child.type === 'definitionTerm') {
              return (
                <dt key={`${key}dt${i}`} className="squisq-md-dt">
                  {renderInline(child.children, `${key}dt${i}`, ctx)}
                </dt>
              );
            }
            return (
              <dd key={`${key}dd${i}`} className="squisq-md-dd">
                {renderBlocks(child.children, `${key}dd${i}`, nestedCtx(ctx))}
              </dd>
            );
          })}
        </dl>
      );

    default:
      return null;
  }
}

/** A provider's player as a link to the page that the player is from. */
function videoLink(
  { embed, title }: Pick<BlockVideoEmbed, 'embed' | 'title'>,
  key: string,
): ReactNode {
  return (
    <a
      key={key}
      className="squisq-md-link"
      href={embed.watchUrl}
      target="_blank"
      rel="noopener noreferrer"
    >
      {title ?? embed.watchUrl}
    </a>
  );
}

/** An alert: its icon and title in its colour, over what it says. */
function renderAlert(alert: MarkdownAlert, key: string, ctx: RenderCtx): ReactNode {
  const { shape, mark } = ALERT_ICONS[alert.kind];
  // The theme's own blue, green or red; the stylesheet has a standard one.
  const style = ctx.theme
    ? ({ '--squisq-alert-color': alertAccent(ctx.theme, alert.kind) } as CSSProperties)
    : undefined;
  return (
    <div
      key={key}
      className={`squisq-md-alert squisq-md-alert-${alert.kind}`}
      role="note"
      style={style}
    >
      <p className="squisq-md-alert-title">
        <svg
          className="squisq-md-alert-icon"
          viewBox={`0 0 ${ALERT_ICON_SIZE} ${ALERT_ICON_SIZE}`}
          width="1.15em"
          height="1.15em"
          aria-hidden="true"
          focusable="false"
        >
          <path fill="currentColor" fillRule="evenodd" d={`${shape}${mark}`} />
        </svg>
        {alert.title}
      </p>
      {renderBlocks(alert.children, key, nestedCtx(ctx))}
    </div>
  );
}

function renderListItem(item: MarkdownListItem, key: string, ctx: RenderCtx): React.ReactNode {
  const isTask = item.checked !== null && item.checked !== undefined;
  return (
    <li key={key} className={`squisq-md-li${isTask ? ' squisq-md-task' : ''}`}>
      {isTask && (
        <input
          type="checkbox"
          checked={!!item.checked}
          readOnly
          aria-label={TASK_BOX_LABEL}
          className="squisq-md-checkbox"
        />
      )}
      {renderBlocks(item.children, key, nestedCtx(ctx))}
    </li>
  );
}

function renderTable(
  rows: MarkdownTableRow[],
  align: (('left' | 'right' | 'center') | null)[] | undefined,
  key: string,
  ctx: RenderCtx,
): React.ReactNode {
  const [headerRow, ...bodyRows] = rows;
  return (
    <table key={key} className="squisq-md-table">
      {headerRow && (
        <thead>
          <tr>
            {headerRow.children.map((cell: MarkdownTableCell, ci: number) => (
              <th
                key={`${key}th${ci}`}
                className="squisq-md-th"
                style={align?.[ci] ? { textAlign: align[ci]! } : undefined}
              >
                {renderInline(cell.children, `${key}th${ci}`, ctx)}
              </th>
            ))}
          </tr>
        </thead>
      )}
      {bodyRows.length > 0 && (
        <tbody>
          {bodyRows.map((row, ri) => (
            <tr key={`${key}tr${ri}`}>
              {row.children.map((cell: MarkdownTableCell, ci: number) => (
                <td
                  key={`${key}td${ri}-${ci}`}
                  className="squisq-md-td"
                  style={align?.[ci] ? { textAlign: align[ci]! } : undefined}
                >
                  {renderInline(cell.children, `${key}td${ri}-${ci}`, ctx)}
                </td>
              ))}
            </tr>
          ))}
        </tbody>
      )}
    </table>
  );
}

function renderBlocks(
  nodes: MarkdownBlockNode[],
  keyPrefix: string,
  ctx: RenderCtx,
): React.ReactNode[] {
  // Without its HTML elements, the Markdown inside them stands on its own.
  const blocks = ctx.htmlPolicy === 'strip' ? nodes : nestHtmlBlocks(nodes);
  return blocks.map((node, i) => renderBlock(node, `${keyPrefix}b${i}`, ctx));
}

// ── Image with MediaProvider resolution ───────────────────────────

/**
 * Renders an <img> that resolves its src through the MediaProvider when
 * available. A format that can animate (GIF, WebP, APNG) gets a positioned
 * wrapper so an animated one can carry play/pause controls; everything else
 * is a bare <img>.
 */
function MdImage({
  basePath,
  src,
  alt,
  title,
  width,
  height,
}: {
  basePath: string;
  src: string;
  alt: string;
  title?: string;
  /** The size a resized image was given in the editor, in CSS pixels. */
  width?: number;
  height?: number;
}) {
  const safeSrc = sanitizeUrl(src, 'media') ?? svgDataImageSrc(src);
  const resolved = useMediaUrl(safeSrc ?? '', basePath);
  const imageRef = useRef<HTMLImageElement>(null);
  const playback = useAnimatedImage(safeSrc ?? '', resolved);
  if (!safeSrc) return null;
  if (!mayBeAnimatedImage(safeSrc)) {
    return (
      <img
        className="squisq-md-image"
        src={resolved}
        alt={alt}
        title={title}
        width={width}
        height={height}
      />
    );
  }
  return (
    <span
      className="squisq-animated-image"
      data-animated={playback.animated ? 'true' : undefined}
      style={{ position: 'relative', display: 'inline-block', maxWidth: '100%' }}
    >
      <img
        ref={imageRef}
        className="squisq-md-image"
        src={playback.displaySrc}
        alt={alt}
        title={title}
        width={width}
        height={height}
        // Block inside the wrapper so no baseline gap stretches the paused still.
        style={{ display: 'block', maxWidth: '100%' }}
      />
      <AnimatedImageControls playback={playback} imageRef={imageRef} />
    </span>
  );
}

/**
 * An `<img>` written as HTML: its file comes from where a Markdown picture's
 * does, and its other attributes stay as written.
 */
function HtmlImage({
  basePath,
  src,
  attrs,
}: {
  basePath: string;
  src: string;
  attrs: Record<string, unknown>;
}) {
  const safeSrc = sanitizeUrl(src, 'media') ?? svgDataImageSrc(src);
  const resolved = useMediaUrl(safeSrc ?? '', basePath);
  return <img {...attrs} src={(safeSrc && resolved) || undefined} />;
}

// ── Raw-HTML walker (intercepts <img>/<video>/<audio>) ───────────

/** A raw-HTML node's elements, also when it was parsed with `parseHtml: false`. */
function htmlOf(node: { rawHtml: string; htmlChildren: HtmlNode[] }): HtmlNode[] {
  return node.htmlChildren.length > 0 ? node.htmlChildren : parseHtmlToNodes(node.rawHtml);
}

/** Apply the caller's structural HTML policy before React reconstruction. */
function resolveHtmlNodes(nodes: HtmlNode[], ctx: RenderCtx): HtmlNode[] {
  if (ctx.htmlPolicy === 'strip') return [];
  if (ctx.htmlPolicy === 'trusted') return nodes;
  return sanitizeHtmlNodes(nodes, { extraLinkSchemes: ctx.linkSchemes });
}

/**
 * Tags that can escape their container and affect the whole host
 * document — global styling, script execution, external/resource loads,
 * or framing. Markdown content is frequently untrusted (LLM output,
 * pasted snippets), and these tags have no business mutating the page
 * they're embedded in, so they are *always* dropped — even under the
 * `'trusted'` policy. "Trusted" means "render this HTML's structure
 * verbatim," not "let it restyle or script the host." A stray `<style>`
 * applies document-wide (CSS has no per-element scoping outside shadow
 * DOM / iframes), which is exactly how an embedded game's `<style>`
 * leaked onto the surrounding app chrome.
 *
 * `iframe` has one exception, checked before this list: a hosted-video
 * player whose `src` resolves to a supported provider renders as
 * `VideoEmbedFrame`, which rebuilds the src from the validated video id.
 */
const DANGEROUS_HTML_TAGS = new Set([
  'base',
  'embed',
  'iframe',
  'link',
  'meta',
  'object',
  'script',
  'style',
  'title',
]);

/** A pragmatic shortlist of HTML attributes the raw-HTML walker
 *  passes through to React when reconstructing a non-media element.
 *  Anything outside this list is silently dropped. */
const PASSTHROUGH_ATTRS: Record<string, string> = {
  // common
  class: 'className',
  id: 'id',
  title: 'title',
  style: 'style',
  // images (<video> and <audio> become players before this table is read)
  width: 'width',
  height: 'height',
  src: 'src',
  alt: 'alt',
  loading: 'loading',
  decoding: 'decoding',
  // anchor
  href: 'href',
  target: 'target',
  rel: 'rel',
};

/** Attributes passed through on their own elements only. */
const TAG_ATTRS: Record<string, Record<string, string>> = {
  col: { span: 'span' },
  colgroup: { span: 'span' },
  li: { value: 'value' },
  ol: { start: 'start', type: 'type' },
  td: { colspan: 'colSpan', rowspan: 'rowSpan', align: 'align' },
  th: { colspan: 'colSpan', rowspan: 'rowSpan', align: 'align', scope: 'scope' },
};

/** Link targets that reuse an existing browsing context, so carry no
 *  `window.opener` exposure and need no `rel="noopener"`. An empty target is
 *  equivalent to `_self`. */
const RE_USED_TARGETS = new Set(['', '_self', '_parent', '_top']);

function reactPropsFromAttrs(
  tagName: string,
  attrs: Record<string, string>,
  ctx: RenderCtx,
): Record<string, unknown> {
  const out: Record<string, unknown> = {};
  for (const [name, value] of Object.entries(attrs)) {
    const propName = PASSTHROUGH_ATTRS[name] ?? TAG_ATTRS[tagName]?.[name];
    if (!propName) continue;
    if (propName === 'style') {
      // We can't safely parse arbitrary `style="..."` strings without
      // an HTML parser; preserve as a data attribute so authors can
      // see it survived round-trip without crashing React.
      out['data-style'] = value;
      continue;
    }
    if (propName === 'href') {
      const href = sanitizeUrl(value, 'link', { extraLinkSchemes: ctx.linkSchemes });
      if (href) out.href = href;
      continue;
    }
    if (propName === 'src') {
      const src = sanitizeUrl(value, 'media');
      if (src) out.src = src;
      continue;
    }
    out[propName] = value;
  }

  // A target that opens a NEW browsing context (`_blank`, or any named frame
  // that does not yet exist) hands the destination a live `window.opener`
  // handle to this page unless `noopener` is set — the classic
  // reverse-tabnabbing vector. Markdown-native links hardcode
  // `rel="noopener noreferrer"`; authored raw HTML must not be able to opt out.
  // `_self`/`_parent`/`_top` reuse an existing context and are unaffected.
  // Only `noopener` is forced: `noreferrer` is a privacy choice that stays the
  // author's, and an explicit `opener` token is dropped as it contradicts.
  if (typeof out.target === 'string' && !RE_USED_TARGETS.has(out.target.toLowerCase())) {
    const rel = typeof out.rel === 'string' ? out.rel : '';
    const tokens = rel.split(/\s+/).filter((t) => t && t.toLowerCase() !== 'opener');
    if (!tokens.some((t) => t.toLowerCase() === 'noopener')) tokens.push('noopener');
    out.rel = tokens.join(' ');
  }

  return out;
}

/** What a `<video>` or `<audio>` plays: its own `src`, else its first `<source>`. */
function mediaElementSrc(el: HtmlElement): string {
  const sources = el.children.flatMap((child) =>
    child.type === 'htmlElement' && child.tagName.toLowerCase() === 'source'
      ? [child.attributes.src]
      : [],
  );
  return (
    [el.attributes.src, ...sources].map((src) => sanitizeUrl(src, 'media')).find(Boolean) ?? ''
  );
}

/** @param inner - Drawn in place of the element's children. */
function renderHtmlElement(
  el: HtmlElement,
  key: string,
  ctx: RenderCtx,
  inner?: ReactNode,
): React.ReactNode {
  const tagName = el.tagName.toLowerCase();
  if (tagName === 'iframe') {
    const video = videoEmbedFromIframe(el);
    if (video && ctx.videoEmbeds === 'link') return videoLink(video, key);
    return video ? (
      <VideoEmbedFrame key={key} embed={video.embed} title={video.title} inline />
    ) : null;
  }
  // Never reconstruct a host-affecting element (e.g. a <style> that would
  // leak globally), whatever the policy.
  if (DANGEROUS_HTML_TAGS.has(tagName)) return null;
  if (tagName === 'video') {
    const src = mediaElementSrc(el);
    const poster = sanitizeUrl(el.attributes.poster ?? '', 'media') ?? undefined;
    return (
      <InlineVideoPlayer
        key={key}
        src={src}
        basePath={ctx.basePath}
        edits={parseMediaEdits(mediaEditValuesFromAttributes('video', el.attributes))}
        width={el.attributes.width}
        height={el.attributes.height}
        poster={poster}
        // The `controls` attribute is a boolean — present means true,
        // even if its value is an empty string.
        controls={'controls' in el.attributes}
        muted={'muted' in el.attributes}
        loop={'loop' in el.attributes}
        preload={
          el.attributes.preload === 'none' ||
          el.attributes.preload === 'metadata' ||
          el.attributes.preload === 'auto'
            ? el.attributes.preload
            : undefined
        }
      />
    );
  }
  if (tagName === 'audio') {
    const src = mediaElementSrc(el);
    return (
      <InlineAudioPlayer
        key={key}
        src={src}
        basePath={ctx.basePath}
        edits={parseMediaEdits(mediaEditValuesFromAttributes('audio', el.attributes))}
        controls={'controls' in el.attributes}
        muted={'muted' in el.attributes}
        loop={'loop' in el.attributes}
        preload={
          el.attributes.preload === 'none' ||
          el.attributes.preload === 'metadata' ||
          el.attributes.preload === 'auto'
            ? el.attributes.preload
            : undefined
        }
      />
    );
  }

  const props = reactPropsFromAttrs(tagName, el.attributes, ctx);
  if (tagName === 'img') {
    return (
      <HtmlImage key={key} basePath={ctx.basePath} src={el.attributes.src ?? ''} attrs={props} />
    );
  }
  const Tag = tagName as keyof JSX.IntrinsicElements;
  if (el.selfClosing) {
    return <Tag key={key} {...props} />;
  }
  return (
    <Tag key={key} {...props}>
      {inner ?? renderHtmlNodes(el.children, `${key}c`, ctx)}
    </Tag>
  );
}

function renderHtmlNodes(nodes: HtmlNode[], keyPrefix: string, ctx: RenderCtx): React.ReactNode[] {
  return nodes.map((node, i) => {
    const key = `${keyPrefix}${i}`;
    switch (node.type) {
      case 'htmlElement':
        return renderHtmlElement(node, key, ctx);
      case 'htmlText': {
        const blocks = enclosedMarkdown(node);
        return (
          <Fragment key={key}>{blocks ? renderBlocks(blocks, key, ctx) : node.value}</Fragment>
        );
      }
      case 'htmlComment':
        // Comments don't render in React; ignore.
        return null;
      default:
        return null;
    }
  });
}

/**
 * Shared empty accessory set. Clearing through `clearAccessoryPaths` keeps the
 * identity stable, so a renderer with no media provider settles in ONE render
 * pass instead of always re-rendering once on mount — which matters because
 * host fence renderers are invoked during render.
 */
const NO_ACCESSORY_PATHS: ReadonlySet<string> = new Set<string>();

const clearAccessoryPaths = (prev: ReadonlySet<string>): ReadonlySet<string> =>
  prev.size === 0 ? prev : NO_ACCESSORY_PATHS;

// ── Main Component ─────────────────────────────────────────────────

/**
 * Renders MarkdownBlockNode[] AST as React HTML elements.
 *
 * @example
 * ```tsx
 * <MarkdownRenderer nodes={block.contents} />
 * ```
 */
export function MarkdownRenderer({
  nodes,
  className,
  basePath = '.',
  htmlPolicy = 'sanitize',
  linkSchemes,
  onLinkClick,
  videoEmbeds = 'player',
  theme,
  showCodeCopyButton = false,
  onCopyCode,
  fenceRenderers,
}: MarkdownRendererProps) {
  // Ambient registry fallback: the explicit prop always wins (pass `{}`
  // to opt a surface out under a provider).
  const ambientFenceRenderers = useFenceRenderers();
  const mediaProvider = useMediaProvider();
  const [accessoryPaths, setAccessoryPaths] = useState<ReadonlySet<string>>(NO_ACCESSORY_PATHS);
  useEffect(() => {
    if (!mediaProvider) {
      setAccessoryPaths(clearAccessoryPaths);
      return;
    }

    let cancelled = false;
    mediaProvider.listMedia().then(
      (entries) => {
        if (!cancelled) setAccessoryPaths(new Set(entries.map((entry) => entry.name)));
      },
      () => {
        if (!cancelled) setAccessoryPaths(clearAccessoryPaths);
      },
    );
    return () => {
      cancelled = true;
    };
  }, [mediaProvider]);
  // Accessory sections (slide summaries) are side information, never content.
  const shown = useMemo(
    () => nodes && resolveReferenceNodes(withoutAccessorySectionNodes(nodes)),
    [nodes],
  );
  if (!shown || shown.length === 0) return null;

  // Enter on a link is a click on it, and the middle button comes as `auxclick`.
  const followLink = (event: MouseEvent<HTMLElement>) => {
    const link = event.target instanceof Element ? event.target.closest('a[href]') : null;
    if (!link || event.button > 1 || event.defaultPrevented) return;
    onLinkClick?.(link.getAttribute('href') ?? '', event);
  };

  return (
    <div
      className={`squisq-md ${className || ''}`}
      {...(onLinkClick ? { onClick: followLink, onAuxClick: followLink } : {})}
    >
      {renderBlocks(shown, '', {
        basePath,
        htmlPolicy,
        linkSchemes,
        videoEmbeds,
        theme,
        showCodeCopyButton,
        onCopyCode,
        accessoryPaths,
        fenceRenderers: fenceRenderers ?? ambientFenceRenderers ?? undefined,
      })}
    </div>
  );
}
