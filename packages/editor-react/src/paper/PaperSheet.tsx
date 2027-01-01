/** One page of a paged document, drawn from the page model as SVG. */

import { memo, type MouseEvent, type ReactNode } from 'react';
import { sanitizeUrl } from '@bendyline/squisq/markdown';
import type { PaperItem, PaperPage, PaperPart, PaperText } from '@bendyline/squisq-formats/layout';
import { cssFace } from './paperPages';
import { sheetName } from './printedSheets';

export interface PaperSheetProps {
  page: PaperPage;
  pictures: ReadonlyMap<string, string>;
  /** The document the page is shown in, which has to know its typefaces. */
  owner: Document;
  /** Follows a link out of the document. */
  onLink?: (event: MouseEvent, href: string) => void;
  /** Goes to a heading, by its id. */
  onTarget?: (event: MouseEvent, id: string) => void;
}

const color = (hex: string): string => `#${hex}`;

function PaperWords({ item, owner }: { item: PaperText; owner: Document }) {
  const end = item.x + (item.markWidth ?? item.width);
  const mark = (y: number): ReactNode => (
    <line
      x1={item.x}
      x2={end}
      y1={y}
      y2={y}
      stroke={color(item.color)}
      strokeWidth={Math.max(0.4, item.size * 0.05)}
    />
  );
  return (
    <>
      <text
        x={item.x}
        y={item.y}
        fontSize={item.size}
        fill={color(item.color)}
        // The layout's own width: another face, or a browser's rounding, can't move a word.
        textLength={item.width > 0 && item.text.length > 1 ? item.width : undefined}
        lengthAdjust="spacing"
        xmlSpace="preserve"
        aria-hidden={item.leader || undefined}
        style={cssFace(item.face, owner)}
      >
        {item.text}
      </text>
      {item.underline && mark(item.y + item.size * 0.12)}
      {item.strike && mark(item.y - item.size * 0.26)}
    </>
  );
}

/** Items in a row that belong to one part of the document, so that it is announced as one. */
function runsOf(items: readonly PaperItem[]): Array<{ part?: PaperPart; items: PaperItem[] }> {
  const runs: Array<{ part?: PaperPart; items: PaperItem[] }> = [];
  for (const item of items) {
    const part = 'part' in item ? item.part : undefined;
    const last = runs[runs.length - 1];
    if (last && last.part === part) last.items.push(item);
    else runs.push({ part, items: [item] });
  }
  return runs;
}

export const PaperSheet = memo(function PaperSheet({
  page,
  pictures,
  owner,
  onLink,
  onTarget,
}: PaperSheetProps) {
  const draw = (item: PaperItem, key: number): ReactNode => {
    switch (item.kind) {
      case 'fill':
        return (
          <rect
            key={key}
            x={item.x}
            y={item.y}
            width={item.width}
            height={item.height}
            fill={color(item.color)}
          />
        );
      case 'rule':
        return (
          <line
            key={key}
            x1={item.x1}
            y1={item.y1}
            x2={item.x2}
            y2={item.y2}
            stroke={color(item.color)}
            strokeWidth={item.thickness}
          />
        );
      case 'picture':
        return (
          <image
            key={key}
            href={pictures.get(item.url)}
            x={item.x}
            y={item.y}
            width={item.width}
            height={item.height}
            preserveAspectRatio="none"
            role="img"
            aria-label={item.alt || 'Picture'}
          />
        );
      case 'text': {
        const words = <PaperWords key={key} item={item} owner={owner} />;
        const { target } = item;
        if (target) {
          return (
            <a key={key} href={`#${target}`} onClick={(event) => onTarget?.(event, target)}>
              {words}
            </a>
          );
        }
        const link = item.link ? sanitizeUrl(item.link, 'link') : null;
        if (!link) return words;
        return (
          <a
            key={key}
            href={link}
            target="_blank"
            rel="noopener noreferrer"
            onClick={(event) => onLink?.(event, link)}
          >
            {words}
          </a>
        );
      }
    }
  };
  const fills = page.items.filter((item) => item.kind === 'fill');
  const others = page.items.filter((item) => item.kind !== 'fill');
  return (
    <svg
      className="squisq-paper-sheet"
      viewBox={`0 0 ${page.width} ${page.height}`}
      style={{ width: `${page.width}pt`, aspectRatio: `${page.width} / ${page.height}` }}
      role="group"
      aria-label={`Page ${page.label}`}
      data-page={page.index + 1}
      data-sheet={sheetName(page)}
    >
      {/* Shading lies under everything, and rules over it. */}
      {fills.map(draw)}
      {runsOf(others).map(({ part, items }, index) => {
        const level = /^H([1-6])$/.exec(part?.role ?? '')?.[1];
        return level ? (
          <g key={index} role="heading" aria-level={Number(level)}>
            {items.map(draw)}
          </g>
        ) : (
          <g key={index}>{items.map(draw)}</g>
        );
      })}
    </svg>
  );
});
