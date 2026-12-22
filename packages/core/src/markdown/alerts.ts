/**
 * Alerts — a note, tip or warning set apart from the prose around it.
 *
 * Authors write them two ways, and both mean the same thing:
 *
 * - GitHub's quote syntax, `> [!NOTE]` over the text (also read by DocFX,
 *   Obsidian and most assistants). It parses to an ordinary `blockquote`
 *   node carrying `alert`, with the marker line taken out of its children, so
 *   a consumer that knows nothing of alerts still shows a quotation and never
 *   prints the marker.
 * - A container directive, `:::note[Title]`. It stays a `containerDirective`.
 *
 * {@link readAlert} reads either form; every renderer and exporter goes
 * through it, so they agree on what an alert is, what it is called and which
 * colour it takes.
 *
 * Pure data in, plain data out.
 *
 * Related: `convert.ts` (parses and writes the marker), `schemas/alertStyle.ts`
 * (an alert's colours in a theme, and its icon).
 */

import type { MarkdownBlockNode, MarkdownInlineNode, MarkdownNode } from './types.js';

/** The five kinds GitHub defines, from least to most urgent. */
export const MARKDOWN_ALERT_KINDS = ['note', 'tip', 'important', 'warning', 'caution'] as const;
export type MarkdownAlertKind = (typeof MARKDOWN_ALERT_KINDS)[number];

/** What an alert is called when its author gives it no title. */
export const MARKDOWN_ALERT_LABELS: Readonly<Record<MarkdownAlertKind, string>> = {
  note: 'Note',
  tip: 'Tip',
  important: 'Important',
  warning: 'Warning',
  caution: 'Caution',
};

/** Directive names other tools use for the same five kinds. */
const DIRECTIVE_KINDS: Readonly<Record<string, MarkdownAlertKind | undefined>> = {
  note: 'note',
  info: 'note',
  tip: 'tip',
  hint: 'tip',
  important: 'important',
  warning: 'warning',
  caution: 'caution',
  danger: 'caution',
};

/** An alert as it is drawn. */
export interface MarkdownAlert {
  kind: MarkdownAlertKind;
  /** What heads it: the author's title, else the kind's own name. */
  title: string;
  /** Whether the author wrote the title. */
  customTitle: boolean;
  children: MarkdownBlockNode[];
}

/** The alert kind a word names ("WARNING", "Note"), or `undefined`. */
export function markdownAlertKind(name: string | null | undefined): MarkdownAlertKind | undefined {
  const key = name?.trim().toLowerCase();
  return MARKDOWN_ALERT_KINDS.find((kind) => kind === key);
}

/** The alert `node` is, or `null` for any other node, a plain quotation included. */
export function readAlert(node: MarkdownNode): MarkdownAlert | null {
  if (node.type === 'blockquote') {
    if (!node.alert) return null;
    const title = node.alertTitle?.trim();
    return {
      kind: node.alert,
      title: title || MARKDOWN_ALERT_LABELS[node.alert],
      customTitle: !!title,
      children: node.children,
    };
  }
  if (node.type === 'containerDirective') {
    const kind = Object.prototype.hasOwnProperty.call(DIRECTIVE_KINDS, node.name.toLowerCase())
      ? DIRECTIVE_KINDS[node.name.toLowerCase()]
      : undefined;
    if (!kind) return null;
    const title = node.label?.trim();
    return {
      kind,
      title: title || MARKDOWN_ALERT_LABELS[kind],
      customTitle: !!title,
      children: node.children,
    };
  }
  return null;
}

/** The marker that opens a quote: `[!NOTE]`, and whatever shares its line. */
const MARKER = /^\[!(note|tip|important|warning|caution)\][^\S\n]*/iu;
/** A title is a phrase beside the marker; anything longer is the alert's own text. */
const MAX_TITLE_CHARACTERS = 60;

/**
 * Take the marker out of a quote's converted children. Returns `null` when
 * the quote does not open with one.
 *
 * Text on the marker's own line is Obsidian's title form when more follows it
 * (`> [!TIP] Shortcut`, then the text), and otherwise the alert's text: an
 * author who writes the whole alert on one line still gets one.
 */
export function foldAlertMarker(
  children: readonly MarkdownBlockNode[],
): { alert: MarkdownAlertKind; alertTitle?: string; children: MarkdownBlockNode[] } | null {
  const [opening, ...rest] = children;
  if (opening?.type !== 'paragraph') return null;
  const [first, ...inline] = opening.children;
  if (first?.type !== 'text') return null;
  const marker = first.value.match(MARKER);
  if (!marker) return null;
  const alert = markdownAlertKind(marker[1])!;
  const after = first.value.slice(marker[0].length);

  let title: string | undefined;
  let own: MarkdownInlineNode[];
  const newline = after.indexOf('\n');
  const line = (newline < 0 ? after : after.slice(0, newline)).trim();
  // The marker's line ends at a newline, at a hard break, or with the paragraph.
  const lineIsPlain = newline >= 0 || !inline.length || inline[0]!.type === 'break';
  const more = newline >= 0 || inline.length > 0 || rest.length > 0;
  if (lineIsPlain && line.length <= MAX_TITLE_CHARACTERS && more) {
    if (line) title = line;
    const text = newline < 0 ? '' : after.slice(newline + 1);
    const following = newline < 0 && inline[0]?.type === 'break' ? inline.slice(1) : inline;
    own = [...(text ? [{ ...first, value: text }] : []), ...following];
  } else {
    own = [...(after ? [{ ...first, value: after }] : []), ...inline];
  }
  // A break after the marker leaves its line ending at the head of the text.
  const head = own[0];
  if (head?.type === 'text') own[0] = { ...head, value: head.value.replace(/^\n/u, '') };
  return {
    alert,
    ...(title ? { alertTitle: title } : {}),
    children: [...(own.length ? [{ ...opening, children: own }] : []), ...rest],
  };
}

/** The marker line an alert is written with: `[!NOTE]`, or `[!NOTE] Title`. */
export function alertMarkerLine(kind: MarkdownAlertKind, title?: string): string {
  const clean = title?.replace(/\s+/gu, ' ').trim();
  return `[!${kind.toUpperCase()}]${clean ? ` ${clean}` : ''}`;
}
