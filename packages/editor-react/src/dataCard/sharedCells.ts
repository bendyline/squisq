/**
 * What the data cards over the same cells of one file have in common.
 *
 * Such cards share an edit journal, but each has a grid and a formula session
 * of its own. A change made in one card is therefore repeated on the others,
 * so that all of them show, count and save the same unsaved work.
 */

import type { EditJournal, TableStoreClient } from '@bendyline/squisq-grid-react';
import type { TableCellEdit, TableEditResult, TableQueryProvider } from '@bendyline/squisq/table';
import type { FormulaEditRecord, XlsxFormulaSession } from './formulaSupport';
import type { IngestedSidecar } from './ingestAdapters';

export type EditListener = (edits: readonly TableCellEdit[], result: TableEditResult) => void;
type FormulaEdits = ReadonlyMap<string, FormulaEditRecord>;

/** One card's copy of the cells. */
export interface CellsCard {
  store: TableStoreClient;
  formulaSession: XlsxFormulaSession | null;
  /** The session's own unsaved formulas. */
  formulaEdits: FormulaEdits;
  ingested: IngestedSidecar;
  bytes: ArrayBuffer;
  /**
   * The grid has asked for its rows. What it applies before that is the
   * journal it was given, which is no change.
   */
  opened: boolean;
  /** Grids to tell of edits that another card made. */
  listeners: Set<EditListener>;
  /** Draws the card's counts and its save button again. */
  refresh: () => void;
}

export class SharedCells {
  readonly cards = new Set<CellsCard>();
  /** Grows with every change, so a card that was loading meanwhile can tell. */
  changes = 0;
  /** One card saves for all: the same edits saved twice at once would come back undone. */
  saving = false;
  /** Unsaved formulas for the next card, as the card that last changed something holds them. */
  formulaEdits: FormulaEdits = new Map();

  /** Puts `edits` into the stores and on the screen of the other cards. */
  repeatValues(card: CellsCard, edits: TableCellEdit[]): void {
    this.repeat(card, async (other) => {
      const result = await other.store.applyEdits(edits);
      for (const listener of other.listeners) listener(edits, result);
    });
  }

  /** Makes the same change to the other cards' formulas; its results come as values. */
  repeatFormulas(card: CellsCard, change: (session: XlsxFormulaSession) => Promise<unknown>): void {
    this.formulaEdits = card.formulaEdits;
    this.repeat(card, async (other) => {
      if (other.formulaSession) await change(other.formulaSession);
    });
  }

  private repeat(card: CellsCard, change: (other: CellsCard) => Promise<void>): void {
    this.changes++;
    for (const other of this.cards) {
      // A card that is closed meanwhile fails its requests, and has nothing to show.
      if (other !== card) change(other).then(other.refresh, () => undefined);
    }
  }
}

const cellsOfJournal = new WeakMap<EditJournal, SharedCells>();

export function sharedCellsFor(journal: EditJournal): SharedCells {
  let cells = cellsOfJournal.get(journal);
  if (!cells) {
    cells = new SharedCells();
    cellsOfJournal.set(journal, cells);
  }
  return cells;
}

/** A card's store as its grid uses it: every edit is repeated on the other cards. */
export function sharedProvider(
  cells: SharedCells,
  store: TableStoreClient,
  ownCard: () => CellsCard,
): TableQueryProvider {
  return {
    describe: () => store.describe(),
    setView: (view) => {
      ownCard().opened = true;
      return store.setView(view);
    },
    rows: (start, count) => store.rows(start, count),
    distinct: (col, limit) => store.distinct(col, limit),
    applyEdits: (edits) => {
      if (ownCard().opened) cells.repeatValues(ownCard(), edits);
      return store.applyEdits(edits);
    },
    dispose: () => store.dispose(),
  };
}
