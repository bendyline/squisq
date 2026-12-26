/**
 * Page section components — one variable-height HTML/CSS layout per
 * `PageSectionKind`. All styling flows through the structural
 * `PAGE_BASE_CSS` (core `doc/pageCss.ts`) + the `--squisq-page-*` custom
 * properties and token data-attributes set by `LinearDocView`, so a theme
 * changes the design without touching these components.
 */

import { useEffect, useRef, type CSSProperties, type ReactNode, type RefObject } from 'react';
import { TASK_BOX_LABEL, type Block } from '@bendyline/squisq/schemas';
import type { PageMedia, PageSection } from '@bendyline/squisq/doc';
import { parseVideoEmbedUrl, sanitizeUrl } from '@bendyline/squisq/markdown';
import { MarkdownRenderer } from '../MarkdownRenderer';
import { InlineVideoPlayer } from '../InlineVideoPlayer';
import { VideoEmbedFrame } from '../VideoEmbedFrame';
import { useMediaUrl } from '../hooks/MediaContext';
import { svgDataImageSrc } from '../svgIsland/svgImageUrl';
import { usePageView } from './PageViewContext';

// ── Shared bits ────────────────────────────────────────────────────

export interface SectionProps {
  section: PageSection;
  /** Source block (prose headings/bodies render its markdown nodes). */
  block?: Block;
}

/** A section's title and the line that introduces it, when it has one. */
function SectionTitle({ section, className }: { section: PageSection; className: string }) {
  const { title, subtitle } = section.slots;
  return (
    <>
      {title && <h2 className={`squisq-page-section-title ${className}`}>{title}</h2>}
      {subtitle && <p className="squisq-page-section-lead">{subtitle}</p>}
    </>
  );
}

/** Media-resolved, lazy `<img>` for section media slots. */
function PageImg({
  media,
  eager,
}: {
  media: Extract<PageMedia, { type: 'image' }>;
  eager?: boolean;
}) {
  const { basePath } = usePageView();
  const safeSrc = sanitizeUrl(media.src, 'media') ?? svgDataImageSrc(media.src);
  const resolved = useMediaUrl(safeSrc ?? '', basePath);
  if (!safeSrc) return null;
  return (
    <img
      src={resolved}
      alt={media.alt}
      // As a block it fills its frame, with no text line's gap below it.
      style={{ display: 'block' }}
      loading={eager ? 'eager' : 'lazy'}
      decoding="async"
      width={media.width}
      height={media.height}
    />
  );
}

/** Closer than this to a clip's in-point counts as being there. */
const CLIP_START_TOLERANCE_SECONDS = 0.1;

/** Whether the file reaches past `time`, and its server lets the browser move there. */
function canSeekTo({ seekable }: HTMLVideoElement, time: number): boolean {
  for (let i = 0; i < seekable.length; i++) {
    if (seekable.start(i) <= time && time < seekable.end(i)) return true;
  }
  return false;
}

/**
 * Holds the video inside `host` to its clip: it starts at the in-point and, at
 * the out-point, stops or (`loop`) starts over. An in-point that cannot be
 * reached is left out: asking for it again and again would stop the video.
 */
function useClipRange(
  host: RefObject<HTMLElement>,
  media: PageMedia | undefined,
  loop: boolean,
): void {
  const clip = media?.type === 'video' ? media : undefined;
  const start = Math.max(0, clip?.clipStart ?? 0);
  const end = clip?.clipEnd !== undefined && clip.clipEnd > start ? clip.clipEnd : Infinity;
  useEffect(() => {
    const element = host.current;
    if (!element || (start === 0 && end === Infinity)) return;
    const hold = (event: Event) => {
      const video = event.target;
      if (!(video instanceof HTMLVideoElement)) return;
      const ended = video.currentTime >= end;
      const from = canSeekTo(video, start) ? start : 0;
      if (ended && !loop && event.type === 'timeupdate') {
        if (!video.paused) video.pause();
      } else if (ended || video.currentTime < from - CLIP_START_TOLERANCE_SECONDS) {
        video.currentTime = from;
      }
    };
    // Media events don't bubble, but an ancestor can still capture them, also
    // from a player that appears once its file is resolved.
    const events = ['loadedmetadata', 'play', 'timeupdate'];
    for (const name of events) element.addEventListener(name, hold, true);
    return () => {
      for (const name of events) element.removeEventListener(name, hold, true);
    };
  }, [host, start, end, loop]);
}

