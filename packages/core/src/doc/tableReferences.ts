/**
 * Table references — a table-fed block that plots a table written elsewhere
 * in the document:
 *
 * ```markdown
 * ## Q3 results {#q3-results}
 *
 * | Region | Revenue | Staff |
 * | ------ | ------: | ----: |
 * | North  |     4.2 |    31 |
 *
 * ### North leads Q3 revenue {[barChart data=#q3-results valueColumns=Revenue sort=Revenue:desc]}
 *
 * North brought in $4.2M, 38% of the total.
 * ```
 *
 * `data` names the block (its `{#id}`, or the id its heading text gives it)
 * whose body holds the table; `table=2` picks its second table. The chart is
 * its own block, so one table can feed several charts, the table stays where
 * the author put it, and the chart's body is free for prose.
 *
 * The reference also carries the table query a data file's reference does —
 * `sort`, `filter`, and the summary params (`groupBy`, `aggregate`, `bucket`,
 * `limit`, …; see `@bendyline/squisq/table`) — applied to the referenced rows
 * with formatted numbers (`$1,200`) read as numbers.
 *
 * Resolution is synchronous and happens in `markdownToDoc`, after structured
 * data, so every projection (slides, page, exports, PPTX) sees the rows. It
 * fills `templateData`, which `docToMarkdown` never writes back: the document
 * keeps only the reference. Author data wins — a block with its own table, a
 * data fence, or `headers`/`rows` params ignores `data`, and a resolved
 * reference wins over `src`. A reference that cannot be resolved leaves the
 * block as it was (a chart then shows its body as content) and is reported.
 */

import type { MarkdownTable } from '../markdown/types.js';
import type { Block, DocDiagnostic } from '../schemas/Doc.js';
import { applyTableQuery, summarizeParamsFrom } from '../table/summarize.js';
import { extractTableData } from './structuredData.js';
import { TABLE_FED_TEMPLATES, resolveTemplateName } from './templates/templateNames.js';

/** The param that names the block holding the table: `data=#q3-results`. */
export const TABLE_REFERENCE_PARAM = 'data';
/** Which of that block's tables, counting from 1: `table=2`. */
export const TABLE_INDEX_PARAM = 'table';

/** The block id a `data` param names (`#q3-results` or `q3-results`), or null. */
export function parseTableReference(value: string | undefined): string | null {
  const id = value?.trim().replace(/^#/, '').trim() ?? '';
  return id || null;
}

/** The tables in a block's own body, in order (not its sub-sections'). */
export function blockTables(block: Block): MarkdownTable[] {
  return (block.contents ?? []).filter((node): node is MarkdownTable => node.type === 'table');
}

function hasAuthoredTable(block: Block): boolean {
  const has = (source: Record<string, unknown> | undefined) =>
    !!source && ('headers' in source || 'rows' in source);
  return has(block.templateData) || has(block.templateOverrides);
}

/**
 * Fill `templateData` for every table-fed block in `blocks` whose `data`
 * param names another block's table. `blocks` is every block a reference may
 * name (the content blocks: never an accessory block such as a summary).
 */
export function resolveTableReferences(
  blocks: readonly Block[],
  diagnostics: DocDiagnostic[],
): void {
  const byId = new Map<string, Block>();
  for (const block of blocks) if (!byId.has(block.id)) byId.set(block.id, block);

  for (const block of blocks) {
    const overrides = block.templateOverrides;
    const id = parseTableReference(overrides?.[TABLE_REFERENCE_PARAM]);
    if (!overrides || !id) continue;
    if (!TABLE_FED_TEMPLATES.has(resolveTemplateName(block.template ?? ''))) continue;
    if (hasAuthoredTable(block)) continue;

    const target = byId.get(id);
    if (!target || target === block) {
      diagnostics.push({
        severity: 'warning',
        code: 'data-ref-missing',
        message: `Block "${block.id}": data=#${id} names no other section of this document.`,
        blockId: block.id,
      });
      continue;
    }
    const requested = Number.parseInt(overrides[TABLE_INDEX_PARAM] ?? '', 10);
    const position = Number.isInteger(requested) && requested > 0 ? requested : 1;
    const table = blockTables(target)[position - 1];
    if (!table) {
      diagnostics.push({
        severity: 'warning',
        code: 'data-ref-no-table',
        message:
          position === 1
            ? `Block "${block.id}": section "${id}" has no table.`
            : `Block "${block.id}": section "${id}" has no table ${String(position)}.`,
        blockId: block.id,
      });
      continue;
    }

    const source = extractTableData(table);
    const applied = applyTableQuery(
      source.headers,
      source.rows,
      {
        sort: overrides.sort,
        filter: overrides.filter,
        summarize: summarizeParamsFrom(overrides),
      },
      { formattedNumbers: true },
    );
    for (const issue of applied.issues) {
      diagnostics.push({
        severity: 'info',
        code: issue.code,
        message: `Block "${block.id}": ${issue.message}`,
        blockId: block.id,
      });
    }
    // Alignment belongs to the source columns; a summary has its own.
    const keepAlign = !applied.summarized && source.align !== undefined;
    block.templateData = {
      ...block.templateData,
      headers: applied.headers,
      rows: applied.rows,
      ...(keepAlign ? { align: source.align } : {}),
    };
  }
}
