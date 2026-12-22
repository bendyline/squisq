/**
 * Alerts (`> [!NOTE]`, `:::note`) as each document format draws them: the
 * HTML and EPUB markup, the colours that read on a printed page, and the
 * alert an importer hands back.
 *
 * What an alert is, is core's `readAlert`; no converter reads the syntax
 * itself.
 */

import {
  MARKDOWN_ALERT_KINDS,
  MARKDOWN_ALERT_LABELS,
  type MarkdownAlert,
  type MarkdownAlertKind,
  type MarkdownBlockNode,
  type MarkdownBlockquote,
  type MarkdownNode,
  readAlert,
} from '@bendyline/squisq/markdown';
import {
  ALERT_COLORS_LIGHT,
  alertAccents,
  alertIconSvg,
  type Theme,
} from '@bendyline/squisq/schemas';
import { escapeXml } from '../ooxml/xmlUtils.js';
import { normalizeOoxmlHex } from './ooxmlColor.js';

/** How much of the alert's colour tints its panel, as `ALERT_CSS` mixes it. */
export const ALERT_TINT = 0.09;

/**
 * Every kind's colour on the page a document prints on: white, or the tint a
 * light theme paints. The theme's own hue is kept and darkened until it reads
 * there, so a dark theme's pale colours do not vanish on paper.
 */
export function paperAlertColors(
  theme: Pick<Theme, 'colors' | 'colorSchemes'> | undefined,
  page = '#FFFFFF',
): Readonly<Record<MarkdownAlertKind, string>> {
  if (!theme) return ALERT_COLORS_LIGHT;
  return alertAccents({ ...theme, colors: { ...theme.colors, background: page } });
}

/** Whether an alert stands anywhere in `nodes`, so its styles are needed. */
export function hasAlerts(nodes: readonly MarkdownNode[]): boolean {
  return nodes.some(
    (node) =>
      readAlert(node) !== null ||
      ('children' in node && hasAlerts(node.children as readonly MarkdownNode[])),
  );
}

function channels(color: string): number[] | undefined {
  return normalizeOoxmlHex(color)
    ?.match(/../gu)
    ?.map((pair) => Number.parseInt(pair, 16));
}

/** An alert's panel: `page` with a little of its colour mixed in, as `#rrggbb`. */
export function alertPanelColor(color: string, page = '#FFFFFF'): string {
  const ink = channels(color);
  const paper = channels(page);
  if (!ink || !paper) return page;
  return (
    '#' +
    paper
      .map((value, index) => Math.round(value + (ink[index]! - value) * ALERT_TINT))
      .map((value) => value.toString(16).padStart(2, '0'))
      .join('')
  );
}

/** CSS giving each kind of `.squisq-md-alert` its colour. */
export function alertColorCss(colors: Readonly<Record<MarkdownAlertKind, string>>): string {
  return MARKDOWN_ALERT_KINDS.map(
    (kind) => `.squisq-md-alert-${kind} { --squisq-alert-color: ${colors[kind]}; }`,
  ).join('\n');
}

/**
 * An alert as the markup every squisq HTML surface shares (`ALERT_CSS` styles
 * it), around `body`. `xhtml` writes the icon as EPUB's XML needs it.
 */
export function alertHtml(
  alert: MarkdownAlert,
  body: string,
  options: { xhtml?: boolean; attributes?: string } = {},
): string {
  const icon = alertIconSvg(alert.kind);
  return (
    `<div class="squisq-md-alert squisq-md-alert-${alert.kind}" role="note"${options.attributes ?? ''}>` +
    `<p class="squisq-md-alert-title">` +
    (options.xhtml
      ? icon
          .replace('<svg ', '<svg xmlns="http://www.w3.org/2000/svg" ')
          .replace(' focusable="false"', '')
      : icon) +
    `${escapeXml(alert.title)}</p>${body}</div>`
  );
}

/** The longest text Markdown reads back as an alert's title (core `alerts.ts`). */
const MAX_TITLE_CHARACTERS = 60;

/** An imported alert as Markdown writes it: a title only when it says more than the kind does. */
export function alertBlockquote(
  kind: MarkdownAlertKind,
  title: string,
  children: MarkdownBlockNode[],
): MarkdownBlockquote {
  const text = title.replace(/\s+/gu, ' ').trim();
  const own = text && text.toLowerCase() !== MARKDOWN_ALERT_LABELS[kind].toLowerCase();
  // A sentence is not a title: it would come back as the alert's first line.
  const heading: MarkdownBlockNode[] =
    own && text.length > MAX_TITLE_CHARACTERS
      ? [
          {
            type: 'paragraph',
            children: [{ type: 'strong', children: [{ type: 'text', value: text }] }],
          },
        ]
      : [];
  return {
    type: 'blockquote',
    alert: kind,
    ...(own && !heading.length ? { alertTitle: text } : {}),
    children: [...heading, ...children],
  };
}