/** Full-bleed backdrop video (muted ambient loop). */
function BackdropVideo({ media }: { media: Extract<PageMedia, { type: 'video' }> }) {
  const { basePath } = usePageView();
  const safeSrc = sanitizeUrl(media.src, 'media');
  const resolvedSrc = useMediaUrl(safeSrc ?? '', basePath);
  const safePoster = media.posterSrc ? sanitizeUrl(media.posterSrc, 'media') : undefined;
  const resolvedPoster = useMediaUrl(safePoster ?? '', basePath);
  if (!safeSrc) return null;
  return (
    <video
      src={resolvedSrc}
      poster={safePoster ? resolvedPoster : undefined}
      muted
      loop
      autoPlay
      playsInline
      preload="metadata"
    />
  );
}

/** A hosted video's player (YouTube, Vimeo, …) for a media slot. */
function PageVideoEmbed({ media }: { media: Extract<PageMedia, { type: 'videoEmbed' }> }) {
  const embed = parseVideoEmbedUrl(media.url);
  return embed ? <VideoEmbedFrame embed={embed} title={media.title} showCaption={false} /> : null;
}

function Eyebrow({ section }: { section: PageSection }) {
  if (!section.slots.eyebrow) return null;
  return <span className="squisq-page-eyebrow">{section.slots.eyebrow}</span>;
}

/** @param below - On a line of its own, for a credit that follows text. */
function MediaCredit({ media, below }: { media?: PageMedia; below?: boolean }) {
  if (!media || media.type === 'canvas' || media.type === 'videoEmbed' || !media.credit) {
    return null;
  }
  return (
    <span
      className="squisq-page-media-credit"
      style={below ? { display: 'block', marginTop: '1.1em' } : undefined}
    >
      {media.credit}
      {media.license ? ` · ${media.license}` : ''}
    </span>
  );
}

/** What a section says, with its accent image beside it when it has one. */
function WithAccentImage({ media, children }: { media?: PageMedia; children: ReactNode }) {
  if (media?.type !== 'image') return <>{children}</>;
  // Flex items that wrap, so a narrow page stacks them without a query.
  return (
    <div style={{ display: 'flex', flexWrap: 'wrap', gap: '2rem', alignItems: 'center' }}>
      <div style={{ flex: '1 1 200px' }}>
        <div className="squisq-page-media-frame">
          <PageImg media={media} />
        </div>
        <MediaCredit media={media} />
      </div>
      <div style={{ flex: '3 1 340px', minWidth: 0 }}>{children}</div>
    </div>
  );
}

// ── Hero ───────────────────────────────────────────────────────────

export function HeroSection({ section }: SectionProps) {
  const { pageStyle } = usePageView();
  const media = section.slots.media;
  const image = media?.type === 'image' ? media : undefined;
  const heroStyle = pageStyle.tokens.heroStyle;
  const split = image && heroStyle === 'split';
  const backdrop = image && !split && section.background === 'media';

  const body = (
    <div className="squisq-page-hero-body">
      <Eyebrow section={section} />
      <h1 className="squisq-page-hero-title">{section.slots.title}</h1>
      {section.slots.subtitle && (
        <p className="squisq-page-hero-subtitle">{section.slots.subtitle}</p>
      )}
      {backdrop && <MediaCredit media={image} below />}
    </div>
  );

  if (split) {
    return (
      <div className="squisq-page-hero-grid">
        {body}
        <div className="squisq-page-hero-media squisq-page-media-frame">
          <PageImg media={image} eager />
          <MediaCredit media={image} />
        </div>
      </div>
    );
  }

  return (
    <>
      {backdrop && (
        <div className="squisq-page-hero-backdrop">
          <PageImg media={image} eager />
        </div>
      )}
      {body}
    </>
  );
}

// ── Banner (sectionHeader) ─────────────────────────────────────────

export function BannerSection({ section }: SectionProps) {
  const media = section.slots.media;
  const backdrop = media?.type === 'image' && section.background === 'media' ? media : undefined;
  return (
    <>
      {backdrop && (
        <div className="squisq-page-hero-backdrop">
          <PageImg media={backdrop} />
        </div>
      )}
      <div className="squisq-page-banner-body">
        <Eyebrow section={section} />
        <h2 className="squisq-page-section-title squisq-page-banner-title">
          {section.slots.title}
        </h2>
        <MediaCredit media={backdrop} below />
      </div>
    </>
  );
}

// ── Stat band ──────────────────────────────────────────────────────

