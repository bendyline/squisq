/**
 * PaperPreview
 *
 * A document with page setup or paper styles as the pages it is exported to:
 * the same lines, the same numbers and the same breaks as its PDF.
 */

import {
  useCallback,
  useEffect,
  useMemo,
  useRef,
  useState,
  type CSSProperties,
  type MouseEvent,
} from 'react';
import type { DataSourceTable } from '@bendyline/squisq/doc';
import type { WikiLinkSupport } from '@bendyline/squisq/markdown';
import type { MediaProvider } from '@bendyline/squisq/schemas';
import type { ContentContainer } from '@bendyline/squisq/storage';
import { useArrowKeyScroll } from '../hooks/useArrowKeyScroll';
import { dataTableCacheFor } from '../usePreviewProjection';
import { layOutPages, type PaperPages, type PaperPreviewOptions } from './paperPages';
import { PaperSheet } from './PaperSheet';

/** A pause in typing before the pages are set again. */
const LAYOUT_DELAY_MS = 300;

export interface PaperPreviewProps extends PaperPreviewOptions {
  /** Raw Markdown source. */
  markdown: string;
  wikiLinks?: WikiLinkSupport | null;
  /** Finds the document's pictures. */
  mediaProvider?: MediaProvider | null;
  /** When it changes, pictures and data files are read again. */
  mediaRevision?: number;
  /** The workspace holding the files data tables are filled from. */
  container?: ContentContainer | null;
  className?: string;
  style?: CSSProperties;
  /** Let unmodified Up and Down scroll the pages without focus. */
  globalKeyboardShortcuts?: boolean;
  /** Takes links over; return `false` to let the browser follow one. */
  onLinkClick?: (href: string) => boolean | undefined;
  /** Receives the pages each time they are set, to count them or to print. */
  onPages?: (pages: PaperPages['layout']) => void;
}

export function PaperPreview({
  markdown,
  wikiLinks,
  mediaProvider,
  mediaRevision,
  container,
  paper,
  fonts,
  className,
  style,
  globalKeyboardShortcuts = false,
  onLinkClick,
  onPages,
}: PaperPreviewProps) {
  const rootRef = useRef<HTMLDivElement | null>(null);
  const [owner, setOwner] = useState<Document | null>(null);
  const attachRoot = useCallback((element: HTMLDivElement | null) => {
    rootRef.current = element;
    if (element) setOwner(element.ownerDocument);
  }, []);
  const dataTableCache = useMemo<Map<string, Promise<DataSourceTable>> | undefined>(
    () => (container ? dataTableCacheFor(container, mediaRevision ?? 0) : undefined),
    [container, mediaRevision],
  );

  // The latest pages, even of an earlier edit: they stay until the next are ready.
  const [pages, setPages] = useState<PaperPages | null>(null);
  const [problem, setProblem] = useState<string | null>(null);
  const laidOutOnceRef = useRef(false);
  useEffect(() => {
    const abort = new AbortController();
    const { signal } = abort;
    const timer = setTimeout(
      () => {
        layOutPages({
          markdown,
          wikiLinks,
          mediaProvider,
          container,
          dataTableCache,
          paper,
          fonts,
          signal,
        }).then(
          (next) => {
            if (signal.aborted) return next.release();
            setPages(next);
            setProblem(null);
          },
          (error: unknown) => {
            if (!signal.aborted) setProblem(error instanceof Error ? error.message : String(error));
          },
        );
      },
      laidOutOnceRef.current ? LAYOUT_DELAY_MS : 0,
    );
    laidOutOnceRef.current = true;
    return () => {
      abort.abort();
      clearTimeout(timer);
    };
  }, [markdown, wikiLinks, mediaProvider, mediaRevision, container, dataTableCache, paper, fonts]);
  useEffect(() => () => pages?.release(), [pages]);
  useEffect(() => {
    if (pages) onPages?.(pages.layout);
  }, [pages, onPages]);

  useArrowKeyScroll(
    globalKeyboardShortcuts,
    useCallback(() => {
      const root = rootRef.current;
      return root && { scroller: root, height: root.clientHeight };
    }, []),
  );

  const followLink = useCallback(
    (event: MouseEvent, href: string) => {
      if (event.button === 0 && onLinkClick && onLinkClick(href) !== false) event.preventDefault();
    },
    [onLinkClick],
  );
  const layout = pages?.layout;
  const goToHeading = useCallback(
    (event: MouseEvent, id: string) => {
      event.preventDefault();
      const root = rootRef.current;
      const heading = layout?.headings.find((place) => place.id === id);
      const sheet = heading && root?.querySelector(`[data-page="${heading.page + 1}"]`);
      if (!root || !sheet) return;
      const box = sheet.getBoundingClientRect();
      const scale = box.height / layout!.pages[heading.page]!.height;
      root.scrollTo({
        top: root.scrollTop + box.top - root.getBoundingClientRect().top + (heading.y - 12) * scale,
        behavior: 'smooth',
      });
    },
    [layout],
  );

  const warnings = layout?.warnings ?? [];
  return (
    <div
      ref={attachRoot}
      className={`squisq-paper-preview ${className ?? ''}`}
      style={style}
      data-testid="paper-preview"
      role="region"
      aria-label="Pages"
      aria-busy={!pages && !problem}
      // Pages are scrolled with the keyboard too.
      tabIndex={0}
    >
      {problem && (
        <p className="squisq-preview-notice" role="alert">
          These pages could not be set. {problem}
        </p>
      )}
      {warnings.length > 0 && (
        <details className="squisq-preview-notice squisq-paper-notes">
          <summary>
            {warnings.length === 1 ? 'One thing to check' : `${warnings.length} things to check`}
          </summary>
          <ul>
            {warnings.map((warning) => (
              <li key={warning}>{warning}</li>
            ))}
          </ul>
        </details>
      )}
      {owner &&
        layout?.pages.map((page) => (
          <PaperSheet
            key={page.index}
            page={page}
            pictures={pages!.pictures}
            owner={owner}
            onLink={followLink}
            onTarget={goToHeading}
          />
        ))}
    </div>
  );
}
