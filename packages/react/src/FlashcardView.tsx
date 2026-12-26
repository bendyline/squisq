/** Flashcards — progressively revealed study/quiz rendition of a Doc. */

import {
  useCallback,
  useEffect,
  useLayoutEffect,
  useMemo,
  useRef,
  useState,
  type CSSProperties,
  type KeyboardEvent as ReactKeyboardEvent,
  type ReactNode,
} from 'react';
import type {
  Block,
  CustomTemplateDefinition,
  Doc,
  DocBlock,
  Theme,
  ViewportConfig,
} from '@bendyline/squisq/schemas';
import { resolveFontFamily, VIEWPORT_PRESETS } from '@bendyline/squisq/schemas';
import {
  materializeBlockLayers,
  materializeFlashcards,
  resolvePageBlock,
  resolveThemeForDoc,
  type Flashcard,
  type FlashcardChoice,
  type FlashcardFace,
  type FlashcardKind,
  type FlashcardSourceMode,
} from '@bendyline/squisq/doc';
import { SeededRandom, hashString } from '@bendyline/squisq/random';
import type { FenceRendererMap } from '@bendyline/squisq/fence';
import { MarkdownRenderer, type CodeBlockCopyHandler } from './MarkdownRenderer';
import { BlockRenderer } from './BlockRenderer';

export interface FlashcardViewProps {
  doc: Doc;
  theme?: Theme;
  basePath?: string;
  source?: FlashcardSourceMode;
  /** Start the deck in shuffled order (default false). */
  shuffle?: boolean;
  /** Capture shortcuts without requiring focus (default false). */
  globalKeyboardShortcuts?: boolean;
  showCodeCopyButton?: boolean;
  onCopyCode?: CodeBlockCopyHandler;
  fenceRenderers?: FenceRendererMap;
  /** Viewport used to materialize diagrams and other spatial content. */
  viewport?: ViewportConfig;
  /**
   * `compact` puts the title, position, and every control in one toolbar
   * above a card with smaller type — for a deck embedded in a dialog or
   * panel rather than given a page of its own. Default: 'comfortable'.
   */
  density?: 'comfortable' | 'compact';
  className?: string;
  /**
   * Draws the deck's controls — Shuffle, Restart, Previous, the position and
   * progress, and the card's actions (Reveal, or Again and Next) — in place of
   * the deck's own, typically portaled into the host's chrome, as the editor's
   * status bar does. The card then takes the height the controls used. Called
   * on every change while the deck has cards; the end-of-session summary keeps
   * its Retry missed and Study again buttons, which are that screen's content.
   */
  renderControls?: (controls: FlashcardControls) => ReactNode;
  /** Study only these kinds of card (default: every kind). */
  kinds?: readonly FlashcardKind[];
  /** A basic card was rated. */
  onRate?: (event: FlashcardRateEvent) => void;
  /** A multiple-choice card was answered, or its answer shown unchosen (`choiceId` null). */
  onAnswer?: (event: FlashcardAnswerEvent) => void;
  /** The last card of a session was passed and the summary shows. */
  onComplete?: (event: FlashcardCompleteEvent) => void;
}

/** How a person rates a basic card once its answer shows. */
export type FlashcardRating = 'again' | 'got-it';

/**
 * The card an event is about. `id` lasts: a study card's key stays the same
 * when cards are reordered, moved or their answers fixed, so a host can keep
 * progress against it.
 */
export interface FlashcardCardRef {
  id: string;
  kind: FlashcardKind;
  sourceBlockId: string;
  ownerBlockId?: string;
}

export interface FlashcardRateEvent {
  card: FlashcardCardRef;
  rating: FlashcardRating;
  /** Rated while retrying the missed cards. */
  retry: boolean;
}

export interface FlashcardAnswerEvent {
  card: FlashcardCardRef;
  /** The choice picked, or null when the answer was shown without one (counted as missed). */
  choiceId: string | null;
  correct: boolean;
  retry: boolean;
}