export function StatBandSection({ section }: SectionProps) {
  const items = section.slots.items ?? [];
  const comparison = section.variant === 'comparison';
  const numericValues = items.map((item) =>
    typeof item.value === 'number' ? item.value : Number.parseFloat(String(item.value ?? '')),
  );
  const maxValue = Math.max(0, ...numericValues.filter((value) => Number.isFinite(value)));
  const barWidth = (value: number) =>
    value > 0 ? `${Number(((value / maxValue) * 100).toFixed(2))}%` : '0%';

  return (
    <WithAccentImage media={section.slots.media}>
      <SectionTitle section={section} className="squisq-page-stats-title" />
      <div className="squisq-page-stats">
        {items.map((item, i) => (
          <div key={i} className={`squisq-page-stat${comparison ? ' squisq-page-stat--bars' : ''}`}>
            <span className="squisq-page-stat-value">{item.value}</span>
            {comparison && Number.isFinite(numericValues[i]) && (
              <div className="squisq-page-stat-bar" style={{ width: barWidth(numericValues[i]) }} />
            )}
            {item.title && <span className="squisq-page-stat-title">{item.title}</span>}
            {item.body && <span className="squisq-page-stat-body">{item.body}</span>}
          </div>
        ))}
      </div>
      {section.slots.meta && <div className="squisq-page-stat-meta">{section.slots.meta}</div>}
    </WithAccentImage>
  );
}

// ── Quote band ─────────────────────────────────────────────────────

export function QuoteBandSection({ section }: SectionProps) {
  const media = section.slots.media;
  // A hosted player is interactive, never a backdrop under the quote.
  const backdrop =
    section.background === 'media' &&
    media &&
    media.type !== 'canvas' &&
    media.type !== 'videoEmbed';
  const backdropRef = useRef<HTMLDivElement>(null);
  useClipRange(backdropRef, media, true);
  const quote = (
    <>
      {section.slots.title && <h2 className="squisq-page-section-title">{section.slots.title}</h2>}
      <figure className="squisq-page-quote-figure" style={{ margin: 0 }}>
        <blockquote className="squisq-page-quote">{section.slots.body?.text}</blockquote>
        {section.slots.attribution && (
          <figcaption className="squisq-page-quote-attribution">
            {section.slots.attribution}
          </figcaption>
        )}
        {backdrop && <MediaCredit media={media} below />}
      </figure>
    </>
  );
  if (!backdrop) return <WithAccentImage media={media}>{quote}</WithAccentImage>;
  return (
    <>
      <div ref={backdropRef} className="squisq-page-quote-backdrop">
        {media.type === 'image' ? <PageImg media={media} /> : <BackdropVideo media={media} />}
      </div>
      {quote}
    </>
  );
}

// ── Feature split ──────────────────────────────────────────────────

export function FeatureSplitSection({
  section,
  flip,
}: SectionProps & {
  /** Alternation override from the theme's `alternate` hint. */
  flip?: boolean;
}) {
  const media = section.slots.media;
  const image = media?.type === 'image' ? media : undefined;
  const mediaRight = flip ? section.variant !== 'media-right' : section.variant === 'media-right';
  return (
    <div className={`squisq-page-feature${mediaRight ? ' squisq-page-feature--media-right' : ''}`}>
      <div className="squisq-page-feature-media squisq-page-media-frame">
        {image && <PageImg media={image} />}
        <MediaCredit media={image} />
      </div>
      <div className="squisq-page-feature-text">
        <Eyebrow section={section} />
        {section.slots.title && (
          <h3 className="squisq-page-section-title squisq-page-feature-title">
            {section.slots.title}
          </h3>
        )}
        {section.slots.body?.text && (
          <p className="squisq-page-feature-body">{section.slots.body.text}</p>
        )}
      </div>
    </div>
  );
}

// ── Media figure ───────────────────────────────────────────────────

export function MediaFigureSection({ section }: SectionProps) {
  const { basePath } = usePageView();
  const media = section.slots.media;
  const frameRef = useRef<HTMLDivElement>(null);
  useClipRange(frameRef, media, false);
  if (!media || media.type === 'canvas') return null;
  return (
    <figure className="squisq-page-figure">
      <div ref={frameRef} className="squisq-page-media-frame">
        {media.type === 'image' ? (
          <PageImg media={media} />
        ) : media.type === 'videoEmbed' ? (
          <PageVideoEmbed media={media} />
        ) : (
          <InlineVideoPlayer
            src={media.src}
            poster={media.posterSrc}
            basePath={basePath}
            label={media.alt || undefined}
          />
        )}
      </div>
      {(section.slots.caption || (media.type !== 'videoEmbed' && media.credit)) && (
        <figcaption>
          {section.slots.caption}
          {media.type !== 'videoEmbed' && media.credit && (
            <>
              {section.slots.caption ? ' ' : ''}
              <MediaCredit media={media} />
            </>
          )}
        </figcaption>
      )}
    </figure>
  );
}

