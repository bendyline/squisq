/**
 * DataGrid — the virtualized grid over a `TableQueryProvider`.
 *
 * Rendering model: TanStack Virtual drives ROW virtualization only (at the
 * ~20-column design target, column virtualization buys nothing and costs
 * sticky-header/selection complexity); columns are a CSS grid template from
 * the width map. The grid owns a bounded scroll container
 * (`overscroll-behavior: contain`) — it never scrolls the document.
 *
 * Interaction contract:
 *  - selection: rectangular `{anchor, focus}` in view coordinates; roving
 *    tabIndex on the focused cell (real focus — the cell editor needs it);
 *  - keyboard: arrows move, Shift extends, Ctrl/Cmd jumps to data edges,
 *    PageUp/Down by viewport, Home/End row-wise, Ctrl/Cmd+Home/End
 *    grid-wise, Enter commits+moves down, Tab commits+moves right, F2 or
 *    typing opens the editor, Escape cancels, Ctrl/Cmd+A selects all,
 *    Ctrl/Cmd+Z / +Shift+Z drive the edit journal;
 *  - clipboard: `copy` writes TSV (`text/plain`) + `<table>` (`text/html`)
 *    from the selection prefetch cache (capped; truncation is announced, and
 *    a row that has not loaded ends the copy, never becomes a blank row);
 *  - edits: committed per cell through `provider.applyEdits` + the journal;
 *    the view is NEVER auto re-sorted after an edit — `staleView` drives an
 *    explicit refresh affordance instead;
 *  - sort headers cycle asc → desc → none; Shift+click appends a term.
 *
 * Theming: every color and shadow resolves through `--squisq-grid-*` tokens
 * with literal fallbacks (styles/index.css), so the grid works standalone;
 * editor-react aliases the tokens onto its chrome palette.
 */

import {
  useCallback,
  useEffect,
  useLayoutEffect,
  useMemo,
  useRef,
  useState,
  type KeyboardEvent,
  type ReactElement,
} from 'react';
import { useVirtualizer } from '@tanstack/react-virtual';
import type {
  FilterOp,
  TableCellEdit,
  TableCellValue,
  TableDistinctResult,
  TableColumnKind,
  TableEditResult,
  TableQueryProvider,
  TableSchema,
  TableViewState,
} from '@bendyline/squisq/table';
import { serializeTableViewState } from '@bendyline/squisq/table';
import type { EditJournal, JournalEntry } from './store/journal.js';

const ROW_HEIGHT = 28;
const PAGE_SIZE = 200;
const OVERSCAN = 12;
const DEFAULT_HEIGHT = 420;
const COPY_CELL_CAP = 50_000;
const DEFAULT_COL_WIDTH = 140;

export interface DataGridProps {
  provider: TableQueryProvider;
  /** Present = editable; the journal records batches for undo + save. */
  journal?: EditJournal;
  view: TableViewState;
  onViewChange?: (view: TableViewState) => void;
  /** False = view state is session-only ("not saved to document" hint). */
  viewPersisted?: boolean;
  onSave?: () => void | Promise<void>;
  saving?: boolean;
  height?: number;
  /** Virtual row height in CSS pixels (default 28). */
  rowHeight?: number;
  /** Show the per-column filter controls beneath the sortable header. */
  showFilters?: boolean;
  /** Initial/fallback widths for columns before user resizing. */
  defaultColumnWidths?: readonly number[];
  /** Reason editing is unavailable (e.g. parquet sidecars). */
  readOnlyReason?: string;
  /**
   * Per-cell lock predicate (source row id + column). A locked cell renders
   * with a lock affordance and refuses edits while its neighbors stay
   * editable — how XLSX keeps formula/date cells safe from value patching.
   */
  isCellLocked?: (rowId: number, col: number) => boolean;
  /** Tooltip/announcement for locked cells. */
  lockedReason?: string;
  /**
   * Formula editing, when the host has a calculation engine. A cell whose
   * `getFormula` returns text edits as `=formula`; any committed draft
   * starting with `=` routes through `commitFormula`, whose returned
   * `updates` (the edited cell plus recalculated dependents) are applied to
   * the provider and the visible cache.
   */
  formulaSupport?: FormulaSupport;
  /**
   * Notified after each committed VALUE edit. A host mirroring edits into a
   * calculation engine may RETURN the recalculated dependent updates, which
   * the grid applies to the provider and the visible cache — this is what
   * makes formula cells recalc live when a plain value changes.
   */
  onCellEdited?: (edit: TableCellEdit) => void | TableCellEdit[] | Promise<void | TableCellEdit[]>;
  /**
   * Subscribe to edits that reach the provider without this grid, for example
   * from a second grid over the same cells and journal; the grid then shows
   * them. Returns the unsubscribe function. Keep its identity stable.
   */
  onOutsideEdits?: (
    listener: (edits: readonly TableCellEdit[], result: TableEditResult) => void,
  ) => () => void;
  /** Unsaved formula edits (kept outside the value journal) for the save bar. */
  extraDirtyCount?: number;
  /**
   * Discard handler for those formula edits (runs beside journal discard).
   * The host reverts its engine + provider; the grid then refetches.
   */
  onDiscardExtra?: () => void | Promise<void>;
  className?: string;
}

export interface FormulaCommitResult {
  ok: boolean;
  /** User-facing message when `ok` is false (parse error, budget, …). */
  error?: string;
  /** Value updates to apply: the edited cell + recalculated dependents. */
  updates?: TableCellEdit[];
}

export interface FormulaSupport {
  /** Formula source (no `=`) for a cell, or undefined for plain values. */
  getFormula(rowId: number, col: number): string | undefined;
  commitFormula(rowId: number, col: number, formula: string): Promise<FormulaCommitResult>;
}

interface CellPos {
  row: number;
  col: number;
}

interface Selection {
  anchor: CellPos;
  focus: CellPos;
}

interface PageCache {
  version: number;
  pages: Map<number, { rowIds: number[]; cells: TableCellValue[][] }>;
}

function cellDisplay(value: TableCellValue): string {
  if (value === null || value === undefined) return '';
  if (typeof value === 'boolean') return value ? 'true' : 'false';
  return String(value);
}

function coerceInput(text: string, kind: TableColumnKind): TableCellValue | { error: string } {
  const trimmed = text.trim();
  if (trimmed === '') return null;
  if (kind === 'number') {
    const value = Number(trimmed);
    if (!Number.isFinite(value)) return { error: 'not a number' };
    return value;
  }
  if (kind === 'boolean') {
    if (/^(?:true|1)$/i.test(trimmed)) return true;
    if (/^(?:false|0)$/i.test(trimmed)) return false;
    return { error: 'true or false' };
  }
  return text;
}

interface FilterOpChoice {
  op: FilterOp;
  glyph: string;
  label: string;
  /**
   * Takes no value: the clause matches on blankness alone (`=`/`!=` with an
   * empty value in the persisted grammar), the filter input clears and
   * disables while active.
   */
  unary?: true;
}

/** Text-matching choices (string/date columns; case toggle applies). */
const TEXT_OP_CHOICES: readonly FilterOpChoice[] = [
  { op: '~', glyph: '~', label: 'Contains' },
  { op: '!~', glyph: '!~', label: "Doesn't contain" },
  { op: '=', glyph: '=', label: 'Equals' },
  { op: '!=', glyph: '≠', label: 'Not equal' },
  { op: '^~', glyph: '^', label: 'Starts with' },
  { op: '$~', glyph: '$', label: 'Ends with' },
];

