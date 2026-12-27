import { BlockRenderer, MediaContext } from '@bendyline/squisq-react';
import type {
  TemplatePreviewResult,
  TemplatePreviewSource,
} from './templateContentPreviewResolver';

export interface TemplateContentPreviewProps {
  source?: TemplatePreviewSource;
  resolvedPreview?: TemplatePreviewResult;
  fallback: JSX.Element;
}

export function TemplateContentPreview({
  source,
  resolvedPreview,
  fallback,
}: TemplateContentPreviewProps) {
  if (!source || !resolvedPreview?.visual) return fallback;

  return (
    <div
      className="squisq-template-gallery-content-preview"
      style={{ aspectRatio: `${source.viewport.width} / ${source.viewport.height}` }}
      aria-hidden="true"
    >
      <MediaContext.Provider value={source.mediaProvider ?? null}>
        <BlockRenderer
          block={resolvedPreview.visual}
          blockTime={0}
          basePath={source.basePath ?? '/'}
          viewport={source.viewport}
          theme={source.theme}
          animationsEnabled={false}
        />
      </MediaContext.Provider>
    </div>
  );
}
