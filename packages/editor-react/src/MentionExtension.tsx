/**
 * MentionExtension
 *
 * Tiptap mention configuration paired with a small absolutely-positioned
 * suggestion popover. Shares a caller-supplied async provider (see
 * `MentionProvider` in EditorContext) with the Monaco `@` completion
 * provider in `RawEditor`, so both editing modes surface the same roster.
 *
 * The mention chip renders as `<span data-mention data-kind data-id
 * data-label class="mention">@Label</span>`, matching the wire format that
 * `tiptapBridge` emits when converting markdown → Tiptap HTML. On serialize
 * back to markdown, the bridge emits `@[Label](kind:id)`.
 */

import Mention from '@tiptap/extension-mention';
import type { MentionNodeAttrs } from '@tiptap/extension-mention';
import { PluginKey } from '@tiptap/pm/state';
import type { Editor, Range } from '@tiptap/core';
import type { SuggestionKeyDownProps, SuggestionProps } from '@tiptap/suggestion';
import type { MentionCandidate, MentionProvider } from './EditorContext';
import { inheritChromeTheme } from './utils/inheritChromeTheme';

type MentionSelection = Pick<MentionCandidate, 'id' | 'label'> & { kind: string };
type MentionSuggestionProps = SuggestionProps<MentionCandidate, MentionSelection>;

/**
 * Fallback namespace for defensive code paths — used when a mention node
 * somehow lacks a `kind` attribute (e.g. legacy HTML parsed without one).
 * Inserts from the suggestion popover always carry the candidate's own
 * `scheme`, so this only surfaces for malformed/legacy content.
 */
const FALLBACK_KIND = 'mention';

/** The suggestion popover of each editor that has one, by the editor's root element. */
const popovers = new WeakMap<Element, HTMLElement>();

/** Whether the editor's mention list shows a candidate that Enter would insert. */
export function mentionCandidatesShown(editorDom: Element): boolean {
  const popover = popovers.get(editorDom);
  return !!popover?.isConnected && popover.style.display !== 'none';
}

type SuggestionState = {
  items: MentionCandidate[];
  selected: number;
};

/**
 * Build the Tiptap mention extension for an editor. The returned extension
 * captures a reference to `getProvider` at configure-time and calls it on
 * every keystroke — keep the reference stable so we don't recreate the
 * editor just to change who answers the `@` query.
 */
export function buildMentionExtension(getProvider: () => MentionProvider | null) {
  return Mention.configure({
    HTMLAttributes: {
      class: 'mention',
      'data-mention': 'true',
    },
    renderHTML({ options, node }) {
      const label =
        (node.attrs.label as string | undefined) ?? (node.attrs.id as string | undefined) ?? '';
      return ['span', { ...options.HTMLAttributes, 'data-label': label }, `@${label}`];
    },
    renderText({ node }) {
      const label =
        (node.attrs.label as string | undefined) ?? (node.attrs.id as string | undefined) ?? '';
      const id = (node.attrs.id as string | undefined) ?? '';
      const kind = (node.attrs.kind as string | undefined) ?? FALLBACK_KIND;
      return `@[${label}](${kind}:${id})`;
    },
  }).extend({
    // The bridge's own markup carries `data-mention`, not Tiptap's `data-type`.
    parseHTML() {
      return [{ tag: 'span[data-mention]' }, ...(this.parent?.() ?? [])];
    },
    addAttributes() {
      return {
        id: {
          default: null,
          parseHTML: (el) => el.getAttribute('data-id'),
          renderHTML: (attrs) => (attrs.id ? { 'data-id': attrs.id } : {}),
        },
        label: {
          default: null,
          parseHTML: (el) => el.getAttribute('data-label'),
          renderHTML: (attrs) => (attrs.label ? { 'data-label': attrs.label } : {}),
        },
        kind: {
          default: FALLBACK_KIND,
          parseHTML: (el) => el.getAttribute('data-kind') ?? FALLBACK_KIND,
          renderHTML: (attrs) => ({ 'data-kind': attrs.kind ?? FALLBACK_KIND }),
        },
      };
    },
    addOptions() {
      return {
        ...(this.parent?.() ?? {}),
        suggestion: {
          char: '@',
          // Custom plugin key so the mention suggestion doesn't collide
          // with any future `:` or `/` popovers.
          pluginKey: new PluginKey('mentionSuggestion'),
          command: ({
            editor,
            range,
            props,
          }: {
            editor: Editor;
            range: Range;
            props: MentionNodeAttrs;
          }) => {
            const id = props.id ?? '';
            const label = props.label ?? id;
            const kind =
              'kind' in props && typeof props.kind === 'string' ? props.kind : FALLBACK_KIND;
            editor
              .chain()
              .focus()
              .insertContentAt(range, [
                {
                  type: 'mention',
                  attrs: { id, label, kind },
                },
                { type: 'text', text: ' ' },
              ])
              .run();
          },
          items: async ({ query }: { query: string }) => {
            const provider = getProvider();
            if (!provider) return [];
            try {
              return await provider(query);
            } catch {
              return [];
            }
          },
          render: renderSuggestionFactory(),
        },
      };
    },
  });
}

