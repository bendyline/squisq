/**
 * Which toolbar items move into the ··· menu when the row runs out of room.
 *
 * The toolbar used to collapse positionally: everything right of the first
 * button that didn't fit went into the menu. Insert is the last button in
 * the row, so it was always the FIRST thing to disappear, followed by the
 * lists and headings, while Superscript, Subscript, Inline code and the
 * host's document chrome all stayed put. That is backwards for most writers:
 * Insert is the only way to reach tables, images and links, and it has no
 * keyboard shortcut.
 *
 * Items now collapse by priority instead, in TOOLBAR_COLLAPSE_ORDER, while
 * the visible ones keep their usual left-to-right order — which now opens
 * with Insert, ahead of Bold and Italic.
 *
 * The document actions (Document settings, Custom layouts, Version history
 * and the host's own — AI, read aloud, export…) take part as ONE item. They
 * do not move into ···: the whole group folds in place into a single
 * "Document actions" menu trigger (toolbar/DocumentActions.tsx), so folding
 * it hands back its width less the trigger's.
 */

/** The toolbar item id of the document-actions group, which folds in place. */
export const DOCUMENT_ACTIONS_ITEM = 'documentActions';

/**
 * Collapse order, first to go → last to go. Ids are toolbar BUTTONS ids, the
 * synthetic `insert` dropdown, the Attachments toggle (`files`), the
 * document-actions group, and `contextual:<data-contextual>` for the
 * template / transition / table / list groups. An id missing from this list
 * collapses before every listed one.
 *
 * The template, transition and list groups only borrow whatever width is
 * left over. The table controls outrank the rarely used formatting: they are
 * the only way to change a table besides its right-click menu, and they are
 * shown only while the caret is in one, so the formatting gives way to them
 * there and comes back when the caret leaves.
 *
 * The document actions fold after the rarely used formatting but before the
 * headings, lists, Bold and Italic: on a phone, one menu for settings, AI,
 * read aloud and export buys back room for the everyday formatting.
 */
export const TOOLBAR_COLLAPSE_ORDER: readonly string[] = [
  'contextual:transition',
  'contextual:template',
  'contextual:list',
  'subscript',
  'superscript',
  'h6',
  'h5',
  'h4',
  'code',
  'hr',
  'files',
  'strikethrough',
  'quote',
  'contextual:table',
  DOCUMENT_ACTIONS_ITEM,
  'h3',
  'ol',
  'h2',
  'h1',
  'ul',
  'italic',
  'bold',
  'insert',
];

const COLLAPSE_RANK = new Map(TOOLBAR_COLLAPSE_ORDER.map((id, rank) => [id, rank]));

function collapseRank(id: string): number {
  return COLLAPSE_RANK.get(id) ?? -1;
}

/** Sub-pixel layout rounding must not push an item that fits into the menu. */
const FIT_TOLERANCE = 0.5;

export interface CollapseGroup {
  /** Item ids in layout order. */
  readonly items: readonly string[];
  /**
   * Whether the group opens with a separator when an earlier group is
   * visible. Contextual groups carry their own, already in their width.
   */
  readonly separated: boolean;
}

export interface CollapseLayout {
  /** Groups of the actions lane, in layout order. */
  readonly groups: readonly CollapseGroup[];
  /** Collapsible host chrome on the same toolbar row, outside the lane. */
  readonly chrome: readonly string[];
  readonly widthOf: (id: string) => number;
  /** A separator's width including its margins. */
  readonly separatorWidth: number;
  /** Gap between the children of a group. */
  readonly groupGap: number;
  /** Gap between the groups of the lane. */
  readonly laneGap: number;
  /** Gap between toolbar-row items: chrome buttons and the ··· trigger. */
  readonly rowGap: number;
  readonly triggerWidth: number;
  /**
   * The width a chrome item keeps once collapsed, for chrome that folds in
   * place into a menu trigger of its own (the document-actions group) rather
   * than moving into ···. `undefined` — the default — for chrome that moves
   * into ···, which keeps no width and needs the ··· trigger.
   */
  readonly foldedWidthOf?: (id: string) => number | undefined;
  /**
   * Width the lane, the collapsible chrome and the ··· trigger share: the
   * lane's own width plus whatever the displayed chrome and trigger occupy.
   * Collapsing a chrome button hands its width to the lane, so this total
   * does not change with the outcome.
   */
  readonly budget: number;
}