/** Comparison choices (every kind; the whole set for numeric columns). */
const COMPARE_OP_CHOICES: readonly FilterOpChoice[] = [
  { op: '=', glyph: '=', label: 'Equals' },
  { op: '!=', glyph: '≠', label: 'Not equal' },
  { op: '<', glyph: '<', label: 'Less than' },
  { op: '>', glyph: '>', label: 'Greater than' },
  { op: '<=', glyph: '≤', label: 'At most' },
  { op: '>=', glyph: '≥', label: 'At least' },
];

/** Value-less blankness tests, offered on every column kind. In the
 * persisted grammar these are `=`/`!=` with an empty (quoted) value —
 * `filter=Notes=""` — which the reference matcher and kernel already
 * define as "cell is blank". */
const UNARY_OP_CHOICES: readonly FilterOpChoice[] = [
  { op: '=', glyph: '∅', label: 'Is empty', unary: true },
  { op: '!=', glyph: '≠∅', label: 'Is not empty', unary: true },
];

function opChoicesFor(kind: TableColumnKind): readonly FilterOpChoice[] {
  if (kind === 'number' || kind === 'boolean') {
    return [...COMPARE_OP_CHOICES, ...UNARY_OP_CHOICES];
  }
  // Text-ish columns hold anything ("mixed"), so they get both families.
  return [
    ...TEXT_OP_CHOICES,
    ...COMPARE_OP_CHOICES.filter((choice) => choice.op !== '=' && choice.op !== '!='),
    ...UNARY_OP_CHOICES,
  ];
}

function defaultOpFor(kind: TableColumnKind): FilterOp {
  return kind === 'number' || kind === 'boolean' ? '=' : '~';
}

interface FilterOpState {
  op: FilterOp;
  caseSensitive: boolean;
  unary?: boolean;
}

function choiceMatches(choice: FilterOpChoice, state: FilterOpState): boolean {
  return choice.op === state.op && (choice.unary === true) === (state.unary === true);
}

function glyphFor(kind: TableColumnKind, state: FilterOpState): string {
  return (
    opChoicesFor(kind).find((choice) => choiceMatches(choice, state))?.glyph ??
    TEXT_OP_CHOICES.find((choice) => choice.op === state.op)?.glyph ??
    state.op
  );
}

/** Distinct values offered in the filter value picker before capping. */
const VALUE_MENU_LIMIT = 100;

/** Ops the case-sensitivity toggle applies to. */
const CASE_CAPABLE_OPS: readonly FilterOp[] = ['=', '!=', '~', '!~', '^~', '$~'];

function normalizedRange(selection: Selection): { r0: number; r1: number; c0: number; c1: number } {
  return {
    r0: Math.min(selection.anchor.row, selection.focus.row),
    r1: Math.max(selection.anchor.row, selection.focus.row),
    c0: Math.min(selection.anchor.col, selection.focus.col),
    c1: Math.max(selection.anchor.col, selection.focus.col),
  };
}

/** The last row a copy of `range` writes; the rest is over the cell cap. */
function lastCopyRow({ r0, r1, c0, c1 }: ReturnType<typeof normalizedRange>): number {
  return Math.min(r1, r0 + Math.floor(COPY_CELL_CAP / (c1 - c0 + 1)) - 1);
}