/**
 * Lightweight suggestion popover. Uses a plain absolutely-positioned div
 * anchored to the caret rect — no tippy.js needed. Keyboard nav handled via
 * the `onKeyDown` hook Tiptap wires up.
 */
function renderSuggestionFactory() {
  return () => {
    let container: HTMLDivElement | null = null;
    let state: SuggestionState = { items: [], selected: 0 };
    let currentProps: MentionSuggestionProps | null = null;

    const update = () => {
      if (!container || !currentProps) return;
      container.innerHTML = '';
      if (state.items.length === 0) {
        container.style.display = 'none';
        return;
      }
      container.style.display = 'block';

      for (let i = 0; i < state.items.length; i++) {
        const item = state.items[i];
        const btn = document.createElement('button');
        btn.type = 'button';
        btn.className = 'squisq-mention-item' + (i === state.selected ? ' is-selected' : '');
        const label = document.createElement('span');
        label.className = 'squisq-mention-label';
        label.textContent = item.label;
        btn.appendChild(label);
        if (item.description) {
          const desc = document.createElement('span');
          desc.className = 'squisq-mention-desc';
          desc.textContent = item.description;
          btn.appendChild(desc);
        }
        btn.addEventListener('mousedown', (ev) => {
          ev.preventDefault();
          selectAt(i);
        });
        container.appendChild(btn);
      }

      positionTo(container, currentProps.clientRect);
    };

    const selectAt = (index: number) => {
      const item = state.items[index];
      if (!item || !currentProps) return;
      currentProps.command({ id: item.id, label: item.label, kind: item.scheme });
    };

    return {
      onStart: (props: MentionSuggestionProps) => {
        currentProps = props;
        state = { items: props.items ?? [], selected: 0 };
        if (!container) {
          container = document.createElement('div');
          container.className = 'squisq-mention-popover';
          container.style.position = 'absolute';
          container.style.zIndex = '10000';
          inheritChromeTheme(container, props.editor.view.dom);
          document.body.appendChild(container);
          popovers.set(props.editor.view.dom, container);
        }
        update();
      },
      onUpdate: (props: MentionSuggestionProps) => {
        currentProps = props;
        if (Array.isArray(props.items)) {
          state = { items: props.items, selected: 0 };
        }
        update();
      },
      onKeyDown: ({ event }: SuggestionKeyDownProps) => {
        if (!state.items.length) return false;
        if (event.key === 'ArrowDown') {
          state.selected = (state.selected + 1) % state.items.length;
          update();
          return true;
        }
        if (event.key === 'ArrowUp') {
          state.selected = (state.selected - 1 + state.items.length) % state.items.length;
          update();
          return true;
        }
        if (event.key === 'Enter' || event.key === 'Tab') {
          selectAt(state.selected);
          return true;
        }
        if (event.key === 'Escape') {
          state = { items: [], selected: 0 };
          update();
          return true;
        }
        return false;
      },
      onExit: () => {
        if (container?.parentNode) container.parentNode.removeChild(container);
        container = null;
        currentProps = null;
      },
    };
  };
}

function positionTo(
  el: HTMLDivElement,
  clientRect: (() => DOMRect | null) | null | undefined,
): void {
  const rect = clientRect?.();
  if (!rect) return;
  // Anchor above the caret first — chat composers live near the
  // bottom of the viewport, where a "below" popover gets clipped or
  // covers the just-typed text. Fall back to below only when there's
  // no room above (top of a long document, etc.).
  const viewportH = window.innerHeight;
  const estH = Math.min(el.offsetHeight || 240, viewportH - 16);
  const above = rect.top - estH - 4;
  const fitsAbove = above >= 0;
  el.style.left = `${rect.left + window.scrollX}px`;
  if (fitsAbove) {
    el.style.top = `${above + window.scrollY}px`;
  } else {
    el.style.top = `${rect.bottom + 4 + window.scrollY}px`;
  }
}