/** The row width the visible items need when `collapsed` are in the menu. */
export function requiredRowWidth(layout: CollapseLayout, collapsed: ReadonlySet<string>): number {
  let width = 0;
  let shownGroups = 0;
  for (const group of layout.groups) {
    const shown = group.items.filter((id) => !collapsed.has(id));
    if (shown.length === 0) continue;
    if (group.separated && shownGroups > 0) width += layout.separatorWidth + layout.groupGap;
    for (const id of shown) width += layout.widthOf(id);
    width += (shown.length - 1) * layout.groupGap;
    shownGroups++;
  }
  width += Math.max(0, shownGroups - 1) * layout.laneGap;
  for (const id of layout.chrome) {
    if (!collapsed.has(id)) {
      width += layout.widthOf(id) + layout.rowGap;
      continue;
    }
    const folded = layout.foldedWidthOf?.(id);
    if (folded !== undefined) width += folded + layout.rowGap;
  }
  if ([...collapsed].some((id) => layout.foldedWidthOf?.(id) === undefined)) {
    width += layout.triggerWidth + layout.rowGap;
  }
  return width;
}

/**
 * Collapse items in TOOLBAR_COLLAPSE_ORDER until the rest fit. The result is
 * a prefix of that order (restricted to the items present), so a narrower
 * row collapses a superset of what a wider one does — with two exceptions.
 *
 * A contextual group (the table controls) that has to go even after the
 * items ranked below it went leaves the row as it is without the group: it
 * goes first instead, and only what then still does not fit follows it. The
 * formatting that made way for it comes back, as it was outside the table.
 *
 * Folding the document actions frees several buttons' width in one step,
 * which can leave a wide empty stretch in the row. When the fold is what
 * made the row fit, buttons that collapsed before it come back into that
 * room, the most important first, for as long as they fit.
 */
export function chooseCollapsedItems(layout: CollapseLayout): Set<string> {
  const present = [...layout.groups.flatMap((group) => group.items), ...layout.chrome];
  // Array.prototype.sort is stable, so unlisted ids keep their layout order.
  let order = [...present].sort((a, b) => collapseRank(a) - collapseRank(b));
  const fits = (collapsed: ReadonlySet<string>) =>
    requiredRowWidth(layout, collapsed) <= layout.budget + FIT_TOLERANCE;
  const foldsInPlace = (id: string) => layout.foldedWidthOf?.(id) !== undefined;

  const collapseInOrder = () => {
    const collapsed = new Set<string>();
    let last = -1;
    for (const [index, id] of order.entries()) {
      if (fits(collapsed)) break;
      collapsed.add(id);
      last = index;
    }
    return { collapsed, last };
  };

  let { collapsed, last } = collapseInOrder();
  const group = last >= 0 ? order[last]! : '';
  if (group.startsWith('contextual:')) {
    order = [group, ...order.filter((id) => id !== group)];
    ({ collapsed, last } = collapseInOrder());
  }

  // Only when the fold was the last step: anything collapsed after it outranks
  // the buttons before it, and must come back first.
  if (last >= 0 && foldsInPlace(order[last]!)) {
    for (let index = last - 1; index >= 0; index--) {
      const id = order[index]!;
      if (foldsInPlace(id)) continue;
      collapsed.delete(id);
      if (!fits(collapsed)) collapsed.add(id);
    }
  }
  return collapsed;
}
