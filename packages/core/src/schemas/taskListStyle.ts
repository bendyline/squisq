/**
 * How a task-list item (`- [ ]` / `- [x]`) looks wherever a document is shown
 * as HTML: a check box in the bullet's place. The React Markdown renderer and
 * the plain HTML export write this markup. The Page view's list sections write
 * `<li data-task>` instead, which `pageCss.ts` styles.
 *
 *   <li class="squisq-md-task">
 *     <input type="checkbox" class="squisq-md-checkbox" aria-label="Done" …>
 */

/** The accessible name of a task's box; its checked state says the rest. */
export const TASK_BOX_LABEL = 'Done';

/**
 * The box hangs where the bullet was, centred on the first line, so a task's
 * words line up with its neighbours' whether its body is one paragraph or
 * several blocks. `1lh` is the line's own height; older browsers keep the
 * fixed offset above it.
 */
export const TASK_LIST_CSS = `.squisq-md-task { list-style: none; position: relative; }
.squisq-md-task > .squisq-md-checkbox {
  position: absolute;
  inset-inline-start: -1.45em;
  top: 0.3em;
  top: calc((1lh - 1em) / 2);
  box-sizing: border-box;
  width: 1em;
  height: 1em;
  margin: 0;
  font: inherit;
}
`;
