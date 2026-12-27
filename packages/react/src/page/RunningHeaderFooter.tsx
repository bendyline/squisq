/**
 * A document's header or footer in the page rendition: rows of up to three
 * zones (left, center, right) above or below the page's sections. Each zone
 * is its inline Markdown, placeholders already filled.
 */

import {
  HEADER_FOOTER_ALIGNS,
  fillHeaderFooterPlaceholders,
  type HeaderFooterContent,
  type HeaderFooterKind,
  type HeaderFooterValues,
} from '@bendyline/squisq/doc';
import { MarkdownRenderer } from '../MarkdownRenderer';
import { usePageView } from './PageViewContext';

export interface RunningHeaderFooterProps {
  kind: HeaderFooterKind;
  content: HeaderFooterContent;
  values: HeaderFooterValues;
}

export function RunningHeaderFooter({ kind, content, values }: RunningHeaderFooterProps) {
  const { markdownBasePath, theme, htmlPolicy, linkSchemes } = usePageView();
  const Element = kind === 'header' ? 'header' : 'footer';
  return (
    <Element
      className={`squisq-page-running squisq-page-running--${kind}`}
      data-squisq-running={kind}
    >
      {content.rows.map((row, rowIndex) => (
        <div className="squisq-page-running-row" key={rowIndex}>
          {HEADER_FOOTER_ALIGNS.map((align) => (
            <div
              key={align}
              className={`squisq-page-running-zone squisq-page-running-zone--${align}`}
            >
              {row[align] && (
                <MarkdownRenderer
                  nodes={[
                    {
                      type: 'paragraph',
                      children: fillHeaderFooterPlaceholders(row[align]!, values),
                    },
                  ]}
                  basePath={markdownBasePath}
                  theme={theme}
                  htmlPolicy={htmlPolicy}
                  linkSchemes={linkSchemes}
                />
              )}
            </div>
          ))}
        </div>
      ))}
    </Element>
  );
}
