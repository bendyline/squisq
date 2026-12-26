/**
 * Review orchestration — the one place that coordinates the providers, the two
 * editor surfaces, and the document.
 *
 * The scheduling itself lives in {@link ReviewRunner}, deliberately outside
 * React so it can be tested against a fake clock. This hook owns only what is
 * genuinely React's: turning the current document into a request, pushing the
 * resulting findings at whichever surface is mounted, and tearing both down.
 *
 * Findings index the markdown SOURCE. That is exactly what Monaco shows, so
 * the Source view draws them directly; the Write view has no published mapping
 * from a source offset back to a ProseMirror position and anchors on the
 * finding's own text instead — see `decorations.ts`.
 */

import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import type { editor as MonacoEditorNs } from 'monaco-editor';
import type { ReviewFinding } from '@bendyline/squisq/review';
import { useEditorContext } from '../EditorContext';
import { getBlockSlices, offsetToLine, sliceIndexAtOffset } from '../blockRange.js';
import { buildReviewRequest } from './buildRequest.js';
import { buildSourceViewDecorations, buildWriteViewDecorations } from './decorations.js';
import {
  clearReviewDecorations,
  reviewDecorationById,
  updateReviewDecorations,
} from './ReviewExtension.js';
import { ReviewRunner, type ReviewSnapshot } from './runner.js';
import {
  DEFAULT_REVIEW_HUE,
  resolveReviewProvider,
  type ReviewCapability,
  type ReviewHue,
  type ReviewProvider,
} from './types.js';

export interface ReviewState extends ReviewSnapshot {
  /** Run every provider now, skipping the debounce. */
  reviewNow: () => void;
  /** Remove a finding from view, for good where its provider can remember it. */
  dismissFinding: (findingId: string) => void;
  /** Move the caret to a finding, switching views when it can only be shown there. */
  goToFinding: (findingId: string) => void;
}

const EMPTY: readonly ReviewCapability[] = [];
const EMPTY_FINDINGS: readonly ReviewFinding[] = [];

/** A capability and the provider it stands for. */
interface ResolvedCapability {
  capability: ReviewCapability;
  provider: ReviewProvider;
}

/** Resolve the capabilities, keeping the providers that factories already made. */
function resolveCapabilities(
  capabilities: readonly ReviewCapability[],
  previous: readonly ResolvedCapability[],
): ResolvedCapability[] {
  return capabilities.map((capability, index) => {
    if (typeof capability !== 'function') return { capability, provider: capability };
    const same = previous.find((entry) => entry.capability === capability);
    if (same) return same;
    // A factory written inline is a new function on every render of the host.
    const before = previous.length === capabilities.length ? previous[index] : undefined;
    const made = typeof before?.capability === 'function' ? before.provider : null;
    return { capability, provider: made ?? resolveReviewProvider(capability) };
  });
}

/** Dispose the providers that factories made and `kept` no longer holds. */
function disposeMade(
  entries: readonly ResolvedCapability[],
  kept: readonly ResolvedCapability[] = [],
): void {
  for (const { capability, provider } of entries) {
    if (typeof capability !== 'function') continue;
    if (!kept.some((entry) => entry.provider === provider)) provider.dispose?.();
  }
}

/** Where a finding's text is now: the occurrence nearest to where its pass saw it. */
function locateFinding(source: string, { start, originalText }: ReviewFinding): number {
  const before = originalText ? source.lastIndexOf(originalText, start) : -1;
  const after = originalText ? source.indexOf(originalText, start) : -1;
  if (before < 0 && after < 0) return Math.min(start, source.length);
  if (before < 0 || (after >= 0 && after - start < start - before)) return after;
  return before;
}

