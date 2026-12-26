/**
 * Proofing orchestration — the one place that coordinates the engine
 * provider, the two editor surfaces, and the doc-level settings.
 *
 * Coordination contract (see docs/proofing.md for the host view):
 *  - findings are PER VIEW: the Write pass lints the Tiptap document's
 *    own text (which differs from the source when wrap-policy unwraps
 *    prose), the Source pass lints `model.getValue()` — never a shared
 *    offset space, and each blanks the machine vocabulary its own
 *    surface expresses (`{[…]}` annotations in both; code as a mark in
 *    Write, as fences and backtick spans in Source);
 *  - one debounced (450 ms) single-flight pass at a time, with a dirty
 *    flag coalescing anything that arrives mid-flight into exactly one
 *    trailing pass; stale results (doc changed under the pass) are
 *    discarded — mapped decorations keep tracking edits meanwhile;
 *  - enable state resolves `session override ?? doc frontmatter ??
 *    host default`, and the session override resets whenever the
 *    frontmatter value changes; the host's spelling/grammar category
 *    preferences sit outside that stack — they filter findings, and
 *    turning both off is equivalent to disabling proofing;
 *  - the engine loads only once a markdown doc is actually active with
 *    proofing effective — passing the capability alone fetches nothing.
 */

import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import type { editor as MonacoEditorNs } from 'monaco-editor';
import {
  blankProtectedSpans,
  buildJoinedText,
  formatProofDictionary,
  mapJoinedSpanToSegment,
  readProofingSettings,
  type ProofDialect,
  type ProofFinding,
} from '@bendyline/squisq/proof';
import { parseFrontmatter, setFrontmatterValues } from '@bendyline/squisq/markdown';
import { PROOF_FRONTMATTER_KEYS } from '@bendyline/squisq/proof';
import { useEditorContext, type EditorView } from '../EditorContext';
import { FRONTMATTER_RE } from '../frontmatter';
import { sourceWikiLink } from '../wikiLinkEditing';
import type { ProofingDocumentRef, ProofingProvider } from './types';
import {
  clearTiptapProofingDecorations,
  proofingDecorationAt,
  proofingDecorationById,
  updateTiptapProofingDecorations,
  type TiptapProofDecoration,
} from './ProofingExtension';
import { isTapClick, proofingTapTarget, trackTapPointers } from './proofingTap';
import { collectTextblockRuns, resolveRunOffsets } from './writeViewText';
import {
  buildMonacoProofDecorations,
  findingIndexAtPosition,
  proofDecorationOptions,
} from './sourceViewDecorations';

const ATOM_PLACEHOLDER = String.fromCharCode(0);
const LINT_DEBOUNCE_MS = 450;
/** Dwell before the Write view explains a squiggle, matching Monaco's hover feel. */
const HOVER_DELAY_MS = 300;
/**
 * Grace period before a hover card closes once the pointer leaves the
 * squiggle. The card carries buttons, so the pointer has to be able to
 * cross the gap to reach them — every dismissal path is delayed by this
 * except the deliberate ones (a click in the text, a scroll).
 */
const HOVER_CLOSE_DELAY_MS = 260;

/**
 * Which document's ignore set an engine currently holds.
 *
 * Ignored findings are per-document, but an engine instance is often
 * shared — one warm provider across a host's shells, and across every
 * document opened in them. Rather than assume exclusivity, each pass
 * checks whether the engine's ignore set still belongs to the document
 * about to be linted and re-syncs only when it doesn't. With one shell
 * on one document (the common case) this costs a string comparison and
 * no engine calls.
 */
const engineIgnoreOwner = new WeakMap<ProofingProvider, string>();

/** One lint call. Finding ids are only valid for an engine's latest one. */
interface LintCall {
  text: string;
  language: 'plaintext' | 'markdown';
}
const engineLastLint = new WeakMap<ProofingProvider, LintCall>();

/** The dialect a document last gave an engine, which a shared engine keeps. */
const engineDialect = new WeakMap<ProofingProvider, ProofDialect>();

const engineQueue = new WeakMap<ProofingProvider, Promise<unknown>>();

/**
 * Run engine work that needs one document's ignore set throughout, after the
 * work already waiting. Without this, a shell sharing the engine could load
 * its own set between another's ignoring a finding and exporting the result.
 */
function withEngine<T>(provider: ProofingProvider, work: () => Promise<T>): Promise<T> {
  const result = (engineQueue.get(provider) ?? Promise.resolve()).then(work);
  engineQueue.set(
    provider,
    result.catch(() => undefined),
  );
  return result;
}

/** Host preference for which finding tiers are surfaced. */
interface ProofingCategoryFilter {
  spelling: boolean;
  grammar: boolean;
}

/**
 * Whether a finding survives the host's category preferences. `style`
 * rides with `grammar`: both are "the words are spelled right, the
 * writing could be better", and no host has asked to split them.
 */
function categoryEnabled(finding: ProofFinding, filter: ProofingCategoryFilter): boolean {
  return finding.category === 'spelling' ? filter.spelling : filter.grammar;
}

/**
 * The rendered span of a finding's squiggle — its first, when marks split
 * the flagged text across several.
 */
function findSquiggle(root: HTMLElement, findingId: string): HTMLElement | null {
  for (const span of root.querySelectorAll<HTMLElement>('[data-proof-id]')) {
    if (span.getAttribute('data-proof-id') === findingId) return span;
  }
  return null;
}

/** A squiggle's on-screen box, in client coordinates. */
interface SquiggleRect {
  left: number;
  top: number;
  bottom: number;
}

/**
 * How far a finger may drift, and how long it may rest, and still have made
 * a tap rather than a scroll or a long press. Monaco swallows a tap's
 * `click`, so the Source view tells one from its pointer events.
 */
const TAP_SLOP_PX = 10;
const TAP_MAX_MS = 500;

export type ProofingStatus = 'idle' | 'loading' | 'ready' | 'error';

export interface ProofingMenuAnchor {
  findingId: string;
  x: number;
  y: number;
  /**
   * The link the squiggle sits in, when a finger or pen raised the menu and
   * the host opens links. The menu then offers "Open link".
   */
  linkHref?: string;
}

/**
 * The squiggle a card explains, anchored on the RECT of its rendered span
 * rather than the pointer — the card should sit under the flagged word, not
 * wherever in it the cursor happened to stop.
 */
export interface ProofingHoverAnchor {
  findingId: string;
  left: number;
  top: number;
  bottom: number;
  /**
   * What raised the card. A hovered card closes when the pointer wanders off
   * or the page scrolls; a tapped one stays with its word until the reader
   * dismisses it, because a finger has no pointer to leave resting on it.
   */
  trigger: 'hover' | 'tap';
  /**
   * The link the tapped squiggle sits in, when the host opens links. The tap
   * raised this card instead of following it, so the card offers it.
   */
  linkHref?: string;
}

export interface UseProofingOptions {
  /**
   * The host opens links (`EditorShell`'s `onLinkClick`). A finger's tap on a
   * squiggled link then raises the card with the link attached rather than
   * leaving the link to whatever the surface does with it.
   */
  canOpenLinks?: boolean;
}

