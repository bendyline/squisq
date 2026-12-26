/**
 * AlertExtension — notes, tips and warnings in the Write view.
 *
 * `> [!NOTE]` loads as a `blockquote` node with an `alert` kind (and an
 * `alertTitle` when the author wrote one). This extension gives StarterKit's
 * quote those two attributes and draws an alert as the panel every other
 * view shows: its icon, its title, its color. An ordinary quote keeps the
 * element it always had.
 *
 * The kind is a native `<select>` in the panel's heading, so changing a note
 * to a warning, or back to a plain quote, needs no menu of its own. The
 * Insert menu's Alert entry does the same from the keyboard
 * (`alertCommands.ts`).
 */

import { Extension } from '@tiptap/core';
import { Plugin, PluginKey } from '@tiptap/pm/state';
import type { Node as ProseMirrorNode } from '@tiptap/pm/model';
import type { EditorView, NodeView } from '@tiptap/pm/view';
import {
  MARKDOWN_ALERT_KINDS,
  MARKDOWN_ALERT_LABELS,
  markdownAlertKind,
} from '@bendyline/squisq/markdown';
import { alertIconSvg } from '@bendyline/squisq/schemas';
import {
  ALERT_KIND_ATTR,
  ALERT_TITLE_ATTR,
  alertAttributes,
  decodeAlertTitle,
} from '../markdownQuote';
import { alertOfNode, setAlertKindAt } from './alertCommands';

const PLAIN_QUOTE = 'quote';

/** A title as it reads: Markdown's backslash escapes taken out. */
const titleText = (title: string) => title.replace(/\\([!-/:-@[-`{-~])/g, '$1');

/** The panel an alert is drawn as; an ordinary quote is a bare `<blockquote>`. */
class QuoteView implements NodeView {
  readonly dom: HTMLElement;
  readonly contentDOM: HTMLElement;
  private readonly head: HTMLElement | null = null;
  private readonly icon = document.createElement('span');
  private readonly title = document.createElement('span');
  private readonly select = document.createElement('select');

  constructor(
    private node: ProseMirrorNode,
    private readonly view: EditorView,
    private readonly getPos: () => number | undefined,
  ) {
    if (!alertOfNode(node)) {
      this.dom = this.contentDOM = document.createElement('blockquote');
      return;
    }
    this.dom = document.createElement('div');
    this.dom.setAttribute('role', 'note');
    this.head = document.createElement('div');
    this.head.className = 'squisq-md-alert-title';
    this.head.contentEditable = 'false';
    this.icon.className = 'squisq-write-alert-icon';
    this.title.className = 'squisq-write-alert-title';
    this.select.className = 'squisq-write-alert-kind';
    this.select.setAttribute('aria-label', 'Alert type');
    for (const [value, label] of [
      ...MARKDOWN_ALERT_KINDS.map((kind) => [kind, MARKDOWN_ALERT_LABELS[kind]]),
      [PLAIN_QUOTE, 'Plain quote'],
    ]) {
      const option = document.createElement('option');
      option.value = value;
      option.textContent = label;
      this.select.append(option);
    }
    this.select.addEventListener('change', this.onChange);
    this.head.append(this.icon, this.title, this.select);
    this.contentDOM = document.createElement('div');
    this.contentDOM.className = 'squisq-write-alert-body';
    this.dom.append(this.head, this.contentDOM);
    this.draw();
  }

  private readonly onChange = () => {
    const pos = this.getPos();
    if (pos === undefined || !this.view.editable) {
      this.draw();
      return;
    }
    const tr = setAlertKindAt(this.view.state, pos, markdownAlertKind(this.select.value) ?? null);
    if (tr) this.view.dispatch(tr);
    this.view.focus();
  };

  private draw(): void {
    const alert = alertOfNode(this.node);
    if (!alert) return;
    const { kind, title } = alert;
    this.dom.className = `squisq-write-alert squisq-md-alert squisq-md-alert-${kind}`;
    this.dom.dataset.alert = kind;
    this.icon.innerHTML = alertIconSvg(kind);
    this.title.textContent = titleText(title);
    this.title.hidden = !title;
    this.dom.setAttribute('aria-label', title ? titleText(title) : MARKDOWN_ALERT_LABELS[kind]);
    this.select.value = kind;
    this.select.disabled = !this.view.editable;
  }

  update(node: ProseMirrorNode): boolean {
    if (node.type !== this.node.type) return false;
    if (!alertOfNode(node) !== !alertOfNode(this.node)) return false;
    this.node = node;
    this.draw();
    return true;
  }

  /** The heading's picker is its own control, not text in the document. */
  stopEvent(event: Event): boolean {
    return !!this.head && event.target instanceof Node && this.head.contains(event.target);
  }

  ignoreMutation(mutation: { type: string; target: Node }): boolean {
    return mutation.type !== 'selection' && !this.contentDOM.contains(mutation.target);
  }

  destroy(): void {
    this.select.removeEventListener('change', this.onChange);
  }
}

export const AlertExtension = Extension.create({
  name: 'squisqAlert',

  addGlobalAttributes() {
    return [
      {
        types: ['blockquote'],
        attributes: {
          alert: {
            default: null,
            parseHTML: (element: HTMLElement): string | null =>
              markdownAlertKind(element.getAttribute(ALERT_KIND_ATTR)) ?? null,
            renderHTML: (attributes: Record<string, unknown>): Record<string, string> => {
              const kind = markdownAlertKind(
                typeof attributes.alert === 'string' ? attributes.alert : null,
              );
              const title = typeof attributes.alertTitle === 'string' ? attributes.alertTitle : '';
              return kind ? alertAttributes(kind, title) : {};
            },
          },
          alertTitle: {
            default: null,
            parseHTML: (element: HTMLElement): string | null =>
              decodeAlertTitle(element.getAttribute(ALERT_TITLE_ATTR)) || null,
            // Written with the kind, above: a title means nothing without one.
            rendered: false,
          },
        },
      },
    ];
  },

  addProseMirrorPlugins() {
    return [
      new Plugin({
        key: new PluginKey('squisq-alert'),
        props: {
          nodeViews: {
            blockquote: (node, view, getPos) => new QuoteView(node, view, getPos),
          },
        },
        // `setEditable` changes no node, so no node view hears of it.
        view: ({ editable }) => ({
          update(view) {
            if (view.editable === editable) return;
            editable = view.editable;
            view.dom
              .querySelectorAll<HTMLSelectElement>('.squisq-write-alert-kind')
              .forEach((select) => (select.disabled = !editable));
          },
        }),
      }),
    ];
  },
});