export function DataGrid({
  provider,
  journal,
  view,
  onViewChange,
  viewPersisted = true,
  onSave,
  saving = false,
  height = DEFAULT_HEIGHT,
  rowHeight = ROW_HEIGHT,
  showFilters = true,
  defaultColumnWidths,
  readOnlyReason,
  isCellLocked,
  lockedReason,
  formulaSupport,
  onCellEdited,
  onOutsideEdits,
  extraDirtyCount = 0,
  onDiscardExtra,
  className,
}: DataGridProps): ReactElement {
  const [schema, setSchema] = useState<TableSchema | null>(null);
  const [viewRowCount, setViewRowCount] = useState(0);
  const [issueNote, setIssueNote] = useState<string | null>(null);
  const [staleView, setStaleView] = useState(false);
  const [selection, setSelection] = useState<Selection | null>(null);
  const [editing, setEditing] = useState<(CellPos & { draft: string; error?: string }) | null>(
    null,
  );
  const [colWidths, setColWidths] = useState<Record<number, number>>({});
  /** Per-column filter operator + case flag (defaults derive from kind/view). */
  const [filterOps, setFilterOps] = useState<Record<number, FilterOpState>>({});
  /** Column whose operator menu is open, if any. */
  const [opMenuCol, setOpMenuCol] = useState<number | null>(null);
  /**
   * Header menus render at GRID-ROOT level (the scroller's `overflow: auto`
   * would clip a menu positioned inside a header cell at the card's edges),
   * anchored to their button's rect at open time and clamped in-bounds by a
   * layout effect once their real size is known.
   */
  const [opMenuPos, setOpMenuPos] = useState({ left: 0, top: 0 });
  const [valueMenuPos, setValueMenuPos] = useState({ left: 0, top: 0 });
  /** Column whose distinct-values menu is open, and its (async) payload. */
  const [valueMenuCol, setValueMenuCol] = useState<number | null>(null);
  const [valueMenuData, setValueMenuData] = useState<
    { col: number; result: TableDistinctResult } | { col: number; error: string } | null
  >(null);
  /** Counts the pickers opened, so that only the last one takes an answer. */
  const valueRequest = useRef(0);
  const [dirtyTick, setDirtyTick] = useState(0);
  const [announce, setAnnounce] = useState('');
  /** Why the provider last failed; shown in the footer until it answers again. */
  const [providerError, setProviderError] = useState<string | null>(null);
  // Re-render + refetch signal. It must be a REAL dependency of the windowed
  // fetch effect: after applyView clears the page cache, neither
  // `virtualItems` nor `viewRowCount` necessarily changes (same row count,
  // same scroll box), so without this tick the effect never re-runs and the
  // grid renders empty rows. jsdom cannot show this; the browser e2e does.
  const [fetchTick, setFetchTick] = useState(0);

  const bodyRef = useRef<HTMLDivElement | null>(null);
  /** Grid root — the positioning context both header menus clamp within. */
  const rootRef = useRef<HTMLDivElement | null>(null);
  const opMenuRef = useRef<HTMLDivElement | null>(null);
  const valueMenuRef = useRef<HTMLDivElement | null>(null);
  const menuTriggerRef = useRef<HTMLElement | null>(null);
  const pendingCellFocus = useRef(false);
  const focusRef = useRef<HTMLDivElement | null>(null);
  /** When the inline cell editor closes, DOM focus would fall to <body>
   * (the input unmounts) — return it to the focused cell so keyboard flow
   * continues and focus-scoped host chrome (the editor toolbar's
   * formatting suppression) stays armed while the grid owns the
   * selection. */
  const wasEditingRef = useRef(false);
  useEffect(() => {
    if (wasEditingRef.current && !editing) focusRef.current?.focus();
    wasEditingRef.current = editing !== null;
  }, [editing]);
  const cache = useRef<PageCache>({ version: 0, pages: new Map() });
  const inFlight = useRef(new Set<number>());
  const selectionCells = useRef(new Map<number, TableCellValue[]>());
  const viewRef = useRef(view);
  viewRef.current = view;
  const editCallbacksRef = useRef({ formulaSupport, onCellEdited });
  editCallbacksRef.current = { formulaSupport, onCellEdited };
  const restoreRef = useRef<Promise<unknown>>(Promise.resolve());

  const writable = Boolean(journal && provider.applyEdits && !readOnlyReason);
  const editable = writable && !saving;
  const dirtyCount = journal?.dirtyCount ?? 0;

  // ── Schema + view lifecycle ────────────────────────────────────────

  const providerRef = useRef(provider);
  providerRef.current = provider;
  const reportFailure = useCallback(
    (err: unknown) => {
      // A provider that was replaced fails the requests it still had open.
      if (providerRef.current === provider) setProviderError(errorText(err));
    },
    [provider],
  );

  useEffect(() => {
    let cancelled = false;
    const restore = async () => {
      const edits =
        journal
          ?.entries()
          .filter(
            ({ rowId, col }) => !editCallbacksRef.current.formulaSupport?.getFormula(rowId, col),
          )
          .map(({ rowId, col, next }) => ({ rowId, col, value: next })) ?? [];
      if (edits.length && provider.applyEdits) {
        await provider.applyEdits(edits);
        for (const edit of edits) {
          if (cancelled) break;
          const updates = await editCallbacksRef.current.onCellEdited?.(edit);
          if (updates?.length) await provider.applyEdits(updates);
        }
      }
      return provider.describe();
    };
    restoreRef.current = restore();
    restoreRef.current.then(
      (described) => {
        if (!cancelled) setSchema(described as TableSchema);
      },
      (err: unknown) => {
        if (!cancelled) reportFailure(err);
      },
    );
    return () => {
      cancelled = true;
    };
  }, [provider, journal, reportFailure]);

  const applyView = useCallback(
    async (next: TableViewState) => {
      try {
        await restoreRef.current;
        const result = await provider.setView(next);
        cache.current = { version: cache.current.version + 1, pages: new Map() };
        selectionCells.current.clear();
        inFlight.current.clear();
        setViewRowCount(result.viewRowCount);
        setStaleView(false);
        setAnnounce('');
        setProviderError(null);
        setIssueNote(
          result.issues.length > 0 ? result.issues.map((i) => i.message).join('; ') : null,
        );
        setFetchTick((t) => t + 1);
      } catch (err: unknown) {
        reportFailure(err);
      }
    },
    [provider, reportFailure],
  );

  useEffect(() => {
    void applyView(view);
    // Serialized form is the stable identity of a view.
  }, [applyView, JSON.stringify(serializeTableViewState(view))]); // eslint-disable-line react-hooks/exhaustive-deps

  // ── Virtualizer + windowed fetch ───────────────────────────────────

  const virtualizer = useVirtualizer({
    count: viewRowCount,
    getScrollElement: () => bodyRef.current,
    estimateSize: () => rowHeight,
    overscan: OVERSCAN,
    // Correct first paint before the scroll element is measured — and the
    // only measurement available in layout-less environments (jsdom).
    initialRect: { width: 800, height },
  });

  const virtualItems = virtualizer.getVirtualItems();

  useEffect(() => {
    if (viewRowCount === 0) return;
    const version = cache.current.version;
    const first = virtualItems[0]?.index ?? 0;
    const last = virtualItems[virtualItems.length - 1]?.index ?? 0;
    const firstPage = Math.floor(first / PAGE_SIZE);
    const lastPage = Math.floor(last / PAGE_SIZE);
    for (let page = firstPage; page <= lastPage; page++) {
      if (cache.current.pages.has(page) || inFlight.current.has(page)) continue;
      inFlight.current.add(page);
      provider.rows(page * PAGE_SIZE, PAGE_SIZE).then(
        (result) => {
          inFlight.current.delete(page);
          if (cache.current.version !== version) return; // view changed
          cache.current.pages.set(page, {
            rowIds: Array.from(result.rowIds),
            cells: result.cells,
          });
          setProviderError(null);
          setFetchTick((t) => t + 1);
        },
        (err: unknown) => {
          inFlight.current.delete(page);
          if (cache.current.version === version) reportFailure(err);
        },
      );
    }
  }, [provider, virtualItems, viewRowCount, fetchTick, reportFailure]);

  const cellAt = useCallback((row: number): { rowId: number; cells: TableCellValue[] } | null => {
    const page = cache.current.pages.get(Math.floor(row / PAGE_SIZE));
    if (!page) return null;
    const offset = row % PAGE_SIZE;
    const rowId = page.rowIds[offset];
    const cells = page.cells[offset];
    if (rowId === undefined || !cells) return null;
    return { rowId, cells };
  }, []);

  // A message is about the selection it was given for.
  useEffect(() => setAnnounce(''), [selection]);

  // ── Selection prefetch (clipboard) ─────────────────────────────────

  const viewVersion = cache.current.version;
  useEffect(() => {
    const rows = new Map<number, TableCellValue[]>();
    selectionCells.current = rows;
    if (!selection || !schema) return;
    const range = normalizedRange(selection);
    const lastRow = lastCopyRow(range);
    let cancelled = false;
    void (async () => {
      for (let start = range.r0; start <= lastRow; start += PAGE_SIZE) {
        const page = await provider.rows(start, Math.min(PAGE_SIZE, lastRow - start + 1));
        if (cancelled) return;
        // Up to 50,000 rows wait here: keep no column past the selected ones.
        page.cells.forEach((cells, index) =>
          rows.set(page.start + index, cells.slice(0, range.c1 + 1)),
        );
      }
    })().catch(() => {
      // A provider may be disposed while a selection read is in flight; the
      // copy then ends at the last row that arrived.
    });
    return () => {
      cancelled = true;
    };
  }, [provider, schema, selection, viewVersion, dirtyTick]);

  const handleCopy = useCallback(
    (event: React.ClipboardEvent) => {
      if (!selection || !schema || editing) return;
      // Copying text selected INSIDE the filter inputs must stay a normal
      // text copy, not a grid-selection copy.
      const target = event.target as HTMLElement | null;
      if (target instanceof HTMLInputElement || target instanceof HTMLTextAreaElement) return;
      event.preventDefault();
      const range = normalizedRange(selection);
      const { r0, r1, c0, c1 } = range;
      const lastRow = lastCopyRow(range);
      const lines: string[] = [];
      const htmlRows: string[] = [];
      for (let row = r0; row <= lastRow; row++) {
        const cells = cellAt(row)?.cells ?? selectionCells.current.get(row);
        if (!cells) break;
        const values: string[] = [];
        for (let col = c0; col <= c1; col++) values.push(cellDisplay(cells[col] ?? null));
        lines.push(values.join('\t'));
        htmlRows.push(`<tr>${values.map((v) => `<td>${escapeHtml(v)}</td>`).join('')}</tr>`);
      }
      if (lines.length === 0) {
        setAnnounce('Nothing copied: these rows are still loading. Copy again in a moment.');
        return;
      }
      event.clipboardData.setData('text/plain', lines.join('\n'));
      event.clipboardData.setData('text/html', `<table>${htmlRows.join('')}</table>`);
      if (lines.length < lastRow - r0 + 1) {
        setAnnounce(
          `Copied only the first ${lines.length} of ${r1 - r0 + 1} rows; the rest are still loading. Copy again in a moment.`,
        );
      } else if (lastRow < r1) {
        setAnnounce(`Copy truncated to ${lines.length} rows (${COPY_CELL_CAP} cell cap).`);
      } else {
        setAnnounce(`Copied ${lines.length}×${c1 - c0 + 1} cells.`);
      }
    },
    [cellAt, editing, schema, selection],
  );

  // ── Editing ────────────────────────────────────────────────────────

  const beginEdit = useCallback(
    (pos: CellPos, seed?: string) => {
      if (!editable || !schema) return;
      const current = cellAt(pos.row);
      // A row renders (blank) before its page of values arrives. An editor
      // opened there would seed an empty draft, and commitEdit — which needs
      // the row's id — would close it without recording the typed value.
      if (!current) return;
      if (isCellLocked?.(current.rowId, pos.col)) {
        setAnnounce(lockedReason ?? 'This cell is locked');
        return;
      }
      // A formula cell edits as its SOURCE, not its display value.
      const formula = formulaSupport?.getFormula(current.rowId, pos.col);
      setEditing({
        ...pos,
        draft:
          seed ??
          (formula !== undefined ? `=${formula}` : cellDisplay(current.cells[pos.col] ?? null)),
      });
    },
    [cellAt, editable, schema, isCellLocked, lockedReason, formulaSupport],
  );

  /** Patch loaded page caches after a multi-cell (formula recalc) update. */
  const applyCacheUpdates = useCallback((edits: readonly TableCellEdit[]) => {
    if (edits.length === 0) return;
    const byRowId = new Map<number, TableCellEdit[]>();
    for (const edit of edits) {
      const list = byRowId.get(edit.rowId) ?? [];
      list.push(edit);
      byRowId.set(edit.rowId, list);
    }
    for (const page of cache.current.pages.values()) {
      for (let offset = 0; offset < page.rowIds.length; offset++) {
        const rowEdits = byRowId.get(page.rowIds[offset]!);
        if (!rowEdits) continue;
        for (const edit of rowEdits) {
          page.cells[offset]![edit.col] = edit.value;
        }
      }
    }
    setFetchTick((t) => t + 1);
  }, []);

  useEffect(
    () =>
      onOutsideEdits?.((edits, result) => {
        if (result.staleView) setStaleView(true);
        applyCacheUpdates(edits);
        setDirtyTick((t) => t + 1);
      }),
    [applyCacheUpdates, onOutsideEdits],
  );

  const commitEdit = useCallback(async (): Promise<boolean> => {
    if (!editable) return false;
    if (!editing || !schema || !journal || !provider.applyEdits) return true;

    // Formula path: `=…` drafts route through the host's engine, which
    // returns the edited cell plus every recalculated dependent.
    if (formulaSupport && editing.draft.trim().startsWith('=')) {
      const located = cellAt(editing.row);
      const formula = editing.draft.trim().slice(1);
      if (!located || formula === formulaSupport.getFormula(located.rowId, editing.col)) {
        setEditing(null);
        return true;
      }
      const { rowId } = located;
      const { col } = editing;
      const prev = located.cells[col] ?? null;
      const prevFormula = formulaSupport.getFormula(rowId, col);
      const result = await formulaSupport.commitFormula(rowId, col, formula);
      if (!result.ok) {
        setEditing({ ...editing, error: result.error ?? 'formula rejected' });
        return false;
      }
      setEditing(null);
      const own = result.updates?.find((edit) => edit.rowId === rowId && edit.col === col);
      const next = own ? own.value : prev;
      journal.commit([{ rowId, col, prev, next, prevFormula, nextFormula: formula }]);
      if (result.updates && result.updates.length > 0) {
        const applied = await provider.applyEdits(result.updates);
        if (applied.staleView) setStaleView(true);
        applyCacheUpdates(result.updates);
      }
      setDirtyTick((t) => t + 1);
      return true;
    }

    const kind = schema.columns[editing.col]?.kind ?? 'string';
    const coerced = coerceInput(editing.draft, kind);
    if (typeof coerced === 'object' && coerced !== null && 'error' in coerced) {
      setEditing({ ...editing, error: coerced.error });
      return false;
    }
    const located = cellAt(editing.row);
    if (!located) {
      setEditing(null);
      return true;
    }
    const prev = located.cells[editing.col] ?? null;
    const next = coerced as TableCellValue;
    setEditing(null);
    if (prev === next) return true;
    const prevFormula = formulaSupport?.getFormula(located.rowId, editing.col);
    journal.commit([{ rowId: located.rowId, col: editing.col, prev, next, prevFormula }]);
    located.cells[editing.col] = next; // optimistic cache update
    const result = await provider.applyEdits([
      { rowId: located.rowId, col: editing.col, value: next },
    ]);
    if (result.staleView) setStaleView(true);
    // Let the host mirror the edit (e.g. into its calculation engine);
    // returned dependent updates recalc the visible grid live.
    const dependents = await onCellEdited?.({
      rowId: located.rowId,
      col: editing.col,
      value: next,
    });
    if (dependents && dependents.length > 0) {
      const applied = await provider.applyEdits(dependents);
      if (applied.staleView) setStaleView(true);
      applyCacheUpdates(dependents);
    }
    setDirtyTick((t) => t + 1);
    return true;
  }, [
    applyCacheUpdates,
    cellAt,
    editable,
    editing,
    formulaSupport,
    journal,
    onCellEdited,
    provider,
    schema,
  ]);

  /**
   * Paste a rectangular block (Excel/Sheets ship TSV on text/plain) with the
   * selection's top-left as the anchor. One journal batch = one undo step.
   * Cells that don't fit — locked, uncoercible into the column kind, beyond
   * the grid, or not yet fetched — are skipped and counted, never guessed.
   */
  const handlePaste = useCallback(
    (event: React.ClipboardEvent) => {
      if (!editable || !selection || !schema || !journal || !provider.applyEdits || editing) return;
      const target = event.target as HTMLElement | null;
      // Text fields (filter inputs, the cell editor) keep their own paste.
      if (target instanceof HTMLInputElement || target instanceof HTMLTextAreaElement) return;
      const text = event.clipboardData.getData('text/plain');
      if (!text) return;
      event.preventDefault();

      const lines = text.replace(/\r\n?/g, '\n').split('\n');
      if (lines.length > 1 && lines[lines.length - 1] === '') lines.pop();
      const block = lines.map((line) => line.split('\t'));

      const { r0, c0 } = normalizedRange(selection);
      const entries: JournalEntry[] = [];
      let skipped = 0;
      for (let dr = 0; dr < block.length; dr++) {
        const row = r0 + dr;
        if (row >= viewRowCount) {
          skipped += block[dr]!.length;
          continue;
        }
        const located = cellAt(row);
        if (!located) {
          skipped += block[dr]!.length;
          continue;
        }
        for (let dc = 0; dc < block[dr]!.length; dc++) {
          const col = c0 + dc;
          const kind = schema.columns[col]?.kind;
          if (kind === undefined || isCellLocked?.(located.rowId, col)) {
            skipped++;
            continue;
          }
          const coerced = coerceInput(block[dr]![dc]!, kind);
          if (typeof coerced === 'object' && coerced !== null && 'error' in coerced) {
            skipped++;
            continue;
          }
          const prev = located.cells[col] ?? null;
          const next = coerced as TableCellValue;
          if (prev === next) continue;
          const prevFormula = formulaSupport?.getFormula(located.rowId, col);
          entries.push({ rowId: located.rowId, col, prev, next, prevFormula });
          located.cells[col] = next; // optimistic cache update
        }
      }

      if (entries.length === 0) {
        if (skipped > 0) setAnnounce(`Nothing pasted (${skipped} cells skipped).`);
        return;
      }
      journal.commit(entries);
      void (async () => {
        const edits = entries.map(({ rowId, col, next }) => ({ rowId, col, value: next }));
        const result = await provider.applyEdits!(edits);
        if (result.staleView) setStaleView(true);
        // Mirror into the host's engine sequentially, applying any
        // recalculated dependents it reports.
        const dependents: TableCellEdit[] = [];
        for (const edit of edits) {
          const extra = await onCellEdited?.(edit);
          if (extra) dependents.push(...extra);
        }
        if (dependents.length > 0) {
          const applied = await provider.applyEdits!(dependents);
          if (applied.staleView) setStaleView(true);
          applyCacheUpdates(dependents);
        }
        setDirtyTick((t) => t + 1);
        setFetchTick((t) => t + 1);
        setAnnounce(
          `Pasted ${entries.length} cell${entries.length === 1 ? '' : 's'}` +
            (skipped > 0 ? ` (${skipped} skipped)` : '') +
            '.',
        );
      })().catch(reportFailure);
    },
    [
      applyCacheUpdates,
      cellAt,
      editable,
      editing,
      formulaSupport,
      isCellLocked,
      journal,
      onCellEdited,
      provider,
      reportFailure,
      schema,
      selection,
      viewRowCount,
    ],
  );

  const runJournal = useCallback(
    async (direction: 'undo' | 'redo') => {
      if (!editable || !journal || !provider.applyEdits) return;
      const edits = direction === 'undo' ? journal.undo() : journal.redo();
      if (edits.length === 0) return;
      const result = await provider.applyEdits(edits);
      if (result.staleView) setStaleView(true);
      for (const edit of edits) {
        const restored =
          edit.formula === undefined
            ? undefined
            : await formulaSupport?.commitFormula(edit.rowId, edit.col, edit.formula);
        if (restored?.ok === false) {
          setAnnounce(`The formula could not be restored: ${restored.error ?? 'formula rejected'}`);
        }
        const dependents = restored?.ok ? restored.updates : await onCellEdited?.(edit);
        if (dependents?.length) {
          const applied = await provider.applyEdits(dependents);
          if (applied.staleView) setStaleView(true);
        }
      }
      cache.current.pages.clear();
      setDirtyTick((t) => t + 1);
      setFetchTick((t) => t + 1);
    },
    [editable, formulaSupport, journal, provider, onCellEdited],
  );

  // ── Sort/filter interactions ───────────────────────────────────────

  const cycleSort = useCallback(
    (columnName: string, additive: boolean) => {
      const current = viewRef.current;
      const existing = current.sort.find((term) => term.column === columnName);
      let nextTerms = additive ? [...current.sort] : [];
      if (!existing) {
        nextTerms = additive
          ? [...nextTerms, { column: columnName, dir: 'asc' as const }]
          : [{ column: columnName, dir: 'asc' as const }];
      } else if (existing.dir === 'asc') {
        nextTerms = (additive ? current.sort : [existing]).map((term) =>
          term.column === columnName ? { ...term, dir: 'desc' as const } : term,
        );
      } else {
        nextTerms = (additive ? current.sort : []).filter((term) => term.column !== columnName);
      }
      onViewChange?.({ ...current, sort: nextTerms });
    },
    [onViewChange],
  );

  /** The header filter row owns ONE clause per column, whatever its op. A
   * unary (Is empty / Is not empty) clause is active with an EMPTY value —
   * the one case an empty text does not mean "no filter". */
  const setColumnFilter = useCallback(
    (columnName: string, text: string, op: FilterOp, caseSensitive: boolean, unary = false) => {
      const current = viewRef.current;
      const others = current.filter.filter((clause) => clause.column !== columnName);
      onViewChange?.({
        ...current,
        filter: unary
          ? [...others, { column: columnName, op, value: '' }]
          : text.trim() === ''
            ? others
            : [
                ...others,
                {
                  column: columnName,
                  op,
                  value: text,
                  ...(caseSensitive && CASE_CAPABLE_OPS.includes(op)
                    ? { caseSensitive: true }
                    : {}),
                },
              ],
      });
    },
    [onViewChange],
  );

  /** Resolve a column's operator state: local choice ▸ view clause ▸ kind
   * default. A clause with an empty value can only be a unary one (empty
   * text otherwise removes the clause), which is how a controlled view
   * carrying `Notes=""` reads back as "Is empty". */
  const opStateFor = useCallback(
    (col: number, columnName: string): FilterOpState => {
      const local = filterOps[col];
      if (local) return local;
      const clause = viewRef.current.filter.find((entry) => entry.column === columnName);
      if (clause) {
        return {
          op: clause.op,
          caseSensitive: clause.caseSensitive === true,
          ...(clause.value === '' && (clause.op === '=' || clause.op === '!=')
            ? { unary: true }
            : {}),
        };
      }
      return { op: defaultOpFor(schema?.columns[col]?.kind ?? 'string'), caseSensitive: false };
    },
    [filterOps, schema],
  );

  const chooseFilterOp = useCallback(
    (col: number, columnName: string, next: FilterOpState) => {
      setFilterOps((prev) => ({ ...prev, [col]: next }));
      setOpMenuCol(null);
      menuTriggerRef.current?.focus();
      const clause = viewRef.current.filter.find((entry) => entry.column === columnName);
      if (next.unary) {
        // Value-less: activates immediately and clears any typed text.
        setColumnFilter(columnName, '', next.op, false, true);
      } else if (clause && clause.value.trim() !== '') {
        setColumnFilter(columnName, clause.value, next.op, next.caseSensitive);
      } else if (clause) {
        // Leaving a unary op with nothing typed: the empty-value clause
        // must not linger as a blankness filter under the new op.
        setColumnFilter(columnName, '', next.op, next.caseSensitive);
      }
    },
    [setColumnFilter],
  );

  /** The "(Clear filter)" menu action: drop the clause, keep the menu's
   * operator for the next filter (a unary op reverts to the kind default —
   * it would otherwise re-activate on the first keystroke). */
  const clearColumnFilter = useCallback(
    (col: number, columnName: string) => {
      const prior = opStateFor(col, columnName);
      setFilterOps((prev) => ({
        ...prev,
        [col]: prior.unary
          ? { op: defaultOpFor(schema?.columns[col]?.kind ?? 'string'), caseSensitive: false }
          : { op: prior.op, caseSensitive: prior.caseSensitive },
      }));
      setOpMenuCol(null);
      setColumnFilter(columnName, '', prior.op, prior.caseSensitive);
      menuTriggerRef.current?.focus();
    },
    [opStateFor, schema, setColumnFilter],
  );

  /** Anchor position (grid-root coordinates) under `anchor`'s bottom edge. */
  const menuAnchorPos = useCallback((anchor: HTMLElement): { left: number; top: number } => {
    const rootRect = rootRef.current?.getBoundingClientRect();
    const rect = anchor.getBoundingClientRect();
    if (!rootRect) return { left: 0, top: 0 };
    return { left: rect.left - rootRect.left, top: rect.bottom - rootRect.top + 2 };
  }, []);

  const toggleOpMenu = useCallback(
    (col: number, anchor: HTMLElement) => {
      menuTriggerRef.current = anchor;
      setValueMenuCol(null);
      setOpMenuPos(menuAnchorPos(anchor));
      setOpMenuCol((open) => (open === col ? null : col));
    },
    [menuAnchorPos],
  );

  /** Toggle the distinct-values picker; values load async on open. */
  const openValueMenu = useCallback(
    (col: number, anchor: HTMLElement) => {
      menuTriggerRef.current = anchor;
      setOpMenuCol(null);
      if (valueMenuCol === col) {
        setValueMenuCol(null);
        return;
      }
      setValueMenuPos(menuAnchorPos(anchor));
      setValueMenuCol(col);
      const request = ++valueRequest.current;
      provider.distinct?.(col, VALUE_MENU_LIMIT).then(
        (result) => {
          if (valueRequest.current === request) setValueMenuData({ col, result });
        },
        (err: unknown) => {
          if (valueRequest.current === request) setValueMenuData({ col, error: errorText(err) });
        },
      );
    },
    [menuAnchorPos, provider, valueMenuCol],
  );

  // Clamp an open menu inside the grid box once its rendered size is known.
  useLayoutEffect(() => {
    const root = rootRef.current;
    if (!root) return;
    for (const menu of [opMenuRef.current, valueMenuRef.current]) {
      if (!menu) continue;
      const maxLeft = root.clientWidth - menu.offsetWidth - 4;
      const maxTop = root.clientHeight - menu.offsetHeight - 4;
      menu.style.left = `${Math.max(4, Math.min(parseFloat(menu.style.left) || 0, maxLeft))}px`;
      menu.style.top = `${Math.max(4, Math.min(parseFloat(menu.style.top) || 0, maxTop))}px`;
    }
  }, [opMenuCol, valueMenuCol, valueMenuData]);

  useLayoutEffect(() => {
    const menu = opMenuRef.current ?? valueMenuRef.current;
    if (!menu || menu.contains(document.activeElement)) return;
    (
      menu.querySelector<HTMLButtonElement>('[aria-checked="true"]') ??
      menu.querySelector<HTMLButtonElement>('[role^="menuitem"]')
    )?.focus();
  }, [opMenuCol, valueMenuCol, valueMenuData]);

  const handleMenuKeyDown = (event: KeyboardEvent<HTMLDivElement>): void => {
    if (event.key === 'Tab') {
      setOpMenuCol(null);
      setValueMenuCol(null);
      menuTriggerRef.current?.focus();
      return;
    }
    if (!['ArrowDown', 'ArrowUp', 'Home', 'End'].includes(event.key)) return;
    event.preventDefault();
    const items = [...event.currentTarget.querySelectorAll<HTMLElement>('[role^="menuitem"]')];
    const current = items.indexOf(document.activeElement as HTMLElement);
    const next =
      event.key === 'Home'
        ? 0
        : event.key === 'End'
          ? items.length - 1
          : event.key === 'ArrowUp'
            ? (current - 1 + items.length) % items.length
            : (current + 1) % items.length;
    items[next]?.focus();
  };

  const chooseFilterValue = useCallback(
    (col: number, columnName: string, value: string) => {
      setFilterOps((prev) => ({ ...prev, [col]: { op: '=', caseSensitive: false } }));
      setValueMenuCol(null);
      setColumnFilter(columnName, value, '=', false);
      menuTriggerRef.current?.focus();
    },
    [setColumnFilter],
  );

  // ── Keyboard ───────────────────────────────────────────────────────

  const moveFocus = useCallback(
    (rowDelta: number, colDelta: number, extend: boolean, absolute?: Partial<CellPos>) => {
      if (!schema || viewRowCount === 0 || schema.columns.length === 0) return;
      pendingCellFocus.current = true;
      setSelection((prev) => {
        const from = prev?.focus ?? { row: 0, col: 0 };
        const next: CellPos = {
          row: Math.max(0, Math.min(viewRowCount - 1, absolute?.row ?? from.row + rowDelta)),
          col: Math.max(
            0,
            Math.min(schema.columns.length - 1, absolute?.col ?? from.col + colDelta),
          ),
        };
        virtualizer.scrollToIndex(next.row);
        return extend && prev
          ? { anchor: prev.anchor, focus: next }
          : { anchor: next, focus: next };
      });
    },
    [schema, viewRowCount, virtualizer],
  );

  useLayoutEffect(() => {
    if (!pendingCellFocus.current || editing || !focusRef.current) return;
    focusRef.current.focus();
    pendingCellFocus.current = false;
  });

  const handleKeyDown = useCallback(
    (event: KeyboardEvent) => {
      if (!schema || event.defaultPrevented) return;
      // Keys typed into a text-entry element inside the grid (the header
      // FILTER inputs) belong to that element — without this guard they
      // bubble here and the "typing opens the cell editor" branch starts
      // editing the focused cell with the filter's keystrokes. The cell
      // editor itself is exempt: its keys are governed by `editing` below.
      const target = event.target as HTMLElement | null;
      // Headers, filter menus and footer buttons own their native keys.
      // Enter on one of these must never open the selected cell's editor.
      if (!target?.closest('[role="gridcell"]')) return;
      const inTextEntry =
        target instanceof HTMLInputElement ||
        target instanceof HTMLTextAreaElement ||
        (target !== null && target.isContentEditable);
      if (inTextEntry && !editing) return;
      const meta = event.metaKey || event.ctrlKey;
      if (editing) {
        if (event.key === 'Escape') {
          setEditing(null);
          event.preventDefault();
        } else if (event.key === 'Enter') {
          void commitEdit().then((ok) => ok && moveFocus(1, 0, false), reportFailure);
          event.preventDefault();
        } else if (event.key === 'Tab') {
          const step = event.shiftKey ? -1 : 1;
          void commitEdit().then((ok) => ok && moveFocus(0, step, false), reportFailure);
          event.preventDefault();
        }
        return;
      }

      const pageRows = Math.max(1, Math.floor(height / rowHeight) - 1);
      switch (event.key) {
        case 'ArrowDown':
          moveFocus(1, 0, event.shiftKey, meta ? { row: viewRowCount - 1 } : undefined);
          break;
        case 'ArrowUp':
          moveFocus(-1, 0, event.shiftKey, meta ? { row: 0 } : undefined);
          break;
        case 'ArrowRight':
          moveFocus(0, 1, event.shiftKey, meta ? { col: schema.columns.length - 1 } : undefined);
          break;
        case 'ArrowLeft':
          moveFocus(0, -1, event.shiftKey, meta ? { col: 0 } : undefined);
          break;
        case 'PageDown':
          moveFocus(pageRows, 0, event.shiftKey);
          break;
        case 'PageUp':
          moveFocus(-pageRows, 0, event.shiftKey);
          break;
        case 'Home':
          moveFocus(0, 0, event.shiftKey, meta ? { row: 0, col: 0 } : { col: 0 });
          break;
        case 'End':
          moveFocus(
            0,
            0,
            event.shiftKey,
            meta
              ? { row: viewRowCount - 1, col: schema.columns.length - 1 }
              : { col: schema.columns.length - 1 },
          );
          break;
        case 'Enter':
        case 'F2':
          if (selection) beginEdit(selection.focus);
          break;
        default:
          if (meta && event.key.toLowerCase() === 'a') {
            setSelection({
              anchor: { row: 0, col: 0 },
              focus: { row: viewRowCount - 1, col: schema.columns.length - 1 },
            });
          } else if (meta && event.key.toLowerCase() === 'z') {
            runJournal(event.shiftKey ? 'redo' : 'undo').catch(reportFailure);
          } else if (selection && event.key.length === 1 && !meta && !event.altKey) {
            beginEdit(selection.focus, event.key);
          } else return;
      }
      event.preventDefault();
    },
    [
      beginEdit,
      commitEdit,
      editing,
      height,
      rowHeight,
      moveFocus,
      reportFailure,
      runJournal,
      schema,
      selection,
      viewRowCount,
    ],
  );

  // ── Column resize ──────────────────────────────────────────────────

  const startResize = useCallback((col: number, startX: number, startWidth: number) => {
    const onMove = (event: PointerEvent): void => {
      setColWidths((widths) => ({
        ...widths,
        [col]: Math.max(60, startWidth + (event.clientX - startX)),
      }));
    };
    const onEnd = (): void => {
      window.removeEventListener('pointermove', onMove);
      window.removeEventListener('pointerup', onEnd);
      window.removeEventListener('pointercancel', onEnd);
    };
    window.addEventListener('pointermove', onMove);
    window.addEventListener('pointerup', onEnd);
    window.addEventListener('pointercancel', onEnd);
  }, []);

  // ── Render ─────────────────────────────────────────────────────────

  const gridTemplate = useMemo(() => {
    const count = schema?.columns.length ?? 0;
    return Array.from(
      { length: count },
      (_, col) => `${colWidths[col] ?? defaultColumnWidths?.[col] ?? DEFAULT_COL_WIDTH}px`,
    ).join(' ');
  }, [colWidths, defaultColumnWidths, schema]);

  const range = selection ? normalizedRange(selection) : null;
  const focusRowRendered =
    selection && virtualItems.some((item) => item.index === selection.focus.row);
  const filterValueFor = (name: string): string =>
    view.filter.find((clause) => clause.column === name)?.value ?? '';

  return (
    <div
      ref={rootRef}
      className={`squisq-grid${className ? ` ${className}` : ''}`}
      onKeyDown={handleKeyDown}
      onCopy={handleCopy}
      onPaste={handlePaste}
      onMouseDownCapture={(event) => {
        // Any press outside a header menu/its button closes it (the widget's
        // event containment means a document-level listener can't be trusted).
        const target = event.target as HTMLElement | null;
        if (opMenuCol !== null && !target?.closest('.squisq-grid-opmenu, .squisq-grid-opbutton')) {
          setOpMenuCol(null);
        }
        if (
          valueMenuCol !== null &&
          !target?.closest('.squisq-grid-valuemenu, .squisq-grid-valuebutton')
        ) {
          setValueMenuCol(null);
        }
      }}
      onKeyDownCapture={(event) => {
        if (event.key !== 'Escape' || (opMenuCol === null && valueMenuCol === null)) return;
        event.preventDefault();
        event.stopPropagation();
        if (opMenuCol !== null) setOpMenuCol(null);
        if (valueMenuCol !== null) setValueMenuCol(null);
        menuTriggerRef.current?.focus();
      }}
    >
      <div
        className="squisq-grid-scroller"
        role="grid"
        aria-rowcount={viewRowCount + 1}
        aria-colcount={schema?.columns.length ?? 0}
        aria-multiselectable="true"
        ref={bodyRef}
        style={{ height }}
        onScroll={() => {
          // The menus are anchored to where their button WAS; scrolling the
          // sticky header horizontally moves the buttons, so just close.
          if (opMenuCol !== null) setOpMenuCol(null);
          if (valueMenuCol !== null) setValueMenuCol(null);
        }}
      >
        <div
          className="squisq-grid-header"
          role="row"
          style={{ gridTemplateColumns: gridTemplate }}
        >
          {schema?.columns.map((column, col) => {
            const term = view.sort.find((entry) => entry.column === column.name);
            const ariaSort = term ? (term.dir === 'asc' ? 'ascending' : 'descending') : 'none';
            return (
              <div
                key={col}
                role="columnheader"
                aria-sort={ariaSort}
                className="squisq-grid-headercell"
              >
                <button
                  type="button"
                  className="squisq-grid-sortbutton"
                  onClick={(event) => cycleSort(column.name, event.shiftKey)}
                  title={`Sort by ${column.name}`}
                >
                  <span className="squisq-grid-colname">{column.name}</span>
                  {term && (
                    <span className="squisq-grid-sortmark" aria-hidden="true">
                      {term.dir === 'asc' ? '▲' : '▼'}
                    </span>
                  )}
                </button>
                {showFilters && (
                  <div className="squisq-grid-filterrow">
                    {(() => {
                      const opState = opStateFor(col, column.name);
                      return (
                        <>
                          <button
                            type="button"
                            className={`squisq-grid-opbutton${
                              opState.caseSensitive ? ' squisq-grid-opbutton--cs' : ''
                            }`}
                            aria-label={`Filter operator for ${column.name}`}
                            aria-expanded={opMenuCol === col}
                            aria-haspopup="menu"
                            title={`${
                              opChoicesFor(column.kind).find((c) => choiceMatches(c, opState))
                                ?.label ?? opState.op
                            }${opState.caseSensitive ? ' (case-sensitive)' : ''}`}
                            onClick={(event) => toggleOpMenu(col, event.currentTarget)}
                          >
                            <span className="squisq-grid-opglyph">
                              {glyphFor(column.kind, opState)}
                            </span>
                            <span className="squisq-grid-opcaret" aria-hidden="true">
                              ▾
                            </span>
                          </button>
                          <input
                            className="squisq-grid-filterinput"
                            aria-label={`Filter ${column.name}`}
                            placeholder={
                              opState.unary
                                ? opState.op === '='
                                  ? '(empty)'
                                  : '(not empty)'
                                : 'filter'
                            }
                            disabled={opState.unary === true}
                            value={filterValueFor(column.name)}
                            onChange={(event) =>
                              setColumnFilter(
                                column.name,
                                event.target.value,
                                opState.op,
                                opState.caseSensitive,
                              )
                            }
                          />
                          {provider.distinct && (
                            <button
                              type="button"
                              className="squisq-grid-valuebutton"
                              aria-label={`Filter ${column.name} by value`}
                              aria-expanded={valueMenuCol === col}
                              aria-haspopup="menu"
                              title="Filter by value"
                              onClick={(event) => openValueMenu(col, event.currentTarget)}
                            >
                              ▾
                            </button>
                          )}
                        </>
                      );
                    })()}
                  </div>
                )}
                <div
                  className="squisq-grid-resizer"
                  onPointerDown={(event) => {
                    event.preventDefault();
                    startResize(
                      col,
                      event.clientX,
                      colWidths[col] ?? defaultColumnWidths?.[col] ?? DEFAULT_COL_WIDTH,
                    );
                  }}
                />
              </div>
            );
          })}
        </div>

        <div className="squisq-grid-body" style={{ height: virtualizer.getTotalSize() }}>
          {virtualItems.map((item) => {
            const located = cellAt(item.index);
            return (
              <div
                key={item.key}
                role="row"
                aria-rowindex={item.index + 2}
                className="squisq-grid-row"
                style={{
                  transform: `translateY(${item.start}px)`,
                  gridTemplateColumns: gridTemplate,
                  height: rowHeight,
                }}
              >
                {schema?.columns.map((column, col) => {
                  const inRange =
                    range &&
                    item.index >= range.r0 &&
                    item.index <= range.r1 &&
                    col >= range.c0 &&
                    col <= range.c1;
                  const isFocus =
                    selection && selection.focus.row === item.index && selection.focus.col === col;
                  const isEditing = editing && editing.row === item.index && editing.col === col;
                  const dirty = located && journal ? journal.isDirty(located.rowId, col) : false;
                  const locked =
                    editable && located ? (isCellLocked?.(located.rowId, col) ?? false) : false;
                  const formula =
                    located && formulaSupport
                      ? formulaSupport.getFormula(located.rowId, col)
                      : undefined;
                  const classes = [
                    'squisq-grid-cell',
                    column.kind === 'number' ? 'squisq-grid-cell--num' : '',
                    inRange ? 'squisq-grid-cell--selected' : '',
                    isFocus ? 'squisq-grid-cell--focus' : '',
                    dirty ? 'squisq-grid-cell--dirty' : '',
                    locked ? 'squisq-grid-cell--locked' : '',
                    formula !== undefined ? 'squisq-grid-cell--formula' : '',
                  ]
                    .filter(Boolean)
                    .join(' ');
                  return (
                    <div
                      key={col}
                      role="gridcell"
                      aria-colindex={col + 1}
                      aria-selected={inRange ? 'true' : undefined}
                      {...(dirty ? { 'aria-description': 'edited, unsaved' } : {})}
                      {...(locked && lockedReason
                        ? { title: lockedReason }
                        : formula !== undefined
                          ? { title: `=${formula}` }
                          : {})}
                      {...(locked ? { 'aria-readonly': 'true' } : {})}
                      className={classes}
                      tabIndex={
                        isFocus ||
                        (!focusRowRendered && item.index === virtualItems[0]?.index && col === 0)
                          ? 0
                          : -1
                      }
                      ref={isFocus ? focusRef : undefined}
                      onFocus={() => {
                        const pos = { row: item.index, col };
                        setSelection((prev) =>
                          prev?.focus.row === pos.row && prev.focus.col === pos.col
                            ? prev
                            : { anchor: pos, focus: pos },
                        );
                      }}
                      onMouseDown={(event) => {
                        const pos = { row: item.index, col };
                        setSelection((prev) =>
                          event.shiftKey && prev
                            ? { anchor: prev.anchor, focus: pos }
                            : { anchor: pos, focus: pos },
                        );
                      }}
                      onDoubleClick={() => beginEdit({ row: item.index, col })}
                    >
                      {isEditing ? (
                        <input
                          className={`squisq-grid-editor${editing.error ? ' squisq-grid-editor--error' : ''}`}
                          autoFocus
                          aria-label={`Edit ${column.name}, row ${item.index + 1}`}
                          aria-invalid={editing.error ? true : undefined}
                          value={editing.draft}
                          title={editing.error}
                          onChange={(event) =>
                            setEditing({ ...editing, draft: event.target.value, error: undefined })
                          }
                          onBlur={() => void commitEdit().catch(reportFailure)}
                        />
                      ) : (
                        cellDisplay(located?.cells[col] ?? null)
                      )}
                    </div>
                  );
                })}
              </div>
            );
          })}
        </div>
      </div>

      {opMenuCol !== null &&
        schema?.columns[opMenuCol] &&
        (() => {
          const col = opMenuCol;
          const column = schema.columns[col]!;
          const opState = opStateFor(col, column.name);
          const caseCapable = column.kind !== 'number' && column.kind !== 'boolean';
          const filterActive = view.filter.some((clause) => clause.column === column.name);
          return (
            <div
              ref={opMenuRef}
              className="squisq-grid-opmenu"
              role="menu"
              aria-label={`Filter operator for ${column.name}`}
              onKeyDown={handleMenuKeyDown}
              style={{ left: opMenuPos.left, top: opMenuPos.top }}
            >
              {filterActive && (
                <button
                  type="button"
                  role="menuitem"
                  className="squisq-grid-opoption squisq-grid-opclear"
                  onClick={() => clearColumnFilter(col, column.name)}
                >
                  (Clear filter)
                </button>
              )}
              {opChoicesFor(column.kind).map((choice) => (
                <button
                  key={`${choice.op}${choice.unary ? '0' : ''}`}
                  type="button"
                  role="menuitemradio"
                  aria-checked={choiceMatches(choice, opState)}
                  className={`squisq-grid-opoption${
                    choiceMatches(choice, opState) ? ' squisq-grid-opoption--active' : ''
                  }`}
                  onClick={() =>
                    chooseFilterOp(col, column.name, {
                      op: choice.op,
                      caseSensitive: opState.caseSensitive,
                      ...(choice.unary ? { unary: true } : {}),
                    })
                  }
                >
                  <span className="squisq-grid-opglyph">{choice.glyph}</span>
                  {choice.label}
                </button>
              ))}
              {caseCapable && (
                <button
                  type="button"
                  role="menuitemcheckbox"
                  aria-checked={opState.caseSensitive}
                  className="squisq-grid-opoption squisq-grid-opcase"
                  onClick={() =>
                    chooseFilterOp(col, column.name, {
                      op: opState.op,
                      caseSensitive: !opState.caseSensitive,
                      ...(opState.unary ? { unary: true } : {}),
                    })
                  }
                >
                  <span aria-hidden="true">{opState.caseSensitive ? '✓' : '□'}</span>
                  Case sensitive
                </button>
              )}
            </div>
          );
        })()}

      {valueMenuCol !== null &&
        schema?.columns[valueMenuCol] &&
        (() => {
          const col = valueMenuCol;
          const column = schema.columns[col]!;
          const opState = opStateFor(col, column.name);
          const filterActive = view.filter.some((clause) => clause.column === column.name);
          return (
            <div
              ref={valueMenuRef}
              className="squisq-grid-valuemenu"
              role="menu"
              aria-label={`Filter ${column.name} by value`}
              onKeyDown={handleMenuKeyDown}
              style={{ left: valueMenuPos.left, top: valueMenuPos.top }}
            >
              {valueMenuData?.col !== col ? (
                <div className="squisq-grid-valuemenu-note">loading…</div>
              ) : 'error' in valueMenuData ? (
                <div className="squisq-grid-valuemenu-note">
                  The values could not be read: {valueMenuData.error}
                </div>
              ) : (
                <>
                  {filterActive && (
                    <button
                      type="button"
                      role="menuitem"
                      className="squisq-grid-opoption squisq-grid-opclear"
                      onClick={() => {
                        setValueMenuCol(null);
                        clearColumnFilter(col, column.name);
                      }}
                    >
                      (All)
                    </button>
                  )}
                  {valueMenuData.result.hasBlank && (
                    <button
                      type="button"
                      role="menuitemradio"
                      aria-checked={filterActive && opState.unary === true}
                      className={`squisq-grid-opoption${
                        filterActive && opState.unary === true
                          ? ' squisq-grid-opoption--active'
                          : ''
                      }`}
                      onClick={() => {
                        setValueMenuCol(null);
                        chooseFilterOp(col, column.name, {
                          op: '=',
                          caseSensitive: false,
                          unary: true,
                        });
                      }}
                    >
                      (Blanks)
                    </button>
                  )}
                  {valueMenuData.result.values.map((value) => {
                    const active =
                      filterActive &&
                      !opState.unary &&
                      opState.op === '=' &&
                      filterValueFor(column.name) === value;
                    return (
                      <button
                        key={value}
                        type="button"
                        role="menuitemradio"
                        aria-checked={active}
                        className={`squisq-grid-opoption squisq-grid-valueoption${
                          active ? ' squisq-grid-opoption--active' : ''
                        }`}
                        title={value}
                        onClick={() => chooseFilterValue(col, column.name, value)}
                      >
                        {value}
                      </button>
                    );
                  })}
                  {valueMenuData.result.totalDistinct > valueMenuData.result.values.length && (
                    <div className="squisq-grid-valuemenu-note">
                      showing {valueMenuData.result.values.length} of{' '}
                      {valueMenuData.result.totalDistinct.toLocaleString()} values
                    </div>
                  )}
                </>
              )}
            </div>
          );
        })()}

      <div className="squisq-grid-footer">
        <span className="squisq-grid-status" aria-live="polite">
          {(providerError !== null && `The table engine failed: ${providerError}`) ||
            announce ||
            `${viewRowCount.toLocaleString()} row${viewRowCount === 1 ? '' : 's'}${
              schema && viewRowCount !== schema.rowCount
                ? ` (of ${schema.rowCount.toLocaleString()})`
                : ''
            }${
              schema
                ? `, ${schema.columns.length} column${schema.columns.length === 1 ? '' : 's'}`
                : ''
            }`}
          {issueNote ? ` · ${issueNote}` : ''}
          {!viewPersisted && (view.sort.length > 0 || view.filter.length > 0)
            ? ' · view not saved to document'
            : ''}
        </span>
        {staleView && (
          <button
            type="button"
            className="squisq-grid-refresh"
            onClick={() => void applyView(viewRef.current)}
          >
            order may be outdated — refresh
          </button>
        )}
        {readOnlyReason && <span className="squisq-grid-readonly">{readOnlyReason}</span>}
        {writable && dirtyCount + extraDirtyCount > 0 && (
          <span className="squisq-grid-dirtybar">
            {(dirtyCount + extraDirtyCount).toLocaleString()} unsaved edit
            {dirtyCount + extraDirtyCount === 1 ? '' : 's'}
            <button
              type="button"
              className="squisq-grid-save"
              disabled={saving}
              onClick={() => void onSave?.()}
            >
              {saving ? 'Saving…' : 'Save'}
            </button>
            <button
              type="button"
              className="squisq-grid-discard"
              disabled={saving}
              onClick={() => {
                void (async () => {
                  while (journal?.canUndo) await runJournal('undo');
                  if (onDiscardExtra) {
                    await onDiscardExtra();
                    cache.current.pages.clear();
                    setFetchTick((t) => t + 1);
                    setDirtyTick((t) => t + 1);
                  }
                })().catch(reportFailure);
              }}
            >
              Discard
            </button>
          </span>
        )}
      </div>
    </div>
  );
}

function errorText(err: unknown): string {
  return err instanceof Error ? err.message : String(err);
}

function escapeHtml(text: string): string {
  return text.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;');
}