export interface FlashcardCompleteEvent {
  /** Every card of the session with how it went (null when passed without a rating). */
  results: Array<{ card: FlashcardCardRef; rating: FlashcardRating | null }>;
  remembered: number;
  missed: number;
  total: number;
  retry: boolean;
}

function cardRef(card: Flashcard): FlashcardCardRef {
  return {
    id: card.id,
    kind: card.kind,
    sourceBlockId: card.sourceBlockId,
    ...(card.ownerBlockId ? { ownerBlockId: card.ownerBlockId } : {}),
  };
}

/** What a host's flashcard controls draw from (`FlashcardView`'s `renderControls`). */
export interface FlashcardControls {
  /** The card on screen, 0-based in this session; `cardCount` once finished. */
  cardIndex: number;
  /** Cards in this session — only the missed ones while retrying. */
  cardCount: number;
  /** The card's answer is showing. */
  revealed: boolean;
  /** Every card is done and the summary is showing. */
  finished: boolean;
  /** The card on screen's kind; undefined once finished. */
  cardKind?: Flashcard['kind'];
  /** The card on screen is the session's last. */
  lastCard: boolean;
  /** How far through the session, 0–1 (a revealed answer counts its card). */
  progress: number;
  /** The cards are shuffled. */
  shuffled: boolean;
  /** Cards rated "Again" so far. */
  missedCount: number;
  /** Previous has somewhere to go. */
  canGoBack: boolean;
  /** Hide the answer, or go back a card (from the summary, to the last card). */
  previous: () => void;
  /** Reveal the answer, or — once it shows — go on without rating the card. */
  next: () => void;
  /** Rate a basic card whose answer shows, and go on. */
  rate: (rating: FlashcardRating) => void;
  /** Shuffle the cards, or put them back in order, and start over. */
  toggleShuffle: () => void;
  /** Start the session over. */
  restart: () => void;
  /** Study only the cards rated "Again". */
  retryMissed: () => void;
}

export interface FlashcardFaceViewProps {
  face: FlashcardFace;
  theme: Theme;
  basePath: string;
  showCodeCopyButton: boolean;
  onCopyCode?: CodeBlockCopyHandler;
  fenceRenderers?: FenceRendererMap;
  viewport?: ViewportConfig;
  customTemplates?: readonly CustomTemplateDefinition[];
}

type FaceContentProps = Omit<FlashcardFaceViewProps, 'viewport'> & {
  viewport: ViewportConfig;
};

const VISUAL_TEMPLATES = new Set([
  'diagram',
  'tree',
  'timeline',
  'map',
  'drawing',
  'layout',
  'barChart',
  'columnChart',
  'pieChart',
  'donutChart',
  'lineChart',
  'areaChart',
  'scatterChart',
]);

function resolveVisualBlock(
  block: Block,
  theme: Theme,
  viewport: ViewportConfig,
  customTemplates?: readonly CustomTemplateDefinition[],
): Block | null {
  const resolved = resolvePageBlock(block);
  const visualTemplate =
    !!resolved.templateName &&
    (VISUAL_TEMPLATES.has(resolved.templateName) ||
      !!customTemplates?.some((definition) => definition.name === resolved.templateName));
  // markdownToDoc has already detected ASCII diagram/tree/timeline fences,
  // populated templateData, and selected the canonical visual template. This
  // component only routes that resolved template through the shared layer
  // materializer; parsing must not drift into the React package.
  if (!visualTemplate) return null;

  const materializationBlock = (resolved.templateBlock ?? block) as DocBlock;
  const { layers, source } = materializeBlockLayers(materializationBlock, {
    theme,
    viewport,
    customTemplates,
    persistentLayers: false,
  });
  if (layers.length === 0 || source === 'fallback') return null;
  return { ...(materializationBlock as unknown as Block), layers };
}