// ── Gallery ────────────────────────────────────────────────────────

export function GallerySection({ section }: SectionProps) {
  const items = section.slots.items ?? [];
  if (items.length === 0) {
    // No images yet — keep the authored heading/body visible instead of an
    // empty band (core fills these fallback slots for imageless galleries).
    return (
      <div className="squisq-page-gallery-empty">
        {section.slots.title && (
          <h2 className="squisq-page-section-title">{section.slots.title}</h2>
        )}
        {section.slots.body?.text && <p>{section.slots.body.text}</p>}
        {section.slots.caption && (
          <div className="squisq-page-gallery-caption">{section.slots.caption}</div>
        )}
      </div>
    );
  }
  return (
    <>
      <div className="squisq-page-gallery">
        {items.map((item, i) =>
          item.media?.type === 'image' ? (
            <div key={i}>
              <div className="squisq-page-media-frame">
                <PageImg media={item.media} />
              </div>
              <MediaCredit media={item.media} />
            </div>
          ) : null,
        )}
      </div>
      {section.slots.caption && (
        <div className="squisq-page-gallery-caption">{section.slots.caption}</div>
      )}
    </>
  );
}

// ── Callout ────────────────────────────────────────────────────────

export function CalloutSection({ section }: SectionProps) {
  const media = section.slots.media;
  const image = media?.type === 'image' ? media : undefined;
  const framing = section.hints?.framing;
  return (
    <div
      className="squisq-page-callout"
      data-hint-framing={typeof framing === 'string' ? framing : undefined}
    >
      {image && (
        <div className="squisq-page-media-frame">
          <PageImg media={image} />
        </div>
      )}
      <div>
        <Eyebrow section={section} />
        {section.slots.title && (
          <h3 className="squisq-page-callout-title">{section.slots.title}</h3>
        )}
        {section.slots.body?.text && (
          <p className="squisq-page-callout-body">{section.slots.body.text}</p>
        )}
        {section.slots.meta && <div className="squisq-page-callout-meta">{section.slots.meta}</div>}
        <MediaCredit media={image} below />
      </div>
    </div>
  );
}

// ── Card grid ──────────────────────────────────────────────────────

export function CardGridSection({ section }: SectionProps) {
  const { markdownBasePath, theme, htmlPolicy, linkSchemes } = usePageView();
  const items = section.slots.items ?? [];
  return (
    <>
      <SectionTitle section={section} className="squisq-page-cards-title" />
      <div className="squisq-page-cards">
        {items.map((item, i) => {
          const scheme = item.accentScheme ? theme.colorSchemes?.[item.accentScheme] : undefined;
          return (
            <div
              key={i}
              className="squisq-page-card"
              style={
                scheme
                  ? ({ '--squisq-page-card-accent': scheme.accent } as CSSProperties)
                  : undefined
              }
            >
              {item.title && <h3 className="squisq-page-card-title">{item.title}</h3>}
              {item.body && <p className="squisq-page-card-body">{item.body}</p>}
              {item.markdown && (
                <div className="squisq-page-card-body">
                  <MarkdownRenderer
                    nodes={item.markdown}
                    basePath={markdownBasePath}
                    theme={theme}
                    htmlPolicy={htmlPolicy}
                    linkSchemes={linkSchemes}
                  />
                </div>
              )}
            </div>
          );
        })}
      </div>
      {section.slots.caption && <p className="squisq-page-cards-note">{section.slots.caption}</p>}
    </>
  );
}

// ── Item list ──────────────────────────────────────────────────────

export function ItemListSection({ section }: SectionProps) {
  const {
    markdownBasePath,
    theme,
    showCodeCopyButton,
    onCopyCode,
    fenceRenderers,
    htmlPolicy,
    linkSchemes,
  } = usePageView();
  const items = section.slots.items ?? [];
  // A checklist is not a sequence: its boxes take the place of the numbers.
  const List = items.every((item) => item.checked !== undefined) ? 'ul' : 'ol';
  return (
    <WithAccentImage media={section.slots.media}>
      <SectionTitle section={section} className="squisq-page-items-title" />
      <List className="squisq-page-items">
        {items.map((item, i) => (
          <li key={i} data-task={item.checked === undefined ? undefined : ''}>
            {item.checked !== undefined && (
              <input
                type="checkbox"
                checked={item.checked}
                readOnly
                aria-label={TASK_BOX_LABEL}
                className="squisq-page-item-box"
              />
            )}
            <div className="squisq-page-item-body">
              {item.title && <div className="squisq-page-item-title">{item.title}</div>}
              {item.title && item.markdown && item.body && <div>{item.body}</div>}
              {item.markdown ? (
                <MarkdownRenderer
                  nodes={item.markdown}
                  basePath={markdownBasePath}
                  theme={theme}
                  showCodeCopyButton={showCodeCopyButton}
                  onCopyCode={onCopyCode}
                  fenceRenderers={fenceRenderers}
                  htmlPolicy={htmlPolicy}
                  linkSchemes={linkSchemes}
                />
              ) : item.title ? (
                item.body && <div>{item.body}</div>
              ) : (
                item.body
              )}
            </div>
          </li>
        ))}
      </List>
    </WithAccentImage>
  );
}

