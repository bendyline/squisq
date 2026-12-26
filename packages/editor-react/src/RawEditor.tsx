/**
 * RawEditor
 *
 * Monaco-based raw markdown editor. Provides full VS Code-like editing
 * experience with syntax highlighting, minimap, and bracket matching.
 * Syncs changes back to EditorContext on every keystroke.
 */

import {
  useRef,
  useCallback,
  useEffect,
  useLayoutEffect,
  useState,
  type CSSProperties,
} from 'react';
import Editor, { type OnMount, type OnChange, type BeforeMount } from '@monaco-editor/react';
import type * as monaco from 'monaco-editor';
import { wikiQueryAt, validWikiSuggestions } from './wikiSuggestions';
import { useEditorContext } from './EditorContext';
import { ACCESSORY_BLOCK_TYPES, getAvailableTemplates } from '@bendyline/squisq/doc';
import { suggestIcons, iconGlyph } from '@bendyline/squisq/icons';
import { BLOCK_META_KEY_DESCRIPTORS, tokenizeAttrTokens } from '@bendyline/squisq/markdown';
import {
  SQUISQ_MEDIA_MIME,
  buildSquisqMediaReference,
  parseSquisqMediaPayload,
} from './mediaDragMime';
import {
  canHandleSquisqMediaDrop,
  getCachedMarkdownFencedCodeLineMask,
  isMarkdownFencedCodeModelLine,
  ownsMonacoModel,
} from './rawEditorIsolation';
import { useMonacoLoader } from './useMonacoLoader';
import { monacoLanguagesForDocument, normalizeMonacoLanguage } from './monacoLanguageDetection';
import { refoldAccessoryBlocks, registerMarkdownAccessoryFolding } from './monacoMarkdownFolding';
import { stripFrontmatter } from './frontmatter';
import { resolveInlineIcon } from './iconTokens';
import { useEditorContextMenuAvailable } from './EditorContextMenu';

// Monaco is loaded lazily through `useMonacoLoader` (see the hook for the
// rationale). The type-only `import type * as monaco from 'monaco-editor'`
// above gives us `monaco.editor.IStandaloneCodeEditor`, `monaco.Range`,
// etc. for typing without pulling the package into the static module
// graph. The hook also registers only this document's language plus explicit
// Markdown fence languages. Full worker-backed services are reserved for code
// files; Markdown source and fenced-code insets use lightweight tokenizers.

// Squisq Monaco themes: same syntax highlighting as vs / vs-dark, but with
// Monaco's internal gutter (line numbers + folding margin) and overview
// ruler tinted to match the side-pane "desk" colors so the canvas's
// internal furniture blends with its surroundings. The seam color is the
// 1px line Monaco draws between the white canvas and the overview ruler;
// matches the `::after` border on `.margin` so both sides of the canvas
// frame look the same.
const SQUISQ_LIGHT_GUTTER = '#dcd8d0';
const SQUISQ_DARK_GUTTER = '#0f1219';
const SQUISQ_LIGHT_SEAM = '#b0a99a';
const SQUISQ_DARK_SEAM = '#2a3144';

const SQUISQ_THEMES: Record<string, string> = {
  vs: 'squisq-light',
  'vs-dark': 'squisq-dark',
};

/**
 * Gutter furniture, in full and on a narrow editor. Below
 * `COMPACT_GUTTER_MAX_WIDTH` (a phone, a split pane) the gutter keeps only
 * what earns its width: line numbers, sized to the digits the document needs
 * (Monaco still widens past `lineNumbersMinChars` as lines are added), and a
 * thinner breathing strip. Nothing in Squisq draws in the glyph margin, and
 * folding is a desktop affordance. Every key is listed in both, because
 * `updateOptions` merges: one left out of the full set would stay compact.
 *
 * `breathing` is the slice of `lineDecorationsWidth` that editor.css paints as
 * canvas (see `.margin::before`), and `numberInset` how far the digits step in
 * from the editor's left edge — Monaco has no gutter padding, and without the
 * glyph margin two-digit numbers would touch the edge. Both come out of
 * `lineDecorationsWidth`, so Monaco's coordinate math is untouched. They reach
 * the stylesheet as `--squisq-raw-editor-breathing` and
 * `--squisq-raw-editor-number-inset`, so the CSS and the option can't drift
 * apart.
 */
const COMPACT_GUTTER_MAX_WIDTH = 520;

const FULL_GUTTER = {
  lineNumbersMinChars: 5,
  glyphMargin: true,
  folding: true,
  showFoldingControls: 'mouseover',
  unfoldOnClickAfterEndOfLine: false,
  // Monaco's default is 10; 12 more become the breathing strip.
  lineDecorationsWidth: 22,
  breathing: 12,
  numberInset: 0,
} as const;