function FaceBlock({
  block,
  depth,
  theme,
  basePath,
  showCodeCopyButton,
  onCopyCode,
  fenceRenderers,
  viewport,
  customTemplates,
}: {
  block: Block;
  depth: number;
} & Omit<FaceContentProps, 'face'>) {
  const Heading = depth === 0 ? 'h2' : depth === 1 ? 'h3' : 'h4';
  const visualBlock = useMemo(
    () => resolveVisualBlock(block, theme, viewport, customTemplates),
    [block, customTemplates, theme, viewport],
  );
  return (
    <section className="squisq-flashcards__content-block" data-source-block-id={block.id}>
      {!visualBlock && block.title && (
        <Heading className="squisq-flashcards__content-title">{block.title}</Heading>
      )}
      {!visualBlock && block.contents && block.contents.length > 0 && (
        <MarkdownRenderer
          nodes={block.contents}
          basePath={basePath}
          theme={theme}
          showCodeCopyButton={showCodeCopyButton}
          onCopyCode={onCopyCode}
          fenceRenderers={fenceRenderers}
        />
      )}
      {(visualBlock || (block.layers && block.layers.length > 0)) && (
        <div
          className="squisq-flashcards__canvas"
          style={{ aspectRatio: `${viewport.width} / ${viewport.height}` }}
        >
          <BlockRenderer
            block={visualBlock ?? block}
            blockTime={Math.max(0, block.duration ?? 0)}
            basePath={basePath}
            viewport={viewport}
            animationsEnabled={false}
            theme={theme}
            muted
          />
        </div>
      )}
      {!visualBlock &&
        block.children?.map((child) => (
          <FaceBlock
            key={child.id}
            block={child}
            depth={depth + 1}
            theme={theme}
            basePath={basePath}
            showCodeCopyButton={showCodeCopyButton}
            onCopyCode={onCopyCode}
            fenceRenderers={fenceRenderers}
            viewport={viewport}
            customTemplates={customTemplates}
          />
        ))}
    </section>
  );
}

function FaceContent(props: FaceContentProps) {
  return (
    <div className="squisq-flashcards__face-content">
      {props.face.blocks.map((block) => (
        <FaceBlock key={block.id} block={block} depth={0} {...props} />
      ))}
    </div>
  );
}

/** Rich, theme-aware renderer for one materialized flashcard face. */
export function FlashcardFaceView(props: FlashcardFaceViewProps) {
  return <FaceContent {...props} viewport={props.viewport ?? VIEWPORT_PRESETS.landscape} />;
}

/** A copy of `values` in an order that depends only on `seed`. */
function shuffled<T>(values: readonly T[], seed: string): T[] {
  return new SeededRandom(hashString(seed) || 1).shuffled(values);
}

/** What a reveal adds to the card, in document order. */
const REVEALED_PARTS =
  '.squisq-flashcards__answer, .squisq-flashcards__feedback, .squisq-flashcards__explanation';

/** Narrowest deck that fits both button rails beside a readable card. */
const SIDE_RAILS_MIN_WIDTH = 860;

/**
 * Whether a deck of this size is landscape enough to carry its buttons in
 * rails beside the card. Rails enter at the player's landscape ratio (1.2,
 * as in useViewportOrientation) but leave only below 1.1: in a host that
 * sizes the deck to its content, the narrower card wraps taller, and that
 * must not flip the layout straight back.
 */
function wantsSideRails(width: number, height: number, current: boolean): boolean {
  if (width < SIDE_RAILS_MIN_WIDTH || height <= 0) return false;
  return width / height >= (current ? 1.1 : 1.2);
}

function isInteractiveTarget(target: EventTarget | null): boolean {
  return (
    target instanceof Element &&
    !!target.closest('button, a, input, select, textarea, [contenteditable="true"]')
  );
}

/** Whether a key was pressed in an open menu or dialog that is not the deck's own. */
function isInOtherLayer(target: EventTarget | null, deck: Element | null): boolean {
  if (!(target instanceof Element)) return false;
  const layer = target.closest('[role="menu"], [role="dialog"], [aria-modal="true"]');
  return !!layer && !layer.contains(deck);
}