export interface ProofingState {
  status: ProofingStatus;
  errorMessage: string | null;
  /** Effective enable state (session ?? frontmatter ?? host default). */
  enabled: boolean;
  /** Flip the session override (View menu toggle). */
  setEnabled: (enabled: boolean) => void;
  panelVisible: boolean;
  setPanelVisible: (visible: boolean) => void;
  /** Findings of the most recent pass, in document order. */
  findings: ProofFinding[];
  activeFindingId: string | null;
  /** Jump the editor to a finding and mark it active. */
  selectFinding: (findingId: string) => void;
  nextFinding: () => void;
  prevFinding: () => void;
  applySuggestion: (findingId: string, suggestionIndex: number) => void;
  ignoreFinding: (findingId: string) => void;
  /**
   * Accept the word app-wide — handed to the host's dictionary storage
   * via the provider. Writes nothing to the document.
   */
  addToAppDictionary: (findingId: string) => void;
  /**
   * Accept the word for THIS document only, by appending it to the
   * doc's `squisq-proof-dictionary` frontmatter. Kept separate from the
   * app dictionary so authors always know when a word is being tracked
   * inside the file itself.
   */
  addToDocWordList: (findingId: string) => void;
  /** False when the host wired no app-level dictionary storage. */
  canAddToAppDictionary: boolean;
  /**
   * The finding squiggled at a client point in `view`, or null. A mouse
   * right-click goes to the shell's editor menu, which asks here so it can
   * lead with that finding's suggestions above its own actions.
   */
  findingAtPoint: (view: EditorView, clientX: number, clientY: number) => string | null;
  /**
   * Open the suggestions menu at client coordinates — for the menu key and a
   * finger's long press on a squiggle, and the hover card's "More".
   */
  openMenu: (anchor: ProofingMenuAnchor) => void;
  closeMenu: () => void;
  menuAnchor: ProofingMenuAnchor | null;
  /** The squiggle currently explained by the hover card, if any. */
  hoverAnchor: ProofingHoverAnchor | null;
  closeHover: () => void;
  /**
   * The pointer entered the hover card — cancel the close armed when it
   * left the squiggle. Without this pair the card could not be clicked:
   * reaching for a button would dismiss it.
   */
  holdHover: () => void;
  /** The pointer left the hover card — close it after the grace period. */
  releaseHover: () => void;
  /** Retry a failed engine load. */
  retrySetup: () => void;
}

/**
 * Null when the host injected no proofing capability — every proofing
 * surface renders nothing in that case.
 */