export function useReview(capabilities: readonly ReviewCapability[] = EMPTY): ReviewState | null {
  const {
    markdownSource,
    activeView,
    tiptapEditor,
    monacoEditor,
    fileName,
    articleId,
    blockScoped,
    activeBlockKey,
    goToBlock,
    setActiveView,
  } = useEditorContext();

  const [snapshot, setSnapshot] = useState<ReviewSnapshot | null>(null);
  const sourceRef = useRef(markdownSource);
  const revisionRef = useRef(0);
  const runnerRef = useRef<ReviewRunner | null>(null);
  const resolvedRef = useRef<readonly ResolvedCapability[]>([]);
  /** The runner's providers, and the document it reviews. */
  const reviewingRef = useRef<{ providers: ReviewProvider[]; document: string } | null>(null);

  sourceRef.current = markdownSource;

  const hueFor = useCallback((source: string): ReviewHue => {
    const provider = reviewingRef.current?.providers.find(({ id }) => id === source);
    return provider?.hue ?? DEFAULT_REVIEW_HUE;
  }, []);

  useEffect(() => {
    const resolved = resolveCapabilities(capabilities, resolvedRef.current);
    const outgoing = resolvedRef.current;
    resolvedRef.current = resolved;
    const providers = resolved.map((entry) => entry.provider);
    const document = `${articleId}\u0000${fileName ?? ''}`;

    // The same reviewers of the same document: an array or an adapter written
    // inline is a new object on every render of the host, so go on with it.
    const current = reviewingRef.current;
    if (
      current?.document === document &&
      current.providers.length === providers.length &&
      current.providers.every((provider, index) => provider.id === providers[index].id)
    ) {
      current.providers.splice(0, providers.length, ...providers);
      disposeMade(outgoing, resolved);
      return;
    }

    runnerRef.current?.dispose();
    runnerRef.current = null;
    reviewingRef.current = null;
    disposeMade(outgoing, resolved);
    if (providers.length === 0) {
      setSnapshot(null);
      return;
    }
    reviewingRef.current = { providers, document };
    const runner = new ReviewRunner({
      providers,
      revision: () => revisionRef.current,
      buildRequest: () =>
        buildReviewRequest({
          source: sourceRef.current,
          documentRef: { articleId, ...(fileName ? { fileName } : {}) },
          language: 'markdown',
        }),
      onChange: setSnapshot,
    });
    runnerRef.current = runner;
    setSnapshot(runner.snapshot());
    runner.schedule();
  }, [capabilities, articleId, fileName]);

  useEffect(
    () => () => {
      runnerRef.current?.dispose();
      runnerRef.current = null;
      reviewingRef.current = null;
      disposeMade(resolvedRef.current);
      resolvedRef.current = [];
    },
    [],
  );

  // Every edit invalidates any pass in flight and schedules the next one.
  useEffect(() => {
    revisionRef.current += 1;
    runnerRef.current?.schedule();
  }, [markdownSource]);

  const findings = snapshot?.findings ?? EMPTY_FINDINGS;

  // Write view: anchor on the finding's own text, and only when unambiguous.
  useEffect(() => {
    if (!tiptapEditor || activeView !== 'wysiwyg') return;
    if (findings.length === 0) {
      clearReviewDecorations(tiptapEditor);
      return;
    }
    updateReviewDecorations(
      tiptapEditor,
      buildWriteViewDecorations(tiptapEditor.state.doc, findings, hueFor),
    );
  }, [tiptapEditor, activeView, findings, hueFor]);

  // Source view: offsets map straight through. The findings that are drawn, in
  // the order of their decorations in the collection.
  const drawnRef = useRef<{
    editor: MonacoEditorNs.IStandaloneCodeEditor;
    collection: MonacoEditorNs.IEditorDecorationsCollection;
    findings: readonly ReviewFinding[];
  } | null>(null);
  useEffect(() => {
    if (!monacoEditor || activeView !== 'raw') return;
    const model = monacoEditor.getModel();
    if (!model) return;
    // Source makes a new Monaco instance each time its tab opens.
    const drawn = drawnRef.current?.editor === monacoEditor ? drawnRef.current : null;
    const collection = drawn?.collection ?? monacoEditor.createDecorationsCollection([]);
    // A mark that is up has moved with the text since its pass.
    const live = new Map(
      drawn?.findings.map((finding, index) => [finding, collection.getRange(index)]),
    );
    const marked: ReviewFinding[] = [];
    const decorations: MonacoEditorNs.IModelDeltaDecoration[] = [];
    for (const finding of findings) {
      const [decoration] = buildSourceViewDecorations(model, [finding], hueFor);
      if (!decoration) continue;
      marked.push(finding);
      decorations.push({ ...decoration, range: live.get(finding) ?? decoration.range });
    }
    collection.set(decorations);
    drawnRef.current = { editor: monacoEditor, collection, findings: marked };
  }, [monacoEditor, activeView, findings, hueFor]);

  const goToFinding = useCallback(
    (findingId: string) => {
      const finding = findings.find((candidate) => candidate.id === findingId);
      if (!finding) return;

      const model = monacoEditor?.getModel();
      if (activeView === 'raw' && monacoEditor && model) {
        const drawn = drawnRef.current;
        const start =
          drawn?.collection.getRange(drawn.findings.indexOf(finding))?.getStartPosition() ??
          model.getPositionAt(locateFinding(model.getValue(), finding));
        monacoEditor.revealPositionInCenter(start);
        monacoEditor.setPosition(start);
        monacoEditor.focus();
        return;
      }

      const source = sourceRef.current;
      const offset = locateFinding(source, finding);
      if (activeView === 'wysiwyg' && tiptapEditor && !tiptapEditor.isDestroyed) {
        const mark = reviewDecorationById(tiptapEditor.state, findingId);
        if (mark) {
          tiptapEditor
            .chain()
            .focus()
            .setTextSelection({ from: mark.from, to: mark.to })
            .scrollIntoView()
            .run();
          return;
        }
        const block = blockScoped ? sliceIndexAtOffset(getBlockSlices(source), offset) : -1;
        if (block >= 0 && block !== activeBlockKey) {
          goToBlock(block);
          return;
        }
      }
      // Only Source can show it exactly.
      setActiveView('raw', { line: offsetToLine(source, offset) });
    },
    [
      findings,
      activeView,
      monacoEditor,
      tiptapEditor,
      blockScoped,
      activeBlockKey,
      goToBlock,
      setActiveView,
    ],
  );

  const reviewNow = useCallback(() => runnerRef.current?.runNow(), []);
  const dismissFinding = useCallback((findingId: string) => {
    runnerRef.current?.removeFinding(findingId);
  }, []);

  return useMemo(
    () => (snapshot ? { ...snapshot, reviewNow, dismissFinding, goToFinding } : null),
    [snapshot, reviewNow, dismissFinding, goToFinding],
  );
}