// ── Timeline rail (dateEvent) ──────────────────────────────────────

export function TimelineRailSection({ section }: SectionProps) {
  const milestone = section.slots.milestone;
  if (!milestone) return null;
  const media = section.slots.media;
  return (
    <div className="squisq-page-milestone" data-mood={milestone.mood}>
      <div className="squisq-page-milestone-date">{milestone.date}</div>
      <div className="squisq-page-milestone-rail" aria-hidden="true" />
      <div className="squisq-page-milestone-body">
        {milestone.description}
        {milestone.footer && <div className="squisq-page-milestone-footer">{milestone.footer}</div>}
        {media?.type === 'image' && (
          <div style={{ maxWidth: '20rem', marginTop: '1em' }}>
            <div className="squisq-page-media-frame">
              <PageImg media={media} />
            </div>
            <MediaCredit media={media} />
          </div>
        )}
      </div>
    </div>
  );
}

// ── Table section ──────────────────────────────────────────────────

export function TableSection({ section }: SectionProps) {
  const table = section.slots.table;
  if (!table) return null;
  const alignFor = (i: number): 'left' | 'right' | 'center' | undefined =>
    table.align?.[i] ?? undefined;
  return (
    <>
      <SectionTitle section={section} className="squisq-page-table-title" />
      <div className="squisq-page-table-scroll">
        <table className="squisq-page-table">
          <thead>
            <tr>
              {table.headers.map((header, i) => (
                <th key={i} style={{ textAlign: alignFor(i) }}>
                  {header}
                </th>
              ))}
            </tr>
          </thead>
          <tbody>
            {table.rows.map((row, r) => (
              <tr key={r}>
                {row.map((cell, c) => (
                  <td key={c} style={{ textAlign: alignFor(c) }}>
                    {cell}
                  </td>
                ))}
              </tr>
            ))}
          </tbody>
        </table>
      </div>
    </>
  );
}

// ── Prose ──────────────────────────────────────────────────────────

export function ProseSection({ section, block }: SectionProps) {
  const {
    markdownBasePath,
    theme,
    showCodeCopyButton,
    onCopyCode,
    fenceRenderers,
    htmlPolicy,
    linkSchemes,
  } = usePageView();
  // The title slot may be deliberately suppressed (e.g. cover dedupe), so
  // gate the heading on it rather than on the source heading alone.
  const heading: ReactNode =
    section.slots.title !== undefined && block?.sourceHeading ? (
      <MarkdownRenderer
        nodes={[block.sourceHeading]}
        basePath={markdownBasePath}
        theme={theme}
        showCodeCopyButton={showCodeCopyButton}
        onCopyCode={onCopyCode}
        htmlPolicy={htmlPolicy}
        linkSchemes={linkSchemes}
      />
    ) : null;
  const bodyNodes = section.slots.body?.markdown ?? block?.contents;
  return (
    <div className="squisq-page-prose">
      {heading}
      {bodyNodes && bodyNodes.length > 0 && (
        <MarkdownRenderer
          nodes={bodyNodes}
          basePath={markdownBasePath}
          theme={theme}
          showCodeCopyButton={showCodeCopyButton}
          onCopyCode={onCopyCode}
          fenceRenderers={fenceRenderers}
          htmlPolicy={htmlPolicy}
          linkSchemes={linkSchemes}
        />
      )}
    </div>
  );
}

// ── Footer band ────────────────────────────────────────────────────

export function FooterSection({ section }: SectionProps) {
  return (
    <div>
      <Eyebrow section={section} />
      {section.slots.title && <h2 className="squisq-page-section-title">{section.slots.title}</h2>}
      {section.slots.body?.text && <p>{section.slots.body.text}</p>}
    </div>
  );
}