export function useProofing({
  canOpenLinks = false,
}: UseProofingOptions = {}): ProofingState | null {
  const {
    proofing,
    proofingDefaultEnabled,
    proofingSpellingEnabled,
    proofingGrammarEnabled,
    proofingIgnoreStore,
    articleId,
    fileName,
    markdownSource,
    setMarkdownSource,
    markdownDoc,
    readOnly,
    activeView,
    editorMode,
    tiptapEditor,
    monacoEditor,
    versioning,
    saveVersion,
  } = useEditorContext();

  const [status, setStatus] = useState<ProofingStatus>('idle');
  const [errorMessage, setErrorMessage] = useState<string | null>(null);
  const [sessionEnabled, setSessionEnabled] = useState<boolean | null>(null);
  const [panelVisible, setPanelVisible] = useState(false);
  const [findings, setFindings] = useState<ProofFinding[]>([]);
  const [findingsView, setFindingsView] = useState<EditorView>('wysiwyg');
  const [activeFindingId, setActiveFindingId] = useState<string | null>(null);
  const [menuAnchor, setMenuAnchor] = useState<ProofingMenuAnchor | null>(null);
  const [hoverAnchor, setHoverAnchor] = useState<ProofingHoverAnchor | null>(null);
  const [retryNonce, setRetryNonce] = useState(0);

  const providerRef = useRef<ProofingProvider | null>(null);
  const ownedRef = useRef(false);
  const statusRef = useRef<ProofingStatus>('idle');
  statusRef.current = status;

  const debounceRef = useRef<number | undefined>(undefined);
  const passIdRef = useRef(0);
  const inFlightRef = useRef(false);
  const dirtyRef = useRef(false);
  const collectionRef = useRef<MonacoEditorNs.IEditorDecorationsCollection | null>(null);
  const sourceOrderRef = useRef<string[]>([]);
  /** The lint call the findings on show came from. */
  const shownLintRef = useRef<LintCall | null>(null);
  const lastWriteDecorationsRef = useRef<TiptapProofDecoration[]>([]);

  // Hover-card lifecycle. Held at hook scope rather than inside the
  // tracking effect because the card itself steers it: entering the card
  // cancels the pending close, leaving it re-arms one.
  const hoverOpenTimerRef = useRef<number | undefined>(undefined);
  const hoverCloseTimerRef = useRef<number | undefined>(undefined);
  const hoveredFindingRef = useRef<string | null>(null);
  const hoverHeldRef = useRef(false);
  // The finding whose card a tap raised, while that card is up.
  const tapCardRef = useRef<string | null>(null);
  // The finding whose card the current press just put away: the click that
  // completes the press must not raise it again.
  const tapDismissedRef = useRef<string | null>(null);
  const canOpenLinksRef = useRef(canOpenLinks);
  canOpenLinksRef.current = canOpenLinks;
  // Set once the card lifecycle exists below; the lint pass above it calls
  // through here to keep a card or menu that is up attached to its squiggle.
  const carryFindingsRef = useRef<(successorOf: (id: string) => string | null) => void>(
    () => undefined,
  );

  // ── Settings & effective enable ─────────────────────────────────────
  const settings = useMemo(() => readProofingSettings(markdownDoc?.frontmatter), [markdownDoc]);
  // Both categories off is the same as off: no engine loads, nothing is
  // linted. It is a host preference, so it sits outside the
  // session/frontmatter/host-default stack rather than inside it.
  const anyCategoryEnabled = proofingSpellingEnabled || proofingGrammarEnabled;
  const enabled =
    proofing != null &&
    editorMode === 'markdown' &&
    anyCategoryEnabled &&
    (sessionEnabled ?? settings.enabled ?? proofingDefaultEnabled);

  // A Document Settings save must not be masked by a stale session toggle.
  const frontmatterEnabled = settings.enabled;
  useEffect(() => {
    setSessionEnabled(null);
  }, [frontmatterEnabled]);

  const markdownSourceRef = useRef(markdownSource);
  markdownSourceRef.current = markdownSource;
  const enabledRef = useRef(enabled);
  enabledRef.current = enabled;
  // Read inside the pass (which holds no reactive deps of its own), so a
  // preference flip takes effect on the re-lint the effect below schedules.
  const categoriesRef = useRef<ProofingCategoryFilter>({
    spelling: proofingSpellingEnabled,
    grammar: proofingGrammarEnabled,
  });
  categoriesRef.current = { spelling: proofingSpellingEnabled, grammar: proofingGrammarEnabled };
  const activeViewRef = useRef(activeView);
  activeViewRef.current = activeView;
  const tiptapRef = useRef(tiptapEditor);
  tiptapRef.current = tiptapEditor;
  const monacoRef = useRef(monacoEditor);
  monacoRef.current = monacoEditor;

  const resolveProvider = useCallback((): ProofingProvider | null => {
    if (!proofing) return null;
    // A factory makes one provider for the whole mount, so hosts may pass it
    // inline. An instance is the host's own, and the host may replace it.
    const replaced =
      typeof proofing === 'function' ? !ownedRef.current : providerRef.current !== proofing;
    if (!providerRef.current || replaced) {
      if (ownedRef.current) providerRef.current?.dispose();
      passIdRef.current += 1; // orphan any pass the previous provider has in flight
      ownedRef.current = typeof proofing === 'function';
      providerRef.current = typeof proofing === 'function' ? proofing() : proofing;
    }
    return providerRef.current;
  }, [proofing]);

  // ── Document-scoped ignore state ────────────────────────────────────
  const documentRef = useMemo<ProofingDocumentRef>(
    () => ({ articleId, fileName }),
    [articleId, fileName],
  );
  const documentKey = `${articleId}\u0000${fileName ?? ''}`;
  const documentRefRef = useRef(documentRef);
  documentRefRef.current = documentRef;
  const documentKeyRef = useRef(documentKey);
  documentKeyRef.current = documentKey;
  const dialectRef = useRef(settings.dialect);
  dialectRef.current = settings.dialect;
  const ignoreStoreRef = useRef(proofingIgnoreStore);
  ignoreStoreRef.current = proofingIgnoreStore;

  /**
   * Make the engine's ignore set match the active document. A no-op
   * when it already does; otherwise clears whatever the previous
   * document left behind and loads this one's state from the host.
   */
  const syncIgnoredState = useCallback(async (): Promise<void> => {
    const provider = providerRef.current;
    if (!provider) return;
    const key = documentKeyRef.current;
    if (engineIgnoreOwner.get(provider) === key) return;
    // Claim ownership before awaiting so a concurrent pass doesn't
    // duplicate the work.
    engineIgnoreOwner.set(provider, key);
    try {
      await provider.clearIgnored();
      const saved = await ignoreStoreRef.current?.load(documentRefRef.current);
      if (saved) await provider.importIgnored(saved);
    } catch (err: unknown) {
      // A failed sync must not wedge the feature — findings simply
      // show up un-ignored. Drop ownership so the next pass retries.
      engineIgnoreOwner.delete(provider);
      console.warn(
        'squisq proofing: could not restore ignored findings',
        err instanceof Error ? err.message : err,
      );
    }
  }, []);
  const syncIgnoredStateRef = useRef(syncIgnoredState);
  syncIgnoredStateRef.current = syncIgnoredState;

  // ── Clearing ────────────────────────────────────────────────────────
  const clearDecorations = useCallback(() => {
    const editor = tiptapRef.current;
    if (editor && !editor.isDestroyed) clearTiptapProofingDecorations(editor);
    collectionRef.current?.clear();
    sourceOrderRef.current = [];
    lastWriteDecorationsRef.current = [];
  }, []);

  // ── The lint pass ───────────────────────────────────────────────────
  const runPass = useCallback(async (): Promise<void> => {
    const provider = providerRef.current;
    if (!provider || statusRef.current !== 'ready' || !enabledRef.current) return;
    if (inFlightRef.current) {
      dirtyRef.current = true;
      return;
    }
    inFlightRef.current = true;
    const passId = ++passIdRef.current;

    /** Lint with this document's ignores and dialect — cheap when they are already set. */
    const lint = (call: LintCall): Promise<ProofFinding[]> =>
      withEngine(provider, async () => {
        await syncIgnoredStateRef.current();
        const previous = engineDialect.get(provider);
        // Without one of its own, a document only undoes what another one set.
        const dialect = dialectRef.current ?? (previous && (provider.defaultDialect ?? 'American'));
        if (dialect && dialect !== previous) {
          await provider.setDialect(dialect);
          engineDialect.set(provider, dialect);
        }
        engineLastLint.set(provider, call);
        return provider.lint(call.text, { language: call.language });
      });

    try {
      const view = activeViewRef.current;
      if (view === 'wysiwyg') {
        const editor = tiptapRef.current;
        if (!editor || editor.isDestroyed) return;
        const docSnapshot = editor.state.doc;
        const runs = collectTextblockRuns(docSnapshot);
        const blankedRuns = runs.map((run) => blankProtectedSpans(run.text));
        const joined = buildJoinedText(blankedRuns.map((blanked) => blanked.text));
        const call: LintCall = { text: joined.text, language: 'plaintext' };
        const results = await lint(call);
        if (passId !== passIdRef.current) return;
        if (editor.isDestroyed) return;
        if (editor.state.doc !== docSnapshot) {
          dirtyRef.current = true;
          return;
        }
        const decorated: TiptapProofDecoration[] = [];
        const kept: ProofFinding[] = [];
        for (const finding of results) {
          if (!categoryEnabled(finding, categoriesRef.current)) continue;
          const segment = mapJoinedSpanToSegment(joined, finding.start, finding.end);
          if (!segment) continue;
          const blanked = blankedRuns[segment.segmentIndex].blanked;
          if (blanked.some((r) => segment.start < r.end && segment.end > r.start)) continue;
          if (finding.originalText.includes(ATOM_PLACEHOLDER)) continue;
          const range = resolveRunOffsets(runs[segment.segmentIndex], segment.start, segment.end);
          if (!range) continue;
          decorated.push({
            findingId: finding.id,
            from: range.from,
            to: range.to,
            category: finding.category,
          });
          kept.push(finding);
        }
        // The engine issues finding ids per pass, so a card or menu that is up
        // names a finding this pass has just retired. Find where its squiggle
        // was before the decorations were replaced, and re-point it at
        // whatever this pass flagged in the same place.
        const before = editor.state;
        lastWriteDecorationsRef.current = decorated;
        updateTiptapProofingDecorations(editor, decorated);
        shownLintRef.current = call;
        setErrorMessage(null);
        setFindings(kept);
        setFindingsView('wysiwyg');
        carryFindingsRef.current((id) => {
          const was = proofingDecorationById(before, id);
          const successor = decorated.find(
            (decoration) =>
              decoration.from === was?.from &&
              decoration.to === was.to &&
              decoration.category === was.category,
          );
          return successor?.findingId ?? null;
        });
      } else if (view === 'raw') {
        const editor = monacoRef.current;
        const model = editor?.getModel();
        if (!editor || !model) return;
        const versionId = model.getVersionId();
        const source = model.getValue();
        // `markdownCode` only applies HERE: the Write pass lints plain text
        // whose code carries a mark instead of backticks, and blanks it
        // during collection (`writeViewText.ts`).
        const { text: blankedText, blanked } = blankProtectedSpans(source, {
          markdownCode: true,
        });
        const call: LintCall = { text: blankedText, language: 'markdown' };
        const results = await lint(call);
        if (passId !== passIdRef.current) return;
        if (monacoRef.current !== editor || editor.getModel() !== model) return;
        if (model.getVersionId() !== versionId) {
          dirtyRef.current = true;
          return;
        }
        const kept = results.filter(
          (finding) =>
            categoryEnabled(finding, categoriesRef.current) &&
            !blanked.some((r) => finding.start < r.end && finding.end > r.start),
        );
        if (!collectionRef.current) {
          collectionRef.current = editor.createDecorationsCollection([]);
        }
        // As in the Write pass: where the squiggles were before this pass
        // replaces them.
        const collection = collectionRef.current;
        const before = new Map(
          sourceOrderRef.current.map((id, index) => [id, collection.getRange(index)]),
        );
        collection.set(buildMonacoProofDecorations(model, kept));
        sourceOrderRef.current = kept.map((finding) => finding.id);
        shownLintRef.current = call;
        setErrorMessage(null);
        setFindings(kept);
        setFindingsView('raw');
        carryFindingsRef.current((id) => {
          const was = before.get(id);
          if (!was) return null;
          const start = model.getOffsetAt(was.getStartPosition());
          const end = model.getOffsetAt(was.getEndPosition());
          return kept.find((finding) => finding.start === start && finding.end === end)?.id ?? null;
        });
      }
    } catch (err: unknown) {
      if (passId === passIdRef.current) {
        const message = err instanceof Error ? err.message : String(err);
        console.warn('squisq proofing: lint pass failed', message);
        setErrorMessage(message);
      }
    } finally {
      inFlightRef.current = false;
      if (dirtyRef.current) {
        dirtyRef.current = false;
        window.setTimeout(() => void runPass(), 0);
      }
    }
  }, []);

  const schedule = useCallback(
    (mode: 'debounced' | 'immediate') => {
      window.clearTimeout(debounceRef.current);
      if (mode === 'immediate') {
        void runPass();
      } else {
        debounceRef.current = window.setTimeout(() => void runPass(), LINT_DEBOUNCE_MS);
      }
    },
    [runPass],
  );

  // ── Activation: load the engine once actually needed ────────────────
  // Gated on the parsed doc existing so the doc's own settings (a
  // `squisq-proofing: false` opt-out, dialect, dictionary) are KNOWN
  // before any engine bytes load — the initial parse runs on mount, so
  // this costs nothing for a real doc and correctly stays idle for an
  // empty composer.
  const settingsKnown = markdownDoc != null;
  useEffect(() => {
    if (!enabled || !settingsKnown) return;
    const previous = providerRef.current;
    const provider = resolveProvider();
    if (!provider || (statusRef.current === 'ready' && provider === previous)) return;
    let cancelled = false;
    setStatus('loading');
    setErrorMessage(null);
    provider
      .setup()
      .then(async () => {
        if (cancelled) return;
        if (settings.dictionary.length > 0) await provider.addWords(settings.dictionary);
        // Ignored findings come from the host store, keyed by document —
        // never from the doc itself. `syncIgnoredState` handles the load
        // (and the re-load when the engine is shared with another doc).
        await withEngine(provider, () => syncIgnoredStateRef.current());
        if (cancelled) return;
        setStatus('ready');
        // A replacement that was already loaded: the status never showed
        // 'loading', so the effect below does not see it become ready.
        schedule('immediate');
      })
      .catch((err: unknown) => {
        if (cancelled) return;
        setStatus('error');
        setErrorMessage(err instanceof Error ? err.message : String(err));
      });
    return () => {
      cancelled = true;
    };
    // settings.* is deliberately not a dependency: the initial import uses
    // whatever the doc says at load time; later changes are synced by the
    // dedicated effects below.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [enabled, settingsKnown, resolveProvider, retryNonce, schedule]);

  // First pass the moment the engine becomes ready.
  useEffect(() => {
    if (status === 'ready' && enabled) schedule('immediate');
  }, [status, enabled, schedule]);

  // A category preference flip re-lints from scratch: the previous pass's
  // squiggles belong to the old filter, so they go before the new pass runs.
  const categoryKey = `${proofingSpellingEnabled}:${proofingGrammarEnabled}`;
  const prevCategoryKeyRef = useRef(categoryKey);
  useEffect(() => {
    if (prevCategoryKeyRef.current === categoryKey) return;
    prevCategoryKeyRef.current = categoryKey;
    clearDecorations();
    setFindings([]);
    setActiveFindingId(null);
    if (status === 'ready' && enabled) schedule('immediate');
  }, [categoryKey, status, enabled, schedule, clearDecorations]);

  // ── Invalidation: source edits re-lint (both views write through
  // markdownSource synchronously), view switches re-lint immediately. ──
  const prevViewRef = useRef(activeView);
  useEffect(() => {
    if (status !== 'ready' || !enabled) return;
    const viewChanged = prevViewRef.current !== activeView;
    prevViewRef.current = activeView;
    if (activeView !== 'wysiwyg' && activeView !== 'raw') return;
    if (viewChanged) {
      clearDecorations();
      setFindings([]);
      setActiveFindingId(null);
      schedule('immediate');
    } else {
      schedule('debounced');
    }
  }, [markdownSource, activeView, status, enabled, schedule, clearDecorations]);

  // A fresh Monaco instance means the old decorations collection is gone.
  useEffect(() => {
    collectionRef.current = null;
    sourceOrderRef.current = [];
    if (status === 'ready' && enabled && activeView === 'raw' && monacoEditor) {
      schedule('immediate');
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [monacoEditor]);

  // The same for the Write view, whose editor is also rebuilt each time its
  // tab returns. The new instance registers in a later task than the view
  // switch, so the switch's immediate pass above finds no live editor and
  // lints nothing — without this the panel read "No issues found" and every
  // squiggle was gone until the next keystroke.
  useEffect(() => {
    lastWriteDecorationsRef.current = [];
    if (status === 'ready' && enabled && activeView === 'wysiwyg' && tiptapEditor) {
      schedule('immediate');
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [tiptapEditor]);

  // ── Doc-settings sync while ready ───────────────────────────────────
  const dictionaryKey = settings.dictionary.join('\n');
  const syncedDictionaryRef = useRef(dictionaryKey);
  useEffect(() => {
    if (status !== 'ready' || dictionaryKey === syncedDictionaryRef.current) return;
    syncedDictionaryRef.current = dictionaryKey;
    const provider = providerRef.current;
    if (!provider || settings.dictionary.length === 0) return;
    void provider
      .addWords(settings.dictionary)
      .then(() => schedule('immediate'))
      .catch(() => undefined);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [dictionaryKey, status]);

  const syncedDialectRef = useRef<ProofDialect | undefined>(settings.dialect);
  useEffect(() => {
    if (status !== 'ready' || settings.dialect === syncedDialectRef.current) return;
    syncedDialectRef.current = settings.dialect;
    schedule('immediate');
  }, [settings.dialect, status, schedule]);

  // ── Disable / teardown ──────────────────────────────────────────────
  useEffect(() => {
    if (enabled) return;
    window.clearTimeout(debounceRef.current);
    passIdRef.current += 1; // orphan any in-flight pass
    dirtyRef.current = false;
    clearDecorations();
    setFindings([]);
    setActiveFindingId(null);
    setMenuAnchor(null);
  }, [enabled, clearDecorations]);

  useEffect(
    () => () => {
      window.clearTimeout(debounceRef.current);
      passIdRef.current += 1;
      if (ownedRef.current) providerRef.current?.dispose();
    },
    [],
  );

  // ── Chrome's native spellcheck is redundant once ours is live ───────
  useEffect(() => {
    if (!tiptapEditor || tiptapEditor.isDestroyed) return;
    const dom = tiptapEditor.view.dom;
    if (enabled && status === 'ready') {
      dom.setAttribute('spellcheck', 'false');
      return () => dom.removeAttribute('spellcheck');
    }
    return undefined;
  }, [tiptapEditor, enabled, status]);

  // ── Context-menu triggering (long press / menu key on a squiggle) ──
  // A mouse right-click is left to the shell's editor menu, which leads
  // with the finding (`findingAtPoint`) and keeps Cut/Copy/Paste and the
  // table actions beneath it. Claiming it here hid those actions on every
  // squiggled word.
  const openMenuRef = useRef<(anchor: ProofingMenuAnchor) => void>(() => undefined);
  useEffect(() => {
    if (!enabled || status !== 'ready') return;
    const editor = tiptapEditor;
    if (!editor || editor.isDestroyed) return;
    const dom = editor.view.dom;
    const onContextMenu = (event: MouseEvent) => {
      // A long press is a finger's right-click. On a squiggled link the menu
      // it raises is where that finger can still open the link.
      if (!isTapClick(event)) return;
      const pos = editor.view.posAtCoords({ left: event.clientX, top: event.clientY });
      if (!pos) return;
      const hit = proofingDecorationAt(editor.state, pos.pos);
      if (!hit) return;
      event.preventDefault();
      const target = event.target as Element | null;
      const linkHref = canOpenLinksRef.current
        ? target?.closest?.('a[href]')?.getAttribute('href')
        : null;
      openMenuRef.current({
        findingId: hit.findingId,
        x: event.clientX,
        y: event.clientY,
        ...(linkHref ? { linkHref } : {}),
      });
    };
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.key !== 'ContextMenu' && !(event.shiftKey && event.key === 'F10')) return;
      const head = editor.state.selection.head;
      const hit = proofingDecorationAt(editor.state, head);
      if (!hit) return;
      event.preventDefault();
      const coords = editor.view.coordsAtPos(head);
      openMenuRef.current({ findingId: hit.findingId, x: coords.left, y: coords.bottom });
    };
    dom.addEventListener('contextmenu', onContextMenu);
    dom.addEventListener('keydown', onKeyDown);
    return () => {
      dom.removeEventListener('contextmenu', onContextMenu);
      dom.removeEventListener('keydown', onKeyDown);
    };
  }, [tiptapEditor, enabled, status]);

  // ── Hover card (Write view) ─────────────────────────────────────────
  // The Source view gets this from Monaco's own hover card (see
  // `proofDecorationOptions`); ProseMirror has no equivalent, so the
  // squiggle spans are tracked directly. Hit-testing reads the
  // decoration's `data-proof-id` attribute instead of `posAtCoords`,
  // which snaps to the NEAREST position and would pop a card for a word
  // the pointer is merely beside.
  //
  // A finger cannot hover, so its TAP on a squiggle raises the same card
  // at once. That card answers to presses rather than to pointer travel:
  // it stays until the reader presses anywhere outside it (the same word
  // included — a second tap puts it away) or types, and it follows its
  // word through a scroll instead of closing on one.
  const cancelHoverTimers = useCallback(() => {
    if (hoverOpenTimerRef.current !== undefined) window.clearTimeout(hoverOpenTimerRef.current);
    if (hoverCloseTimerRef.current !== undefined) window.clearTimeout(hoverCloseTimerRef.current);
    hoverOpenTimerRef.current = undefined;
    hoverCloseTimerRef.current = undefined;
  }, []);

  const closeHover = useCallback(() => {
    cancelHoverTimers();
    hoveredFindingRef.current = null;
    hoverHeldRef.current = false;
    tapCardRef.current = null;
    setHoverAnchor(null);
  }, [cancelHoverTimers]);

  // A lint pass landed. What names a finding now names its successor, or
  // closes when the pass no longer flags that text.
  carryFindingsRef.current = (successorOf) => {
    setActiveFindingId((current) => current && successorOf(current));
    setMenuAnchor((current) => {
      const findingId = current && successorOf(current.findingId);
      return findingId ? { ...current, findingId } : null;
    });
    const retired = hoveredFindingRef.current;
    if (retired === null) return;
    const successorId = successorOf(retired);
    if (successorId === null) {
      closeHover();
      return;
    }
    hoveredFindingRef.current = successorId;
    if (tapCardRef.current !== null) tapCardRef.current = successorId;
    setHoverAnchor((current) =>
      current && current.findingId === retired ? { ...current, findingId: successorId } : current,
    );
  };

  const scheduleHoverClose = useCallback(() => {
    if (hoverOpenTimerRef.current !== undefined) {
      window.clearTimeout(hoverOpenTimerRef.current);
      hoverOpenTimerRef.current = undefined;
    }
    if (hoverCloseTimerRef.current !== undefined) window.clearTimeout(hoverCloseTimerRef.current);
    hoverCloseTimerRef.current = window.setTimeout(() => {
      hoverCloseTimerRef.current = undefined;
      // The pointer reached the card during the grace period — it now
      // owns the lifecycle until `releaseHover`.
      if (hoverHeldRef.current) return;
      hoveredFindingRef.current = null;
      tapCardRef.current = null;
      setHoverAnchor(null);
    }, HOVER_CLOSE_DELAY_MS);
  }, []);

  /** The pointer is over the card — keep it up. */
  const holdHover = useCallback(() => {
    hoverHeldRef.current = true;
    if (hoverCloseTimerRef.current !== undefined) {
      window.clearTimeout(hoverCloseTimerRef.current);
      hoverCloseTimerRef.current = undefined;
    }
  }, []);

  /** The pointer left the card — close it after the same grace period. */
  const releaseHover = useCallback(() => {
    hoverHeldRef.current = false;
    scheduleHoverClose();
  }, [scheduleHoverClose]);

  /**
   * Where a finding's squiggle is on screen, in the view showing it: the
   * Write view's rendered span, or the Source view's decoration range as
   * Monaco currently lays it out. Null once the squiggle is gone.
   */
  const squiggleRect = useCallback((findingId: string): SquiggleRect | null => {
    if (activeViewRef.current === 'raw') {
      const editor = monacoRef.current;
      const collection = collectionRef.current;
      const index = sourceOrderRef.current.indexOf(findingId);
      const range = index >= 0 ? collection?.getRange(index) : null;
      const dom = editor?.getDomNode();
      if (!editor || !range || !dom) return null;
      const start = editor.getScrolledVisiblePosition({
        lineNumber: range.startLineNumber,
        column: range.startColumn,
      });
      if (!start) return null;
      const box = dom.getBoundingClientRect();
      const top = box.top + start.top;
      return { left: box.left + start.left, top, bottom: top + start.height };
    }
    const editor = tiptapRef.current;
    const span = editor && !editor.isDestroyed ? findSquiggle(editor.view.dom, findingId) : null;
    if (!span) return null;
    const rect = span.getBoundingClientRect();
    return { left: rect.left, top: rect.top, bottom: rect.bottom };
  }, []);

  /** A finger or pen tapped a squiggle: raise its card at once, with no dwell. */
  const openTapCard = useCallback(
    (findingId: string, rect: SquiggleRect, linkHref?: string | null) => {
      cancelHoverTimers();
      hoverHeldRef.current = false;
      hoveredFindingRef.current = findingId;
      tapCardRef.current = findingId;
      setHoverAnchor({
        findingId,
        ...rect,
        trigger: 'tap',
        ...(linkHref ? { linkHref } : {}),
      });
    },
    [cancelHoverTimers],
  );

  useEffect(() => {
    if (!enabled || status !== 'ready') return;
    const editor = tiptapEditor;
    if (!editor || editor.isDestroyed) return;
    const dom = editor.view.dom;

    // Pointer events, not mouse events: a tap is followed by emulated mouse
    // events that would otherwise start a dwell no pointer is there to end.
    // A card a tap raised is likewise not a passing pointer's to close.
    const onPointerMove = (event: PointerEvent) => {
      if (event.pointerType === 'touch' || tapCardRef.current !== null) return;
      const target = event.target as HTMLElement | null;
      const span = target?.closest?.('[data-proof-id]') as HTMLElement | null;
      const findingId = span?.getAttribute('data-proof-id') ?? null;
      if (!span || !findingId) {
        if (hoveredFindingRef.current !== null) scheduleHoverClose();
        return;
      }
      // Same squiggle — the card (or its pending open) stays, and a
      // close armed by a brief excursion off the word is called off.
      if (findingId === hoveredFindingRef.current) {
        if (hoverCloseTimerRef.current !== undefined) {
          window.clearTimeout(hoverCloseTimerRef.current);
          hoverCloseTimerRef.current = undefined;
        }
        return;
      }
      cancelHoverTimers();
      hoverHeldRef.current = false;
      hoveredFindingRef.current = findingId;
      setHoverAnchor(null);
      hoverOpenTimerRef.current = window.setTimeout(() => {
        hoverOpenTimerRef.current = undefined;
        // Both are re-read rather than trusted from when the dwell began. A
        // lint pass landing meanwhile re-issues the finding's id, and a span
        // ProseMirror redrew is detached: it measures as an empty rect at
        // the window's corner.
        const dwelt = hoveredFindingRef.current;
        const live = dwelt === null ? null : findSquiggle(dom, dwelt);
        if (dwelt === null || !live) {
          hoveredFindingRef.current = null;
          return;
        }
        const rect = live.getBoundingClientRect();
        setHoverAnchor({
          findingId: dwelt,
          left: rect.left,
          top: rect.top,
          bottom: rect.bottom,
          trigger: 'hover',
        });
      }, HOVER_DELAY_MS);
    };

    // Leaving the editor is how the pointer REACHES a card sitting below
    // the text, so it arms the close rather than performing it.
    const onPointerLeave = (event: PointerEvent) => {
      if (event.pointerType === 'touch' || tapCardRef.current !== null) return;
      if (hoveredFindingRef.current !== null) scheduleHoverClose();
    };

    const onClick = (event: MouseEvent) => {
      const span = proofingTapTarget(event);
      const findingId = span?.getAttribute('data-proof-id');
      if (!span || !findingId) return;
      if (tapDismissedRef.current === findingId) {
        tapDismissedRef.current = null;
        return;
      }
      const linkHref = canOpenLinksRef.current
        ? span.closest('a[href]')?.getAttribute('href')
        : null;
      // The card offers the link, so a read-only surface (where a link is
      // live) must not follow it as well.
      if (linkHref) event.preventDefault();
      const rect = span.getBoundingClientRect();
      openTapCard(findingId, { left: rect.left, top: rect.top, bottom: rect.bottom }, linkHref);
    };

    // A hovered card is tied to where the pointer rests, which a scroll
    // moves out from under it. A tapped card follows its word instead.
    const onScroll = () => {
      if (tapCardRef.current === null) closeHover();
    };

    // Typing is the reader moving on; a tapped card has no pointer to
    // leave it, so this is its cue.
    const onKeyDown = () => {
      if (tapCardRef.current !== null) closeHover();
    };

    const releaseTapPointers = trackTapPointers();
    dom.addEventListener('pointermove', onPointerMove);
    dom.addEventListener('pointerleave', onPointerLeave);
    dom.addEventListener('mousedown', closeHover);
    dom.addEventListener('click', onClick);
    dom.addEventListener('keydown', onKeyDown);
    window.addEventListener('scroll', onScroll, true);
    return () => {
      releaseTapPointers();
      dom.removeEventListener('pointermove', onPointerMove);
      dom.removeEventListener('pointerleave', onPointerLeave);
      dom.removeEventListener('mousedown', closeHover);
      dom.removeEventListener('click', onClick);
      dom.removeEventListener('keydown', onKeyDown);
      window.removeEventListener('scroll', onScroll, true);
      tapDismissedRef.current = null;
      closeHover();
    };
  }, [
    tiptapEditor,
    enabled,
    status,
    cancelHoverTimers,
    closeHover,
    scheduleHoverClose,
    openTapCard,
  ]);

  // ── A tapped card follows its word ──────────────────────────────────
  // The tap that raises a card also puts the caret in the word, which on
  // a phone raises the keyboard and scrolls the caret clear of it. Closing
  // on that scroll, as a hovered card does, would dismiss the card before
  // it had been read.
  //
  // The Source view's card is the same card, so it follows its word the same
  // way: through the page's scrolling and through Monaco's own.
  const tapCardId = hoverAnchor?.trigger === 'tap' ? hoverAnchor.findingId : null;
  useEffect(() => {
    if (tapCardId === null) return;
    let frame = 0;
    const follow = () => {
      frame = 0;
      const rect = squiggleRect(tapCardId);
      if (!rect) {
        closeHover();
        return;
      }
      setHoverAnchor((current) =>
        current &&
        current.findingId === tapCardId &&
        (current.left !== rect.left || current.top !== rect.top || current.bottom !== rect.bottom)
          ? { ...current, ...rect }
          : current,
      );
    };
    const schedule = () => {
      if (frame === 0) frame = requestAnimationFrame(follow);
    };
    window.addEventListener('scroll', schedule, true);
    window.addEventListener('resize', schedule);
    // Monaco scrolls its own viewport, which no DOM scroll event reports.
    const monaco = activeViewRef.current === 'raw' ? monacoRef.current : null;
    const monacoSubscriptions = monaco
      ? [monaco.onDidScrollChange(schedule), monaco.onDidLayoutChange(schedule)]
      : [];
    return () => {
      if (frame !== 0) cancelAnimationFrame(frame);
      window.removeEventListener('scroll', schedule, true);
      window.removeEventListener('resize', schedule);
      for (const subscription of monacoSubscriptions) subscription.dispose();
    };
  }, [tapCardId, closeHover, squiggleRect]);

  /** The Source view's finding at a Monaco position, or null. */
  const sourceFindingAt = useCallback(
    (
      editor: MonacoEditorNs.IStandaloneCodeEditor,
      position: { lineNumber: number; column: number },
    ): string | null => {
      const collection = collectionRef.current;
      if (!collection) return null;
      const index = findingIndexAtPosition(collection, sourceOrderRef.current.length, position);
      if (index === null) return null;
      // Wiki links are atomic edit targets: keep their article menu available.
      const model = editor.getModel();
      if (model && sourceWikiLink(model.getValue(), model.getOffsetAt(position))) return null;
      return sourceOrderRef.current[index] ?? null;
    },
    [],
  );

  useEffect(() => {
    if (!enabled || status !== 'ready') return;
    const editor = monacoEditor;
    const dom = editor?.getDomNode();
    if (!editor || !dom) return;
    const findingAt = (position: { lineNumber: number; column: number }) =>
      sourceFindingAt(editor, position);

    // ── A finger's tap on a squiggle raises the card, as in the Write view.
    // Monaco takes a tap over with its own gesture handling and no `click`
    // ever reaches the page, so a tap is read off the pointer events: a
    // touch or pen press that lifts close to where it went down, before it
    // could have become a long press (which is the menu, below).
    let press: { pointerId: number; x: number; y: number; time: number } | null = null;
    const onPointerDown = (event: PointerEvent) => {
      const finger = event.pointerType === 'touch' || event.pointerType === 'pen';
      const target = event.target as Element | null;
      press =
        finger && event.isPrimary && target?.closest?.('.squisq-proof-underline')
          ? {
              pointerId: event.pointerId,
              x: event.clientX,
              y: event.clientY,
              time: event.timeStamp,
            }
          : null;
    };
    const onPointerUp = (event: PointerEvent) => {
      const start = press;
      press = null;
      if (!start || event.pointerId !== start.pointerId) return;
      if (Math.hypot(event.clientX - start.x, event.clientY - start.y) > TAP_SLOP_PX) return;
      if (event.timeStamp - start.time > TAP_MAX_MS) return;
      const position = editor.getTargetAtClientPoint(start.x, start.y)?.position;
      const findingId = position ? findingAt(position) : null;
      if (!findingId) return;
      // The press that put this word's card away must not raise it again.
      if (tapDismissedRef.current === findingId) {
        tapDismissedRef.current = null;
        return;
      }
      const rect = squiggleRect(findingId);
      if (rect) openTapCard(findingId, rect);
    };
    const onPointerCancel = () => {
      press = null;
    };
    // Typing is the reader moving on, as in the Write view.
    const contentSubscription = editor.onDidChangeModelContent(() => {
      if (tapCardRef.current !== null) closeHover();
    });

    // Capture phase so we win against Monaco's own context-menu listener
    // when (and only when) a finger's long press lands on a squiggle. A
    // mouse right-click is the shell's editor menu, as in the Write view.
    const onContextMenu = (event: MouseEvent) => {
      // A press that became a long press is not also a tap.
      press = null;
      if (!isTapClick(event)) return;
      const target = editor.getTargetAtClientPoint(event.clientX, event.clientY);
      const position = target?.position;
      if (!position) return;
      const findingId = findingAt(position);
      if (!findingId) return;
      event.preventDefault();
      event.stopPropagation();
      openMenuRef.current({ findingId, x: event.clientX, y: event.clientY });
    };
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.key !== 'ContextMenu' && !(event.shiftKey && event.key === 'F10')) return;
      const position = editor.getPosition();
      if (!position) return;
      const findingId = findingAt(position);
      if (!findingId) return;
      event.preventDefault();
      event.stopPropagation();
      const visible = editor.getScrolledVisiblePosition(position);
      const rect = dom.getBoundingClientRect();
      openMenuRef.current({
        findingId,
        x: rect.left + (visible?.left ?? 0),
        y: rect.top + (visible?.top ?? 0) + (visible?.height ?? 16),
      });
    };
    dom.addEventListener('pointerdown', onPointerDown, true);
    dom.addEventListener('pointerup', onPointerUp, true);
    dom.addEventListener('pointercancel', onPointerCancel, true);
    dom.addEventListener('contextmenu', onContextMenu, true);
    dom.addEventListener('keydown', onKeyDown, true);
    return () => {
      dom.removeEventListener('pointerdown', onPointerDown, true);
      dom.removeEventListener('pointerup', onPointerUp, true);
      dom.removeEventListener('pointercancel', onPointerCancel, true);
      dom.removeEventListener('contextmenu', onContextMenu, true);
      dom.removeEventListener('keydown', onKeyDown, true);
      contentSubscription.dispose();
      if (tapCardRef.current !== null) closeHover();
    };
  }, [monacoEditor, enabled, status, sourceFindingAt, squiggleRect, openTapCard, closeHover]);

  // ── A tapped card answers to presses (both views) ───────────────────
  // Every press, anywhere: one outside a tapped card dismisses it. Pressing
  // the word whose card is up puts the card away too, and the tap that press
  // completes must not raise it again. Held here rather than in either
  // view's effect because each view unmounts the other's editor.
  useEffect(() => {
    if (!enabled || status !== 'ready') return;
    const pressedFinding = (event: PointerEvent): string | null => {
      const target = event.target as Element | null;
      const writeDom = tiptapRef.current?.isDestroyed === false ? tiptapRef.current.view.dom : null;
      const span = target?.closest?.('[data-proof-id]');
      if (span && writeDom?.contains(span)) return span.getAttribute('data-proof-id');
      const monaco = monacoRef.current;
      if (!monaco || !target?.closest?.('.squisq-proof-underline')) return null;
      if (!monaco.getDomNode()?.contains(target)) return null;
      const position = monaco.getTargetAtClientPoint(event.clientX, event.clientY)?.position;
      return position ? sourceFindingAt(monaco, position) : null;
    };
    const onPress = (event: PointerEvent) => {
      tapDismissedRef.current = null;
      const open = tapCardRef.current;
      if (open === null) return;
      const target = event.target as Element | null;
      if (target?.closest?.('.squisq-proof-tooltip')) return;
      if (pressedFinding(event) === open) tapDismissedRef.current = open;
      closeHover();
    };
    document.addEventListener('pointerdown', onPress, true);
    return () => {
      document.removeEventListener('pointerdown', onPress, true);
      tapDismissedRef.current = null;
    };
  }, [enabled, status, closeHover, sourceFindingAt]);

  const findingAtPoint = useCallback(
    (view: EditorView, clientX: number, clientY: number): string | null => {
      if (!enabled || status !== 'ready') return null;
      if (view === 'wysiwyg') {
        if (!tiptapEditor || tiptapEditor.isDestroyed) return null;
        const pos = tiptapEditor.view.posAtCoords({ left: clientX, top: clientY });
        return pos ? (proofingDecorationAt(tiptapEditor.state, pos.pos)?.findingId ?? null) : null;
      }
      if (view === 'raw' && monacoEditor) {
        const position = monacoEditor.getTargetAtClientPoint(clientX, clientY)?.position;
        return position ? sourceFindingAt(monacoEditor, position) : null;
      }
      return null;
    },
    [enabled, status, tiptapEditor, monacoEditor, sourceFindingAt],
  );

  // ── Actions ─────────────────────────────────────────────────────────
  const findingById = useCallback(
    (findingId: string) => findings.find((finding) => finding.id === findingId) ?? null,
    [findings],
  );

  const findingsRef = useRef<ProofFinding[]>([]);
  findingsRef.current = findings;

  const removeFindingLocally = useCallback((findingId: string) => {
    const remaining = findingsRef.current.filter((finding) => finding.id !== findingId);
    setFindings(remaining);
    setActiveFindingId((current) => (current === findingId ? null : current));
    setMenuAnchor((current) => (current?.findingId === findingId ? null : current));

    // Write view: drop just this squiggle, re-dispatching the survivors
    // at their CURRENT mapped positions (stale lint-time positions would
    // misplace them after edits).
    const editor = tiptapRef.current;
    if (
      editor &&
      !editor.isDestroyed &&
      lastWriteDecorationsRef.current.some((decoration) => decoration.findingId === findingId)
    ) {
      const survivors: TiptapProofDecoration[] = [];
      for (const decoration of lastWriteDecorationsRef.current) {
        if (decoration.findingId === findingId) continue;
        const live = proofingDecorationById(editor.state, decoration.findingId);
        if (live) {
          survivors.push({
            findingId: live.findingId,
            from: live.from,
            to: live.to,
            category: live.category,
          });
        }
      }
      lastWriteDecorationsRef.current = survivors;
      updateTiptapProofingDecorations(editor, survivors);
    }

    // Source view: rebuild the collection from its current (shifted)
    // ranges, minus the removed finding.
    const collection = collectionRef.current;
    const index = sourceOrderRef.current.indexOf(findingId);
    if (collection && index >= 0) {
      const byId = new Map(remaining.map((finding) => [finding.id, finding]));
      const entries: {
        finding: ProofFinding;
        range: MonacoEditorNs.IModelDeltaDecoration['range'];
      }[] = [];
      sourceOrderRef.current.forEach((id, i) => {
        const finding = byId.get(id);
        const range = collection.getRange(i);
        if (id !== findingId && finding && range) entries.push({ finding, range });
      });
      sourceOrderRef.current = entries.map((entry) => entry.finding.id);
      collection.set(
        entries.map((entry) => ({
          range: entry.range,
          options: proofDecorationOptions(entry.finding),
        })),
      );
    }
  }, []);

  const snapshotVersion = useCallback(() => {
    if (!versioning) return;
    saveVersion({ content: markdownSource }).catch(() => {
      // Snapshot is advisory — the edit itself stays undoable.
    });
  }, [versioning, saveVersion, markdownSource]);

  const applySuggestion = useCallback(
    (findingId: string, suggestionIndex: number) => {
      const finding = findingById(findingId);
      const suggestion = finding?.suggestions[suggestionIndex];
      if (!finding || !suggestion || readOnly) return;
      snapshotVersion();

      if (findingsView === 'wysiwyg') {
        const editor = tiptapRef.current;
        if (!editor || editor.isDestroyed) return;
        const live = proofingDecorationById(editor.state, findingId);
        if (!live) {
          schedule('immediate');
          return;
        }
        const current = editor.state.doc.textBetween(
          live.from,
          live.to,
          ATOM_PLACEHOLDER,
          ATOM_PLACEHOLDER,
        );
        if (current !== finding.originalText) {
          schedule('immediate');
          return;
        }
        editor
          .chain()
          .focus()
          .command(({ tr }) => {
            if (suggestion.kind === 'remove') tr.delete(live.from, live.to);
            else if (suggestion.kind === 'insertAfter')
              tr.insertText(suggestion.text, live.to, live.to);
            else tr.insertText(suggestion.text, live.from, live.to);
            return true;
          })
          .run();
        removeFindingLocally(findingId);
      } else if (findingsView === 'raw') {
        const editor = monacoRef.current;
        const model = editor?.getModel();
        const collection = collectionRef.current;
        const index = sourceOrderRef.current.indexOf(findingId);
        if (!editor || !model || !collection || index < 0) return;
        const range = collection.getRange(index);
        if (!range) {
          schedule('immediate');
          return;
        }
        if (model.getValueInRange(range) !== finding.originalText) {
          schedule('immediate');
          return;
        }
        const edit =
          suggestion.kind === 'insertAfter'
            ? {
                range: {
                  startLineNumber: range.endLineNumber,
                  startColumn: range.endColumn,
                  endLineNumber: range.endLineNumber,
                  endColumn: range.endColumn,
                },
                text: suggestion.text,
              }
            : {
                range,
                text: suggestion.kind === 'remove' ? '' : suggestion.text,
              };
        editor.pushUndoStop();
        editor.executeEdits('squisq-proofing', [edit]);
        editor.pushUndoStop();
        editor.focus();
        removeFindingLocally(findingId);
      }
    },
    [findingById, findingsView, readOnly, snapshotVersion, schedule, removeFindingLocally],
  );

  const ignoreFinding = useCallback(
    (findingId: string) => {
      const provider = providerRef.current;
      const finding = findingById(findingId);
      const shown = shownLintRef.current;
      if (!provider || !finding || !shown) return;
      const key = documentKeyRef.current;
      const documentRef = documentRefRef.current;
      void withEngine(provider, async () => {
        if (documentKeyRef.current !== key) return;
        await syncIgnoredStateRef.current();
        // Another document linted since, or this one did and dropped the
        // result, has retired the id: the same text gives the same findings.
        let engineId: string | undefined = findingId;
        if (engineLastLint.get(provider) !== shown) {
          engineLastLint.set(provider, shown);
          const current = await provider.lint(shown.text, { language: shown.language });
          engineId = current.find(
            (candidate) =>
              candidate.start === finding.start &&
              candidate.end === finding.end &&
              candidate.kind === finding.kind,
          )?.id;
        }
        if (engineId !== undefined) await provider.ignoreFinding(engineId);
        removeFindingLocally(findingId);
        // Nothing is written to the document: a dismissal is one
        // person's preference, so it goes to the host's storage
        // scoped by document ref, or nowhere at all. An engine that could not
        // load the saved dismissals has an incomplete set, which would
        // replace them.
        if (engineIgnoreOwner.get(provider) === key) {
          await ignoreStoreRef.current?.save(documentRef, await provider.exportIgnored());
        }
      })
        .then(() => schedule('immediate'))
        .catch((err: unknown) => {
          console.warn('squisq proofing: ignore failed', err instanceof Error ? err.message : err);
        });
    },
    [findingById, removeFindingLocally, schedule],
  );

  /** The trimmed word a finding covers, or null when it isn't one. */
  const findingWord = useCallback(
    (findingId: string): string | null => {
      const word = findingById(findingId)?.originalText.trim();
      return word ? word : null;
    },
    [findingById],
  );

  const addToAppDictionary = useCallback(
    (findingId: string) => {
      const provider = providerRef.current;
      const word = findingWord(findingId);
      if (!provider || !word) return;
      // `addWord` is the app-scoped door: it fires the host's
      // `onDictionaryWord`. Nothing is written to the document.
      void provider
        .addWord(word)
        .then(() => {
          removeFindingLocally(findingId);
          schedule('immediate');
        })
        .catch((err: unknown) => {
          console.warn(
            'squisq proofing: add-to-dictionary failed',
            err instanceof Error ? err.message : err,
          );
        });
    },
    [findingWord, removeFindingLocally, schedule],
  );

  const addToDocWordList = useCallback(
    (findingId: string) => {
      const provider = providerRef.current;
      const word = findingWord(findingId);
      if (!provider || !word || readOnly) return;
      // `addWords` accepts the word for this session WITHOUT notifying
      // the host — the document's frontmatter is the store of record,
      // and the dictionary-sync effect re-imports it after the reparse.
      void provider
        .addWords([word])
        .then(() => {
          removeFindingLocally(findingId);
          // The document may have changed while the engine answered.
          const source = markdownSourceRef.current;
          const yaml = FRONTMATTER_RE.exec(source)?.[1] ?? '';
          const { dictionary } = readProofingSettings(parseFrontmatter(yaml) ?? undefined);
          const next = setFrontmatterValues(source, {
            [PROOF_FRONTMATTER_KEYS.dictionary.canonical]: formatProofDictionary([
              ...dictionary,
              word,
            ]),
          });
          // A second word can be answered before React renders this one.
          markdownSourceRef.current = next;
          setMarkdownSource(next);
          schedule('immediate');
        })
        .catch((err: unknown) => {
          console.warn(
            'squisq proofing: add-to-doc-word-list failed',
            err instanceof Error ? err.message : err,
          );
        });
    },
    [findingWord, readOnly, removeFindingLocally, setMarkdownSource, schedule],
  );

  const selectFinding = useCallback(
    (findingId: string) => {
      setActiveFindingId(findingId);
      if (findingsView === 'wysiwyg') {
        const editor = tiptapRef.current;
        if (!editor || editor.isDestroyed) return;
        const live = proofingDecorationById(editor.state, findingId);
        if (!live) return;
        editor
          .chain()
          .focus()
          .setTextSelection({ from: live.from, to: live.to })
          .scrollIntoView()
          .run();
      } else if (findingsView === 'raw') {
        const editor = monacoRef.current;
        const collection = collectionRef.current;
        const index = sourceOrderRef.current.indexOf(findingId);
        if (!editor || !collection || index < 0) return;
        const range = collection.getRange(index);
        if (!range) return;
        editor.revealRangeInCenter(range);
        editor.setPosition({ lineNumber: range.startLineNumber, column: range.startColumn });
        editor.focus();
      }
    },
    [findingsView],
  );

  /** Whether a finding starts at or after the caret, in the view showing it. */
  const isPastCaret = useCallback(
    (findingId: string): boolean => {
      if (findingsView === 'raw') {
        const caret = monacoRef.current?.getPosition();
        const index = sourceOrderRef.current.indexOf(findingId);
        const start = collectionRef.current?.getRange(index)?.getStartPosition();
        return caret != null && start != null && !start.isBefore(caret);
      }
      const state = tiptapRef.current?.state;
      if (!state) return false;
      const live = proofingDecorationById(state, findingId);
      return live !== null && live.from >= state.selection.to;
    },
    [findingsView],
  );

  const step = useCallback(
    (direction: 1 | -1) => {
      const { length } = findings;
      if (length === 0) return;
      let index = findings.findIndex((finding) => finding.id === activeFindingId);
      if (index >= 0) {
        index += direction;
      } else {
        // The one last visited is gone, corrected perhaps: go on from the caret.
        index = findings.findIndex((finding) => isPastCaret(finding.id));
        if (index < 0) index = length;
        if (direction < 0) index -= 1;
      }
      selectFinding(findings[(index + length) % length].id);
    },
    [findings, activeFindingId, selectFinding, isPastCaret],
  );

  const setEnabled = useCallback((next: boolean) => setSessionEnabled(next), []);
  const retrySetup = useCallback(() => {
    setStatus('idle');
    setRetryNonce((nonce) => nonce + 1);
  }, []);
  const openMenu = useCallback(
    (anchor: ProofingMenuAnchor) => {
      // The menu supersedes the hover card: it says everything the card
      // does, plus the actions that did not fit on it.
      closeHover();
      setMenuAnchor(anchor);
    },
    [closeHover],
  );
  openMenuRef.current = openMenu;
  const closeMenu = useCallback(() => setMenuAnchor(null), []);

  // A factory capability has no instance until activation, so fall back
  // to the capability itself when it is already an instance and assume
  // "capable" otherwise — better to show the item and have it work than
  // to reveal it partway through loading. `status` drives the recompute.
  const capabilityInstance =
    providerRef.current ?? (typeof proofing === 'function' ? null : proofing);
  const canAddToAppDictionary = capabilityInstance?.hasAppDictionary !== false;

  return useMemo<ProofingState | null>(() => {
    // No capability, or every category switched off: the same absence.
    // The View-menu toggle, status segment and panel all key off this, so
    // returning state here would leave a toggle that cannot toggle.
    if (!proofing || !anyCategoryEnabled) return null;
    return {
      status,
      errorMessage,
      enabled,
      setEnabled,
      panelVisible,
      setPanelVisible,
      findings,
      activeFindingId,
      selectFinding,
      nextFinding: () => step(1),
      prevFinding: () => step(-1),
      applySuggestion,
      ignoreFinding,
      addToAppDictionary,
      addToDocWordList,
      canAddToAppDictionary,
      findingAtPoint,
      openMenu,
      closeMenu,
      menuAnchor,
      hoverAnchor,
      closeHover,
      holdHover,
      releaseHover,
      retrySetup,
    };
  }, [
    proofing,
    anyCategoryEnabled,
    status,
    errorMessage,
    enabled,
    setEnabled,
    panelVisible,
    findings,
    activeFindingId,
    selectFinding,
    step,
    applySuggestion,
    ignoreFinding,
    addToAppDictionary,
    addToDocWordList,
    canAddToAppDictionary,
    findingAtPoint,
    openMenu,
    closeMenu,
    menuAnchor,
    hoverAnchor,
    closeHover,
    holdHover,
    releaseHover,
    retrySetup,
  ]);
}