const COMPACT_GUTTER = {
  lineNumbersMinChars: 2,
  glyphMargin: false,
  // Folding stays on so a summary opens folded on a phone too; there is no
  // room for the controls, so tapping a folded line's `⋯` opens it.
  folding: true,
  showFoldingControls: 'never',
  unfoldOnClickAfterEndOfLine: true,
  // 4px number inset, 6px between the digits and the seam, 6px breathing.
  lineDecorationsWidth: 16,
  breathing: 6,
  numberInset: 4,
} as const;

/**
 * Whether the editor is narrow enough for the compact gutter. Measured on the
 * editor's own box, not the viewport, so a narrow split pane on a desktop
 * qualifies too. The first guess reads the window so a phone opens compact
 * rather than reflowing after its first measurement; a hidden editor (zero
 * width) keeps its last answer.
 */
function useCompactGutter(host: HTMLElement | null): boolean {
  const [compact, setCompact] = useState(
    () => typeof window !== 'undefined' && window.innerWidth < COMPACT_GUTTER_MAX_WIDTH,
  );

  useLayoutEffect(() => {
    if (!host) return;
    const apply = (width: number) => {
      if (width > 0) setCompact(width < COMPACT_GUTTER_MAX_WIDTH);
    };
    apply(host.getBoundingClientRect().width);
    if (typeof ResizeObserver === 'undefined') return;
    const observer = new ResizeObserver((entries) => {
      const entry = entries[entries.length - 1];
      if (entry) apply(entry.contentRect.width);
    });
    observer.observe(host);
    return () => observer.disconnect();
  }, [host]);

  return compact;
}

/**
 * Whether two texts are the same document to Monaco, which gives every line one
 * ending and drops a byte order mark. Trailing whitespace is ignored too:
 * block mode normalizes it when it splices a block back.
 */
function sameModelText(a: string, b: string): boolean {
  const normalize = (text: string) =>
    text
      .replace(/^\uFEFF/, '')
      .replace(/\r\n?/g, '\n')
      .replace(/\s+$/, '');
  return a === b || normalize(a) === normalize(b);
}

function useDocumentMonacoLanguages(language: string, source: string): readonly string[] {
  const [requested, setRequested] = useState<readonly string[]>(() =>
    monacoLanguagesForDocument(language, source),
  );

  useEffect(() => {
    const delay = normalizeMonacoLanguage(language) === 'markdown' ? 250 : 0;
    const timer = window.setTimeout(() => {
      setRequested(monacoLanguagesForDocument(language, source));
    }, delay);
    return () => window.clearTimeout(timer);
  }, [language, source]);

  return requested;
}

export interface RawEditorProps {
  /** Accessible name shared by Monaco and its loading fallback. */
  ariaLabel?: string;
  /**
   * Monaco editor theme name (default: `'vs'`). Accepts Monaco's built-in
   * theme ids (`'vs'`, `'vs-dark'`, `'hc-black'`) — which are transparently
   * mapped to the Squisq-tinted variants — or any custom theme registered
   * via `monaco.editor.defineTheme`. This is the *code editor* color
   * theme, distinct from the shell's light/dark `colorScheme`.
   */
  monacoTheme?: string;
  /** Show minimap (default: false) */
  minimap?: boolean;
  /** Font size in pixels (default: 14) */
  fontSize?: number;
  /** Word wrap setting (default: 'on') */
  wordWrap?: 'on' | 'off' | 'wordWrapColumn' | 'bounded';
  /** Additional class name for the container */
  className?: string;
  /**
   * Chat-composer mode: Enter fires this callback (submit) and Cmd/Ctrl+Enter
   * inserts a newline. When undefined, behaves normally.
   */
  submitOnEnter?: () => void;
  /** Make Monaco read-only (no edits, no cursor blink). */
  readOnly?: boolean;
}

/**
 * The `{[…]}` names Source suggests: every block template, then the
 * accessory block types (a slide summary), which mark side information.
 */
function builtInTagEntries(): { name: string; detail: string }[] {
  return [
    ...getAvailableTemplates().map((name) => ({ name, detail: 'Block template' })),
    ...Object.entries(ACCESSORY_BLOCK_TYPES).map(([name, info]) => ({
      name,
      detail: `${info.label}: ${info.description}`,
    })),
  ];
}

/**
 * Raw markdown editor using Monaco Editor.
 * Binds to the shared EditorContext for source synchronization.
 */