export function FlashcardView({
  doc,
  theme,
  basePath = '.',
  source = 'auto',
  shuffle: initialShuffle = false,
  globalKeyboardShortcuts = false,
  showCodeCopyButton = false,
  onCopyCode,
  fenceRenderers,
  viewport = VIEWPORT_PRESETS.landscape,
  density = 'comfortable',
  className,
  renderControls,
  kinds,
  onRate,
  onAnswer,
  onComplete,
}: FlashcardViewProps) {
  const compact = density === 'compact';
  // The host draws the controls (the editor's status bar): no toolbar, no
  // footer, no side rails.
  const hostControls = !!renderControls;
  const rootClassName =
    'squisq-flashcards' +
    (compact ? ' squisq-flashcards--compact' : '') +
    (className ? ` ${className}` : '');
  const activeTheme = useMemo(() => theme ?? resolveThemeForDoc(doc), [doc, theme]);
  const kindsKey = kinds?.join(',');
  const deck = useMemo(() => {
    const built = materializeFlashcards(doc, { source });
    const wanted = kindsKey?.split(',');
    return wanted
      ? { ...built, cards: built.cards.filter((card) => wanted.includes(card.kind)) }
      : built;
  }, [doc, source, kindsKey]);
  // Hosts pass callbacks inline; the handlers read the latest ones.
  const callbacks = useRef({ onRate, onAnswer, onComplete });
  callbacks.current = { onRate, onAnswer, onComplete };
  const [shuffleEnabled, setShuffleEnabled] = useState(initialShuffle);
  const [sessionSeed, setSessionSeed] = useState(1);
  const [cardIndex, setCardIndex] = useState(0);
  const [revealed, setRevealed] = useState(false);
  const [selectedChoiceId, setSelectedChoiceId] = useState<string | null>(null);
  const [ratings, setRatings] = useState<Record<string, FlashcardRating>>({});
  const [retryIds, setRetryIds] = useState<string[] | null>(null);
  const cardViewportRef = useRef<HTMLElement>(null);
  const [deckElement, setDeckElement] = useState<HTMLDivElement | null>(null);
  const [sideRails, setSideRails] = useState(false);

  const orderedCards = useMemo(
    () =>
      shuffleEnabled ? shuffled(deck.cards, `${doc.articleId}:${sessionSeed}`) : [...deck.cards],
    [deck.cards, doc.articleId, sessionSeed, shuffleEnabled],
  );
  const sessionCards = useMemo(() => {
    const retryCards = (retryIds ?? [])
      .map((id) => orderedCards.find((card) => card.id === id))
      .filter((card): card is Flashcard => !!card);
    // A changed deck renders once before the effect below resets the session,
    // and may hold none of the missed cards.
    return retryCards.length > 0 ? retryCards : orderedCards;
  }, [orderedCards, retryIds]);
  const currentCard = sessionCards[cardIndex];
  const finished = sessionCards.length > 0 && cardIndex >= sessionCards.length;
  // The choices in the order shown: what the number keys pick from.
  const choices = useMemo(
    () =>
      currentCard?.choices ? shuffled(currentCard.choices, `${currentCard.id}:${sessionSeed}`) : [],
    [currentCard, sessionSeed],
  );
  /** Tell the host the session is over, once, from the handler that ends it. */
  const complete = useCallback(
    (finalRatings: Record<string, FlashcardRating>) => {
      const handler = callbacks.current.onComplete;
      if (!handler) return;
      const results = sessionCards.map((card) => ({
        card: cardRef(card),
        rating: finalRatings[card.id] ?? null,
      }));
      handler({
        results,
        remembered: results.filter((result) => result.rating === 'got-it').length,
        missed: results.filter((result) => result.rating === 'again').length,
        total: results.length,
        retry: retryIds !== null,
      });
    },
    [retryIds, sessionCards],
  );

  const resetPosition = useCallback(() => {
    setCardIndex(0);
    setRevealed(false);
    setSelectedChoiceId(null);
  }, []);

  const restart = useCallback(() => {
    setRatings({});
    setRetryIds(null);
    resetPosition();
    setSessionSeed((seed) => seed + 1);
  }, [resetPosition]);

  useEffect(() => {
    setRatings({});
    setRetryIds(null);
    resetPosition();
  }, [deck, resetPosition]);

  useEffect(() => {
    if (cardViewportRef.current) cardViewportRef.current.scrollTop = 0;
  }, [cardIndex, retryIds]);

  // A revealed answer can land below the fold — under a long question or a
  // quiz's choices. Scroll just far enough to show it, never past its start,
  // so as much of the question as fits stays in view.
  useEffect(() => {
    const viewport = cardViewportRef.current;
    if (!revealed || !viewport) return;
    const revealedParts = viewport.querySelectorAll<HTMLElement>(REVEALED_PARTS);
    if (revealedParts.length === 0) return;
    const bounds = viewport.getBoundingClientRect();
    const first = revealedParts[0].getBoundingClientRect();
    const last = revealedParts[revealedParts.length - 1].getBoundingClientRect();
    const delta = Math.min(last.bottom - bounds.bottom, first.top - bounds.top - 12);
    if (delta > 0) viewport.scrollTop += delta;
  }, [revealed, cardIndex, retryIds]);

  // Height is what a landscape deck runs short of, so its buttons move into
  // rails beside the card instead of a row beneath it. Measured on the
  // deck's own box, which is often a pane rather than the window. Compact
  // decks keep every control in their toolbar.
  useLayoutEffect(() => {
    if (compact || hostControls || !deckElement) return;
    const measure = () => {
      const { width, height } = deckElement.getBoundingClientRect();
      setSideRails((current) => wantsSideRails(width, height, current));
    };
    measure();
    if (typeof ResizeObserver === 'undefined') return;
    const observer = new ResizeObserver(measure);
    observer.observe(deckElement);
    return () => observer.disconnect();
  }, [compact, hostControls, deckElement]);

  const revealAnswer = useCallback(() => {
    if (!currentCard) return;
    setRevealed(true);
    if (currentCard.kind === 'multiple-choice' && selectedChoiceId === null) {
      setRatings((current) => ({ ...current, [currentCard.id]: 'again' }));
      callbacks.current.onAnswer?.({
        card: cardRef(currentCard),
        choiceId: null,
        correct: false,
        retry: retryIds !== null,
      });
    }
  }, [currentCard, retryIds, selectedChoiceId]);

  const nextCard = useCallback(() => {
    if (!currentCard) return;
    if (!revealed) {
      revealAnswer();
      return;
    }
    if (cardIndex === sessionCards.length - 1) complete(ratings);
    setCardIndex((index) => index + 1);
    setRevealed(false);
    setSelectedChoiceId(null);
  }, [cardIndex, complete, currentCard, ratings, revealAnswer, revealed, sessionCards.length]);

  const previousCard = useCallback(() => {
    if (finished) {
      setCardIndex(Math.max(0, sessionCards.length - 1));
      setRevealed(true);
      return;
    }
    if (revealed) {
      setRevealed(false);
      setSelectedChoiceId(null);
      return;
    }
    if (cardIndex > 0) {
      setCardIndex((index) => index - 1);
      setRevealed(true);
      setSelectedChoiceId(null);
    }
  }, [cardIndex, finished, revealed, sessionCards.length]);

  const choose = useCallback(
    (choice: FlashcardChoice) => {
      if (!currentCard || revealed) return;
      setSelectedChoiceId(choice.id);
      setRevealed(true);
      setRatings((current) => ({
        ...current,
        [currentCard.id]: choice.correct ? 'got-it' : 'again',
      }));
      callbacks.current.onAnswer?.({
        card: cardRef(currentCard),
        choiceId: choice.id,
        correct: choice.correct,
        retry: retryIds !== null,
      });
    },
    [currentCard, retryIds, revealed],
  );

  const rate = useCallback(
    (rating: FlashcardRating) => {
      if (!currentCard) return;
      const next = { ...ratings, [currentCard.id]: rating };
      setRatings(next);
      callbacks.current.onRate?.({
        card: cardRef(currentCard),
        rating,
        retry: retryIds !== null,
      });
      if (cardIndex === sessionCards.length - 1) complete(next);
      setCardIndex((index) => index + 1);
      setRevealed(false);
      setSelectedChoiceId(null);
    },
    [cardIndex, complete, currentCard, ratings, retryIds, sessionCards.length],
  );

  const handleShortcut = useCallback(
    (event: KeyboardEvent | ReactKeyboardEvent<HTMLDivElement>) => {
      if (event.defaultPrevented || isInteractiveTarget(event.target)) return;
      if (event.altKey || event.ctrlKey || event.metaKey) return;
      if (globalKeyboardShortcuts && isInOtherLayer(event.target, deckElement)) return;
      if (/^[1-9]$/.test(event.key) && currentCard?.kind === 'multiple-choice' && !revealed) {
        const choice = choices[Number(event.key) - 1];
        if (choice) {
          event.preventDefault();
          choose(choice);
        }
        return;
      }
      // Checked after the digits, which some keyboards type with Shift.
      if (event.shiftKey) return;
      if (event.key === 'ArrowLeft') {
        event.preventDefault();
        previousCard();
      } else if (event.key === 'ArrowRight' || event.key === ' ' || event.key === 'Enter') {
        event.preventDefault();
        nextCard();
      }
    },
    [
      choices,
      choose,
      currentCard,
      deckElement,
      globalKeyboardShortcuts,
      nextCard,
      previousCard,
      revealed,
    ],
  );

  useEffect(() => {
    if (!globalKeyboardShortcuts) return;
    const listener = (event: KeyboardEvent) => handleShortcut(event);
    document.addEventListener('keydown', listener);
    return () => document.removeEventListener('keydown', listener);
  }, [globalKeyboardShortcuts, handleShortcut]);

  const faceProps = {
    theme: activeTheme,
    basePath,
    showCodeCopyButton,
    onCopyCode,
    fenceRenderers,
    viewport,
    customTemplates: doc.customTemplates,
  };
  const titleFont = resolveFontFamily(activeTheme.typography.titleFont, 'Georgia, serif');
  const bodyFont = resolveFontFamily(activeTheme.typography.bodyFont, 'system-ui, sans-serif');
  const rootStyle = {
    '--squisq-flashcards-bg': activeTheme.colors.background,
    '--squisq-flashcards-surface': activeTheme.colors.backgroundLight,
    '--squisq-flashcards-text': activeTheme.colors.text,
    '--squisq-flashcards-muted': activeTheme.colors.textMuted,
    '--squisq-flashcards-primary': activeTheme.colors.primary,
    '--squisq-flashcards-secondary': activeTheme.colors.secondary,
    '--squisq-flashcards-highlight': activeTheme.colors.highlight,
    '--squisq-flashcards-warning': activeTheme.colors.warning,
    '--squisq-flashcards-radius': `${activeTheme.style.borderRadius ?? 18}px`,
    '--squisq-flashcards-title-font': titleFont,
    '--squisq-flashcards-body-font': bodyFont,
  } as CSSProperties;

  const missedIds = deck.cards
    .filter((card) => ratings[card.id] === 'again')
    .map((card) => card.id);
  const gotItCount = deck.cards.filter((card) => ratings[card.id] === 'got-it').length;
  const lastCard = cardIndex === sessionCards.length - 1;
  const toggleShuffle = () => {
    setShuffleEnabled((enabled) => !enabled);
    restart();
  };
  const retryMissed = () => {
    if (missedIds.length === 0) return;
    setRetryIds(missedIds);
    resetPosition();
  };
  const controls: FlashcardControls = {
    cardIndex: Math.min(cardIndex, sessionCards.length),
    cardCount: sessionCards.length,
    revealed,
    finished,
    cardKind: currentCard?.kind,
    lastCard,
    progress: sessionCards.length
      ? Math.min(1, (cardIndex + (revealed ? 1 : 0)) / sessionCards.length)
      : 0,
    shuffled: shuffleEnabled,
    missedCount: missedIds.length,
    canGoBack: cardIndex > 0 || revealed,
    previous: previousCard,
    next: nextCard,
    rate,
    toggleShuffle,
    restart,
    retryMissed,
  };

  if (deck.cards.length === 0) {
    return (
      <div
        className={`${rootClassName} squisq-flashcards--empty`}
        style={rootStyle}
        role="region"
        aria-label="Flashcards"
      >
        <div className="squisq-flashcards__empty-card">
          <h2>No complete flashcards yet</h2>
          <p>Add an answer beneath a heading, or nest an answer block under a question.</p>
          {deck.diagnostics.length > 0 && (
            <ul>
              {deck.diagnostics.map((diagnostic, index) => (
                <li key={`${diagnostic.blockId}-${diagnostic.code}-${index}`}>
                  {diagnostic.message}
                </li>
              ))}
            </ul>
          )}
        </div>
      </div>
    );
  }

  if (finished) {
    return (
      <div
        className={rootClassName}
        style={rootStyle}
        role="region"
        aria-label="Flashcard session summary"
        tabIndex={0}
        onKeyDown={globalKeyboardShortcuts ? undefined : handleShortcut}
      >
        <div className="squisq-flashcards__summary">
          <span className="squisq-flashcards__eyebrow">Session complete</span>
          <h2>{gotItCount} remembered</h2>
          <p>
            {missedIds.length === 0
              ? `You completed all ${deck.cards.length} cards.`
              : `${missedIds.length} ${missedIds.length === 1 ? 'card needs' : 'cards need'} another look.`}
          </p>
          <div className="squisq-flashcards__summary-actions">
            {missedIds.length > 0 && (
              <button
                type="button"
                className="squisq-flashcards__button squisq-flashcards__button--primary"
                onClick={retryMissed}
              >
                Retry missed
              </button>
            )}
            <button type="button" className="squisq-flashcards__button" onClick={restart}>
              Study again
            </button>
            {/* The host's controls carry Previous. */}
            {!hostControls && (
              <button type="button" className="squisq-flashcards__button" onClick={previousCard}>
                Previous card
              </button>
            )}
          </div>
        </div>
        {renderControls?.(controls)}
      </div>
    );
  }

  const selectedChoice = choices.find((choice) => choice.id === selectedChoiceId);
  const position = `Card ${cardIndex + 1} of ${sessionCards.length}`;
  const nextLabel = revealed ? (lastCard ? 'Finish' : 'Next card') : 'Reveal';
  const railsActive = sideRails && !compact && !hostControls;

  const tools = (
    <div className="squisq-flashcards__tools">
      <button
        type="button"
        className="squisq-flashcards__tool"
        aria-pressed={shuffleEnabled}
        onClick={toggleShuffle}
      >
        Shuffle
      </button>
      <button type="button" className="squisq-flashcards__tool" onClick={restart}>
        Restart
      </button>
    </div>
  );

  // There is no shortcut hint line, so the buttons carry the shortcuts as
  // tooltips.
  const previousButton = (
    <button
      type="button"
      className="squisq-flashcards__button"
      disabled={!controls.canGoBack}
      onClick={previousCard}
      aria-keyshortcuts="ArrowLeft"
      title="Previous (←)"
    >
      Previous
    </button>
  );
  const progressBar = (
    <div className="squisq-flashcards__progress" aria-hidden="true">
      <span style={{ width: `${controls.progress * 100}%` }} />
    </div>
  );
  const ratingButtons = [
    <button
      key="again"
      type="button"
      className="squisq-flashcards__button"
      onClick={() => rate('again')}
    >
      Again
    </button>,
    <button
      key="got-it"
      type="button"
      className="squisq-flashcards__button squisq-flashcards__button--primary"
      onClick={() => rate('got-it')}
    >
      {lastCard ? 'Finish' : 'Next'}
    </button>,
  ];
  // A row ends on the primary action; a rail starts with it. Reordered in
  // the DOM rather than by CSS so Tab follows what the eye sees.
  if (railsActive) ratingButtons.reverse();
  const primaryActions = (
    <div className="squisq-flashcards__primary-actions">
      {revealed && currentCard.kind === 'basic' ? (
        ratingButtons
      ) : (
        <button
          type="button"
          className="squisq-flashcards__button squisq-flashcards__button--primary"
          onClick={nextCard}
          aria-keyshortcuts="Space ArrowRight"
          title={`${nextLabel} (Space or →)`}
        >
          {nextLabel}
        </button>
      )}
    </div>
  );

  return (
    <div
      ref={setDeckElement}
      className={rootClassName + (railsActive ? ' squisq-flashcards--side-rails' : '')}
      style={rootStyle}
      role="region"
      aria-label="Flashcards"
      tabIndex={0}
      onKeyDown={globalKeyboardShortcuts ? undefined : handleShortcut}
    >
      <header className="squisq-flashcards__header">
        <div className="squisq-flashcards__deck-copy">
          {deck.title && <h1 title={compact ? deck.title : undefined}>{deck.title}</h1>}
          {compact && !hostControls && (
            <span className="squisq-flashcards__position">{position}</span>
          )}
        </div>
        {hostControls ? null : compact ? (
          <div className="squisq-flashcards__controls">
            {tools}
            <div className="squisq-flashcards__navigation">
              {previousButton}
              {primaryActions}
            </div>
          </div>
        ) : (
          tools
        )}
      </header>

      {compact && !hostControls && progressBar}

      <main
        ref={cardViewportRef}
        className="squisq-flashcards__card"
        data-card-kind={currentCard.kind}
        aria-label="Scrollable flashcard content"
        tabIndex={0}
      >
        {currentCard.label && <div className="squisq-flashcards__label">{currentCard.label}</div>}
        <section className="squisq-flashcards__front" aria-label="Question">
          <FaceContent {...faceProps} face={currentCard.front} />
        </section>

        {currentCard.kind === 'multiple-choice' && (
          <div className="squisq-flashcards__choices" role="group" aria-label="Answer choices">
            {choices.map((choice, index) => {
              const selected = selectedChoiceId === choice.id;
              const status = revealed
                ? choice.correct
                  ? 'correct'
                  : selected
                    ? 'incorrect'
                    : 'idle'
                : 'idle';
              return (
                <button
                  key={choice.id}
                  type="button"
                  className="squisq-flashcards__choice"
                  data-choice-status={status}
                  aria-pressed={selected}
                  aria-keyshortcuts={index < 9 ? String(index + 1) : undefined}
                  disabled={revealed}
                  onClick={() => choose(choice)}
                >
                  <span className="squisq-flashcards__choice-key" aria-hidden="true">
                    {index + 1}
                  </span>
                  <FaceContent {...faceProps} face={choice.content} />
                </button>
              );
            })}
          </div>
        )}

        {revealed && currentCard.kind === 'basic' && (
          // The rule above the answer marks it; aria-label names it for
          // assistive tech without spending a visible line on an eyebrow.
          <section className="squisq-flashcards__answer" aria-label="Answer">
            <FaceContent {...faceProps} face={currentCard.back} />
          </section>
        )}

        {revealed && currentCard.kind === 'multiple-choice' && (
          <div
            className="squisq-flashcards__feedback"
            data-correct={selectedChoice?.correct === true}
            aria-live="polite"
          >
            <strong>
              {selectedChoice === undefined
                ? 'Answer revealed'
                : selectedChoice.correct
                  ? 'Correct'
                  : 'Not quite'}
            </strong>
            {!selectedChoice?.correct && (
              <div className="squisq-flashcards__correct-answer">
                <span>The correct answer is</span>
                <FaceContent {...faceProps} face={currentCard.back} />
              </div>
            )}
          </div>
        )}

        {revealed && currentCard.explanation && (
          <section className="squisq-flashcards__explanation" aria-label="Explanation">
            <span className="squisq-flashcards__answer-label">Explanation</span>
            <FaceContent {...faceProps} face={currentCard.explanation} />
          </section>
        )}
      </main>

      {/* A comfortable deck reads its position and progress beside Previous
          rather than spending a row above the card on them; a compact one
          shows them under the title. Side rails split these two groups to
          either side of the card. */}
      {!compact && !hostControls && (
        <footer className="squisq-flashcards__footer">
          <div className="squisq-flashcards__back">
            {previousButton}
            <div className="squisq-flashcards__progress-group">
              <span className="squisq-flashcards__position">{position}</span>
              {progressBar}
            </div>
          </div>
          {primaryActions}
        </footer>
      )}
      {renderControls?.(controls)}
    </div>
  );
}