export function RawEditor({
  ariaLabel = 'Document source',
  monacoTheme = 'vs',
  minimap = false,
  fontSize = 14,
  wordWrap = 'on',
  className,
  submitOnEnter,
  readOnly = false,
}: RawEditorProps) {
  const contextMenuOwnedByShell = useEditorContextMenuAvailable();
  const [editorHost, setEditorHost] = useState<HTMLDivElement | null>(null);
  const { breathing, numberInset, ...gutterOptions } = useCompactGutter(editorHost)
    ? COMPACT_GUTTER
    : FULL_GUTTER;
  const {
    editorSource,
    setEditorSource,
    monacoEditor,
    setMonacoEditor,
    language,
    mentionProvider,
    wikiLinks,
    doc,
  } = useEditorContext();
  const requestedLanguages = useDocumentMonacoLanguages(language, editorSource);
  const languageServices = !['markdown', 'plaintext'].includes(normalizeMonacoLanguage(language));
  const {
    monaco: monacoNs,
    ready: monacoReady,
    failed: monacoFailed,
  } = useMonacoLoader(requestedLanguages, {
    languageServices,
  });
  const editorRef = useRef<monaco.editor.IStandaloneCodeEditor | null>(null);
  const fallbackSelection = useRef<{ start: number; end: number } | null>(null);
  const isExternalUpdate = useRef(false);
  /** The text last loaded into Monaco or typed there. */
  const shownSource = useRef(editorSource);
  const completionDisposable = useRef<monaco.IDisposable | null>(null);
  const wikiCompletionDisposable = useRef<monaco.IDisposable | null>(null);
  const wikiLinksRef = useRef(wikiLinks);
  wikiLinksRef.current = wikiLinks;
  const mentionCompletionDisposable = useRef<monaco.IDisposable | null>(null);
  const iconCompletionDisposable = useRef<monaco.IDisposable | null>(null);
  const attrCompletionDisposable = useRef<monaco.IDisposable | null>(null);
  const iconGlyphDecorations = useRef<monaco.editor.IEditorDecorationsCollection | null>(null);
  const dropCleanupRef = useRef<(() => void) | null>(null);
  const keyDisposable = useRef<monaco.IDisposable | null>(null);
  // Ref so the keydown handler always sees the latest callback.
  const submitOnEnterRef = useRef(submitOnEnter);
  const readOnlyRef = useRef(readOnly);
  useEffect(() => {
    submitOnEnterRef.current = submitOnEnter;
  }, [submitOnEnter]);
  useEffect(() => {
    readOnlyRef.current = readOnly;
  }, [readOnly]);
  // Ref so the completion provider — registered once at mount — always
  // sees the latest mentionProvider without needing to unregister.
  const mentionProviderRef = useRef(mentionProvider);
  useEffect(() => {
    mentionProviderRef.current = mentionProvider;
  }, [mentionProvider]);

  // Template completion list: built-in registry names plus any custom
  // templates inlined in the active doc's frontmatter (`doc.customTemplates`
  // — the same set that actually renders via `{[name]}`). Held in a ref
  // (like mentionProvider above) so the once-registered provider always
  // reads the latest set — custom templates created after mount must show
  // up without re-mounting Monaco.
  const docCustomTemplates = doc?.customTemplates;
  const templateEntriesRef = useRef<{ name: string; detail: string }[]>([]);
  useEffect(() => {
    const builtIns = builtInTagEntries();
    const seen = new Set(builtIns.map((b) => b.name));
    const custom = (docCustomTemplates ?? [])
      .filter((t) => !seen.has(t.name))
      .map((t) => ({
        name: t.name,
        detail: t.label ? `Custom — ${t.label}` : 'Custom template',
      }));
    templateEntriesRef.current = [...builtIns, ...custom];
  }, [docCustomTemplates]);

  const handleBeforeMount: BeforeMount = useCallback((monaco) => {
    monaco.editor.defineTheme('squisq-light', {
      base: 'vs',
      inherit: true,
      rules: [],
      colors: {
        'editorGutter.background': SQUISQ_LIGHT_GUTTER,
        'editorOverviewRuler.background': SQUISQ_LIGHT_GUTTER,
        'editorOverviewRuler.border': SQUISQ_LIGHT_SEAM,
        'minimap.background': SQUISQ_LIGHT_GUTTER,
      },
    });
    monaco.editor.defineTheme('squisq-dark', {
      base: 'vs-dark',
      inherit: true,
      rules: [],
      colors: {
        'editorGutter.background': SQUISQ_DARK_GUTTER,
        'editorOverviewRuler.background': SQUISQ_DARK_GUTTER,
        'editorOverviewRuler.border': SQUISQ_DARK_SEAM,
        'minimap.background': SQUISQ_DARK_GUTTER,
      },
    });
  }, []);

  const handleMount: OnMount = useCallback(
    (editor, monaco) => {
      editorRef.current = editor;
      registerMarkdownAccessoryFolding(monaco);
      setMonacoEditor(editor);
      const selection = fallbackSelection.current;
      const model = editor.getModel();
      if (selection && model) {
        const start = model.getPositionAt(selection.start);
        const end = model.getPositionAt(selection.end);
        editor.setSelection({
          startLineNumber: start.lineNumber,
          startColumn: start.column,
          endLineNumber: end.lineNumber,
          endColumn: end.column,
        });
        fallbackSelection.current = null;
      }
      editor.focus();

      // Dispose any previous completion provider (from a prior mount)
      completionDisposable.current?.dispose();
      completionDisposable.current = null;
      wikiCompletionDisposable.current?.dispose();
      wikiCompletionDisposable.current = null;
      mentionCompletionDisposable.current?.dispose();
      mentionCompletionDisposable.current = null;
      iconCompletionDisposable.current?.dispose();
      iconCompletionDisposable.current = null;
      attrCompletionDisposable.current?.dispose();
      attrCompletionDisposable.current = null;

      // Register the `{[template]}` completion provider only for markdown
      // files — it's meaningless for TypeScript, JSON, Python, etc.
      if (language === 'markdown') {
        completionDisposable.current = monaco.languages.registerCompletionItemProvider('markdown', {
          triggerCharacters: ['['],
          provideCompletionItems(model: monaco.editor.ITextModel, position: monaco.Position) {
            if (!ownsMonacoModel(editor, model)) return { suggestions: [] };
            if (isMarkdownFencedCodeModelLine(model, position.lineNumber)) {
              return { suggestions: [] };
            }
            const lineContent = model.getLineContent(position.lineNumber);

            // Only trigger inside a heading line that has {[ before the cursor
            if (!/^#{1,6}\s/.test(lineContent)) return { suggestions: [] };

            const textBeforeCursor = lineContent.substring(0, position.column - 1);
            const textAfterCursor = lineContent.substring(position.column - 1);
            const bracketIdx = textBeforeCursor.lastIndexOf('{[');
            if (bracketIdx === -1) return { suggestions: [] };

            // Template names are the FIRST token after `{[`. Once a space
            // follows the name we're in the `key=value` attribute region —
            // the attribute provider handles that, so bail here to avoid
            // offering template names mid-attribute.
            if (/\s/.test(textBeforeCursor.slice(bracketIdx + 2))) return { suggestions: [] };

            // When Monaco's bracket auto-pair has already produced the
            // closing `]}` we just leave it in place and skip the
            // suffix — otherwise accepting `sectionHeader` on
            // `{[gi]}` would yield `{[sectionHeader]}]}`.
            const closingMatch = textAfterCursor.match(/^\]\}/);
            const suffix = closingMatch ? '' : ']}';

            const startCol = bracketIdx + 3; // after {[
            const range = new monaco.Range(
              position.lineNumber,
              startCol,
              position.lineNumber,
              position.column,
            );

            const suggestions = templateEntriesRef.current.map(({ name, detail }) => ({
              label: name,
              filterText: name,
              kind: monaco.languages.CompletionItemKind.Value,
              insertText: name + suffix,
              range,
              detail,
              sortText: name,
            }));

            return { suggestions };
          },
        });

        wikiCompletionDisposable.current = monaco.languages.registerCompletionItemProvider(
          'markdown',
          {
            triggerCharacters: ['[', '/'],
            async provideCompletionItems(model, position, _context, token) {
              const provider = wikiLinksRef.current;
              if (
                !ownsMonacoModel(editor, model) ||
                readOnlyRef.current ||
                !provider?.suggest ||
                isMarkdownFencedCodeModelLine(model, position.lineNumber)
              )
                return { suggestions: [] };
              const line = model.getLineContent(position.lineNumber);
              const match = wikiQueryAt(line.slice(0, position.column - 1));
              if (!match) return { suggestions: [] };
              const version = model.getVersionId();
              try {
                const items = validWikiSuggestions(await provider.suggest(match.query));
                if (
                  token.isCancellationRequested ||
                  model.isDisposed() ||
                  model.getVersionId() !== version ||
                  wikiLinksRef.current !== provider
                )
                  return { suggestions: [] };
                const closing = line.slice(position.column - 1).startsWith(']]') ? 2 : 0;
                const range = new monaco.Range(
                  position.lineNumber,
                  match.from + 1,
                  position.lineNumber,
                  position.column + closing,
                );
                return {
                  incomplete: true,
                  suggestions: items.map((item, index) => ({
                    label: item.label,
                    kind:
                      item.kind === 'folder'
                        ? monaco.languages.CompletionItemKind.Folder
                        : monaco.languages.CompletionItemKind.File,
                    insertText: `[[${item.target}${item.kind === 'folder' ? '' : ']]'}`,
                    filterText: `[[${item.target}`,
                    range,
                    sortText: String(index).padStart(2, '0'),
                    ...(item.kind === 'folder'
                      ? {
                          command: {
                            id: 'editor.action.triggerSuggest',
                            title: 'Articles in folder',
                          },
                        }
                      : {}),
                  })),
                };
              } catch {
                return { suggestions: [] };
              }
            },
          },
        );

        // `@mention` completion — queries the shared MentionProvider, on its
        // own trigger character (`@`, not `[`).
        mentionCompletionDisposable.current = monaco.languages.registerCompletionItemProvider(
          'markdown',
          {
            triggerCharacters: ['@'],
            async provideCompletionItems(model, position) {
              if (!ownsMonacoModel(editor, model)) return { suggestions: [] };
              const provider = mentionProviderRef.current;
              if (!provider) return { suggestions: [] };
              const lineContent = model.getLineContent(position.lineNumber);
              const textBeforeCursor = lineContent.substring(0, position.column - 1);
              const atIdx = textBeforeCursor.lastIndexOf('@');
              if (atIdx === -1) return { suggestions: [] };
              // `@` must be at line start or preceded by whitespace/punct —
              // skip e.g. email addresses like `foo@bar`.
              if (atIdx > 0) {
                const prevChar = textBeforeCursor[atIdx - 1];
                if (!/[\s\p{P}]/u.test(prevChar)) return { suggestions: [] };
              }
              const query = textBeforeCursor.slice(atIdx + 1);
              // Only fire for short queries — once the user has typed
              // a full word, the popover gets noisy.
              if (query.length > 40) return { suggestions: [] };
              if (/\s/.test(query)) return { suggestions: [] };

              let candidates;
              try {
                candidates = await provider(query);
              } catch {
                return { suggestions: [] };
              }

              const range = new monaco.Range(
                position.lineNumber,
                atIdx + 1,
                position.lineNumber,
                position.column,
              );

              return {
                suggestions: candidates.map((c) => ({
                  label: `@${c.label}`,
                  kind: monaco.languages.CompletionItemKind.User,
                  insertText: `@[${c.label}](${c.scheme}:${c.id}) `,
                  range,
                  ...(c.description ? { detail: c.description } : {}),
                  sortText: c.label,
                })),
              };
            },
          },
        );

        // FontAwesome icon completion. Fires inside any `{[…]}` opener
        // anywhere in the doc (not just headings — icons are inline).
        // Suggestions cover the whole FA Free catalog filtered by the
        // partial token; we cap at 50 to keep the popup readable. The
        // template provider above still handles heading lines, so on
        // a `## Title {[…]}` the user sees both template names AND
        // icons interleaved by the regular Monaco filter.
        iconCompletionDisposable.current = monaco.languages.registerCompletionItemProvider(
          'markdown',
          {
            triggerCharacters: ['['],
            provideCompletionItems(model, position) {
              if (!ownsMonacoModel(editor, model)) return { suggestions: [] };
              if (isMarkdownFencedCodeModelLine(model, position.lineNumber)) {
                return { suggestions: [] };
              }
              const lineContent = model.getLineContent(position.lineNumber);
              const textBeforeCursor = lineContent.substring(0, position.column - 1);
              const textAfterCursor = lineContent.substring(position.column - 1);
              const bracketIdx = textBeforeCursor.lastIndexOf('{[');
              if (bracketIdx === -1) return { suggestions: [] };
              // Bail if any `]` already closes this annotation between
              // `{[` and the cursor — we'd be past the token, not in it.
              const between = textBeforeCursor.slice(bracketIdx + 2);
              if (between.includes(']')) return { suggestions: [] };
              // Tokens are alphanumeric + `-_:`; anything else means
              // we're not inside an icon (probably a code/link bracket).
              if (between && !/^[a-zA-Z0-9_:-]*$/.test(between)) {
                return { suggestions: [] };
              }
              const query = between.toLowerCase();

              // When Monaco's bracket auto-pair has already produced a
              // closing `]}` we don't want to insert another — but we
              // also don't want to consume the existing one, since
              // then we'd have to re-emit it and the round-trip is
              // brittle. Leave the closing in place and just insert
              // the bare token; if no closing exists yet, append it.
              const closingMatch = textAfterCursor.match(/^\]\}/);
              const suffix = closingMatch ? '' : ']}';

              const range = new monaco.Range(
                position.lineNumber,
                bracketIdx + 3, // after `{[`
                position.lineNumber,
                position.column,
              );

              const top = suggestIcons(query, 50);
              return {
                suggestions: top.map((m, i) => ({
                  // Embed the FA codepoint as the first character of
                  // the label. CSS targets the suggest widget with
                  // FontAwesome as a font fallback, so the codepoint
                  // renders as the glyph and the name renders in the
                  // editor's normal font.
                  label: {
                    label: `${iconGlyph(m.entry)}  ${m.token}`,
                    description: `fa-${m.entry.family}`,
                  },
                  // `filterText` excludes the glyph + spacing so Monaco
                  // filters against the actual icon name only.
                  filterText: m.token,
                  kind: monaco.languages.CompletionItemKind.Constant,
                  insertText: `${m.token}${suffix}`,
                  range,
                  detail: m.entry.label,
                  // Documentation pane (rendered when Monaco's
                  // suggestion preview is expanded) shows a large
                  // version of the glyph alongside the canonical token.
                  documentation: {
                    value: `<i class="fa-${m.entry.family} fa-${m.entry.name}" style="font-size: 2em; display: inline-block; margin-right: 8px; vertical-align: middle"></i> **${m.token}** *(${m.entry.label})*`,
                    isTrusted: true,
                    supportHtml: true,
                  },
                  // Sort key: 1-digit score prefix keeps "starts with"
                  // matches above "contains" / keyword matches.
                  sortText: `${m.score}${String(i).padStart(4, '0')}`,
                })),
              };
            },
          },
        );

        // `{[name key=value]}` block-meta attribute completion. Fires on
        // heading lines once the cursor is past the template name (the
        // first token), where attributes like `transition=` apply to the
        // block. Two modes:
        //   - bare token   → suggest attribute KEYS (insert `key=`)
        //   - after `key=` → suggest that key's VALUES, when it has a
        //     closed set (e.g. transition / transitionDirection)
        // The descriptor list comes from core so keys and value enums stay
        // in lockstep with what `coerceAnnotationValues` actually accepts.
        attrCompletionDisposable.current = monaco.languages.registerCompletionItemProvider(
          'markdown',
          {
            triggerCharacters: ['=', ' '],
            provideCompletionItems(model, position) {
              if (!ownsMonacoModel(editor, model)) return { suggestions: [] };
              if (isMarkdownFencedCodeModelLine(model, position.lineNumber)) {
                return { suggestions: [] };
              }
              const lineContent = model.getLineContent(position.lineNumber);
              // Block-meta attributes only mean something on a heading's
              // template annotation — same gate as the template provider.
              if (!/^#{1,6}\s/.test(lineContent)) return { suggestions: [] };

              const textBeforeCursor = lineContent.substring(0, position.column - 1);
              const bracketIdx = textBeforeCursor.lastIndexOf('{[');
              if (bracketIdx === -1) return { suggestions: [] };

              // Bail if a `]` already closed the annotation before the
              // cursor — we'd be past it, not inside the attribute list.
              const innerBefore = textBeforeCursor.slice(bracketIdx + 2);
              if (innerBefore.includes(']')) return { suggestions: [] };
              // The first token is the template name; attributes only begin
              // after a whitespace separator. No space yet → still the name.
              if (!/\s/.test(innerBefore)) return { suggestions: [] };

              // Current token = run of non-whitespace ending at the cursor.
              const lastWsMatch = innerBefore.match(/\s(\S*)$/);
              const currentToken = lastWsMatch ? lastWsMatch[1] : '';
              const tokenStartCol = position.column - currentToken.length;

              const eqIdx = currentToken.indexOf('=');
              if (eqIdx >= 0) {
                // ── Value mode: `key=<partial>` ──
                const key = currentToken.slice(0, eqIdx);
                const descriptor = BLOCK_META_KEY_DESCRIPTORS.find((d) => d.key === key);
                if (!descriptor?.values) return { suggestions: [] };
                const range = new monaco.Range(
                  position.lineNumber,
                  tokenStartCol + eqIdx + 1, // after `=`
                  position.lineNumber,
                  position.column,
                );
                return {
                  suggestions: descriptor.values.map((value, i) => ({
                    label: value,
                    filterText: value,
                    kind: monaco.languages.CompletionItemKind.EnumMember,
                    insertText: value,
                    range,
                    detail: descriptor.description,
                    sortText: String(i).padStart(4, '0'),
                  })),
                };
              }

              // ── Key mode: suggest attribute names not already present ──
              // Collect keys already set anywhere in the annotation so we
              // don't re-offer them; keep the key under the cursor eligible
              // so re-editing an existing `key=` still suggests it.
              const afterBracket = lineContent.slice(bracketIdx + 2);
              const closeIdx = afterBracket.indexOf(']}');
              const fullInner = closeIdx === -1 ? afterBracket : afterBracket.slice(0, closeIdx);
              const present = new Set(
                tokenizeAttrTokens(fullInner)
                  .map((t) => {
                    const i = t.indexOf('=');
                    return i > 0 ? t.slice(0, i) : null;
                  })
                  .filter((k): k is string => k != null),
              );
              present.delete(currentToken);

              const range = new monaco.Range(
                position.lineNumber,
                tokenStartCol,
                position.lineNumber,
                position.column,
              );
              const suggestions = BLOCK_META_KEY_DESCRIPTORS.filter((d) => !present.has(d.key)).map(
                (d, i) => ({
                  label: d.key,
                  filterText: d.key,
                  kind: monaco.languages.CompletionItemKind.Property,
                  insertText: `${d.key}=`,
                  range,
                  detail: d.values ? d.description : `${d.description} — ${d.valueHint}`,
                  sortText: String(i).padStart(4, '0'),
                  // Closed-set keys chain straight into their value list.
                  ...(d.values
                    ? { command: { id: 'editor.action.triggerSuggest', title: '' } }
                    : {}),
                }),
              );
              return { suggestions };
            },
          },
        );
      }

      // Chat-composer mode: intercept Enter before Monaco inserts a newline.
      // Cmd/Ctrl+Enter falls through so the native newline still works.
      keyDisposable.current?.dispose();
      keyDisposable.current = editor.onKeyDown((e) => {
        if (e.keyCode !== monaco.KeyCode.Enter) return;
        if (!submitOnEnterRef.current) return;
        if (e.metaKey || e.ctrlKey || e.shiftKey || e.altKey) return;
        // A highlighted suggestion takes Enter. Monaco has no public way to ask.
        if (editor.getDomNode()?.querySelector('.suggest-widget .monaco-list-row.focused')) return;
        e.preventDefault();
        e.stopPropagation();
        submitOnEnterRef.current();
      });

      // Attach native drop listeners for in-app MediaBin drags. Monaco's own
      // drop handling doesn't know about our custom MIME type, so we insert
      // the appropriate image, playable-media, or file reference explicitly.
      dropCleanupRef.current?.();
      const domNode = editor.getDomNode();
      if (domNode) {
        const onDragOver = (e: DragEvent) => {
          const dt = e.dataTransfer;
          if (canHandleSquisqMediaDrop(readOnlyRef.current, dt)) {
            e.preventDefault();
            dt!.dropEffect = 'copy';
          }
        };
        const onDrop = (e: DragEvent) => {
          if (!canHandleSquisqMediaDrop(readOnlyRef.current, e.dataTransfer)) return;
          const dt = e.dataTransfer;
          if (!dt) return;
          const raw = dt.getData(SQUISQ_MEDIA_MIME);
          if (!raw) return;
          const payload = parseSquisqMediaPayload(raw);
          if (!payload) return;

          e.preventDefault();
          e.stopPropagation();

          const target = editor.getTargetAtClientPoint(e.clientX, e.clientY);
          const position = target?.position ?? editor.getPosition();
          if (!position) return;

          const markdown = buildSquisqMediaReference(payload);
          editor.executeEdits('squisq-media-drop', [
            {
              range: new monaco.Range(
                position.lineNumber,
                position.column,
                position.lineNumber,
                position.column,
              ),
              text: markdown,
              forceMoveMarkers: true,
            },
          ]);
          editor.focus();
        };
        domNode.addEventListener('dragover', onDragOver, true);
        domNode.addEventListener('drop', onDrop, true);
        dropCleanupRef.current = () => {
          domNode.removeEventListener('dragover', onDragOver, true);
          domNode.removeEventListener('drop', onDrop, true);
        };
      }
    },
    [setMonacoEditor, language],
  );

  // Unregister on unmount
  useEffect(() => {
    return () => {
      setMonacoEditor(null);
      completionDisposable.current?.dispose();
      completionDisposable.current = null;
      wikiCompletionDisposable.current?.dispose();
      wikiCompletionDisposable.current = null;
      mentionCompletionDisposable.current?.dispose();
      mentionCompletionDisposable.current = null;
      iconCompletionDisposable.current?.dispose();
      iconCompletionDisposable.current = null;
      attrCompletionDisposable.current?.dispose();
      attrCompletionDisposable.current = null;
      iconGlyphDecorations.current?.clear();
      iconGlyphDecorations.current = null;
      dropCleanupRef.current?.();
      dropCleanupRef.current = null;
      keyDisposable.current?.dispose();
      keyDisposable.current = null;
    };
  }, [setMonacoEditor]);

  const handleChange: OnChange = useCallback(
    (value) => {
      // A read-only editor changes only when a text is loaded into it.
      if (isExternalUpdate.current || readOnlyRef.current) return;
      if (value !== undefined) {
        shownSource.current = value;
        setEditorSource(value);
      }
    },
    [setEditorSource],
  );

  // The source also changes from outside (a host, a setting). <Editor> has
  // loaded the text by now, as one undoable edit; setValue, which clears the
  // undo history, is only for a text it did not load.
  useEffect(() => {
    const editor = editorRef.current;
    const previous = shownSource.current;
    shownSource.current = editorSource;
    if (!editor || sameModelText(previous, editorSource)) return;
    if (!sameModelText(editor.getValue(), editorSource)) {
      isExternalUpdate.current = true;
      editor.setValue(editorSource);
      isExternalUpdate.current = false;
    }
    // Another text opens with its summaries folded; a setting written to the
    // frontmatter leaves the author's folding alone.
    if (!sameModelText(stripFrontmatter(previous).body, stripFrontmatter(editorSource).body)) {
      refoldAccessoryBlocks(editor);
    }
  }, [editorSource]);

  // ── Inline FontAwesome glyph decorations ────────────
  // Walk the markdown source on every change, find each resolvable
  // `{[icon-name]}` span, and overlay the actual glyph (via Monaco's
  // `before:` content decoration) just before the brackets. The CSS
  // classes `.fa-glyph-decoration-<family>` set the per-family font
  // and weight; the codepoint character is the decoration's content.
  useEffect(() => {
    // State, not the ref: the editor mounts after this effect first runs.
    const editor = monacoEditor;
    // `monacoNs` is read from the lazy loader's state rather than a
    // top-level import. Re-run when it transitions from null → loaded
    // so decorations show up the moment monaco is in hand.
    if (!editor || !monacoNs) return;
    if (language !== 'markdown') return;
    const model = editor.getModel();
    if (!model) return;

    const decorations: monaco.editor.IModelDeltaDecoration[] = [];
    const lines = model.getLineCount();
    const fencedLines = getCachedMarkdownFencedCodeLineMask(model);
    const re = /\{\[([a-zA-Z0-9_:-]+)\]\}/g;
    for (let line = 1; line <= lines; line++) {
      if (fencedLines[line - 1]) continue;
      const text = model.getLineContent(line);
      re.lastIndex = 0;
      let match: RegExpExecArray | null;
      while ((match = re.exec(text)) !== null) {
        const icon = resolveInlineIcon(match[1]);
        if (!icon) continue;
        const glyph = iconGlyph(icon);
        if (!glyph) continue;
        // Position the decoration as a zero-width range at the `{`
        // of the matched token. `before.contentText` renders the
        // glyph as content prepended visually to that position.
        const col = match.index + 1; // Monaco columns are 1-based
        decorations.push({
          range: new monacoNs.Range(line, col, line, col),
          options: {
            showIfCollapsed: true,
            before: {
              content: glyph,
              inlineClassName: `fa-glyph-decoration-${icon.family}`,
            },
          },
        });
      }
    }

    if (!iconGlyphDecorations.current) {
      iconGlyphDecorations.current = editor.createDecorationsCollection(decorations);
    } else {
      iconGlyphDecorations.current.set(decorations);
    }
  }, [editorSource, language, monacoEditor, monacoNs]);

  const effectiveTheme = SQUISQ_THEMES[monacoTheme] ?? monacoTheme;

  // Wait for the lazy monaco namespace + `loader.config()` to settle
  // before mounting `<Editor>`. Without this gate, the @monaco-editor/
  // react singleton loader would fall back to its built-in CDN fetch
  // for any consumer that hasn't aliased monaco-editor — which is the
  // exact regression the lazy-loading move is meant to avoid.
  if (!monacoReady) {
    return (
      <textarea
        className={className}
        aria-label={ariaLabel}
        aria-busy={!monacoFailed}
        autoFocus
        readOnly={readOnly}
        spellCheck={false}
        value={editorSource}
        onChange={(event) => {
          if (!readOnly) setEditorSource(event.currentTarget.value);
        }}
        onSelect={(event) => {
          fallbackSelection.current = {
            start: event.currentTarget.selectionStart,
            end: event.currentTarget.selectionEnd,
          };
        }}
        onKeyDown={(event) => {
          if (
            event.key === 'Enter' &&
            submitOnEnterRef.current &&
            !event.metaKey &&
            !event.ctrlKey &&
            !event.shiftKey &&
            !event.altKey
          ) {
            event.preventDefault();
            event.stopPropagation();
            submitOnEnterRef.current();
          }
        }}
        style={{
          width: '100%',
          height: '100%',
          boxSizing: 'border-box',
          resize: 'none',
          border: 0,
          outline: 0,
          padding: '12px 22px',
          background: 'var(--squisq-editor-background)',
          color: 'var(--squisq-editor-foreground)',
          fontFamily: 'var(--squisq-code-font, monospace)',
          fontSize,
          lineHeight: 1.5,
          whiteSpace: wordWrap === 'off' ? 'pre' : 'pre-wrap',
          overflowWrap: wordWrap === 'off' ? 'normal' : 'anywhere',
        }}
        data-testid="raw-editor"
        data-monaco-loading
      />
    );
  }

  return (
    <div
      ref={setEditorHost}
      className={className}
      style={
        {
          width: '100%',
          height: '100%',
          ['--squisq-raw-editor-breathing' as string]: `${breathing}px`,
          ['--squisq-raw-editor-number-inset' as string]: `${numberInset}px`,
        } as CSSProperties
      }
      data-testid="raw-editor"
    >
      <Editor
        defaultLanguage={language}
        value={editorSource}
        theme={effectiveTheme}
        beforeMount={handleBeforeMount}
        onMount={handleMount}
        onChange={handleChange}
        options={{
          ariaLabel,
          fontSize,
          wordWrap,
          minimap: { enabled: minimap },
          lineNumbers: 'on',
          scrollBeyondLastLine: false,
          automaticLayout: true,
          tabSize: 2,
          renderWhitespace: 'selection',
          bracketPairColorization: { enabled: true },
          guides: { indentation: true },
          padding: { top: 12, bottom: 12 },
          // Markdown's tokenizer classifies most body text as "string"
          // or "comment" context, which suppresses `quickSuggestions`
          // by default. Enable in all three so our `{[icon]}` and
          // `@mention` typeaheads keep firing as the user types past
          // the trigger character.
          quickSuggestions: { other: true, comments: true, strings: true },
          suggestOnTriggerCharacters: true,
          // See FULL_GUTTER. Never pad `.view-lines` in CSS instead: that
          // shifts the text but not the cursors layer, so the cursor drifts
          // left of the model column.
          ...gutterOptions,
          // EditorShell owns one consistent, host-extensible menu across
          // Source, Write, and Preview. Proofing still intercepts squiggles.
          contextmenu: !contextMenuOwnedByShell,
          // Slide summaries (accessory blocks) open folded; see
          // monacoMarkdownFolding.ts.
          foldingImportsByDefault: true,
          readOnly,
          domReadOnly: readOnly,
        }}
      />
    </div>
  );
}
