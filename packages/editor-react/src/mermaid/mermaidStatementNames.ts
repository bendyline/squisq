/**
 * Reads which items the statements of a Mermaid diagram name. Source edits use
 * it to tell an item's id from the same word inside a label, a comment, or a
 * longer id, and to see where a statement with a body ends.
 */

import type { MermaidEditableDiagramKind } from './mermaidModel';

export interface StatementName {
  id: string;
  /** Offsets on the first line of the statement, with any quotes. */
  start: number;
  end: number;
  /** Names in the same comma-separated list share a group. */
  group: number;
}

export interface NamedStatement {
  /** First and last line. A class body or a long note belongs to its statement. */
  start: number;
  end: number;
  /** Null when the line is written in a way this reader does not know. */
  names: readonly StatementName[] | null;
  /** Opens a group whose content is statements of its own, such as a namespace. */
  opens: boolean;
  /** How many of those groups the statement is inside. */
  depth: number;
}

interface StatementForm {
  /**
   * The capture groups cover the whole line. The odd ones are other text and the
   * even ones are names. A form without captures names nothing.
   */
  pattern: RegExp;
  /** The statement goes on until this line when its first line leaves it open. */
  until?: RegExp;
  opens?: boolean;
}

const BRACE = /\}/;

function form(pattern: string, options: Omit<StatementForm, 'pattern'> = {}): StatementForm {
  return { pattern: new RegExp(`^${pattern}$`, 'i'), ...options };
}

const list = (name: string) => `${name}(?:\\s*,\\s*${name})*`;

const DESCRIPTION = form(String.raw`\s*accDescr\s*\{.*`, { until: BRACE });

const SEQUENCE_NAME = String.raw`[^\s:;,<>+@-][^:;,<>+@]*?`;
const SEQUENCE_ARROW = String.raw`\s*(?:\(\))?\s*(?:<<)?--?(?:>>?|[x)])\s*(?:\(\))?\s*[+-]?\s*`;

const STATE_NAME = String.raw`(?:\[\*\]|[^\s:{}\[\]",;-]+)`;
const STATE_CLASS = String.raw`(?:\s*:::[\w-]+)?`;

const CLASS_WORD = String.raw`[^\s:"~{}\[\]()<>|,;*.+#\x60-]+`;
const CLASS_NAME = `(?:\`[^\`]+\`|${CLASS_WORD}(?:[.-]${CLASS_WORD})*)`;
const CLASS_TYPE = String.raw`(?:~[^\s"{\[]*~)?`;
const CLASS_RELATION = String.raw`(?:\s+o|\s*(?:<\||[<*]|\(\)))?\s*(?:--|\.\.)\s*(?:\|>|[>*]|\(\)|o(?=[\s"]))?`;

const ER_NAME = String.raw`(?:"[^"]*"|[^\s"{}\[\]|:,;~]+)`;
const ER_STYLE = String.raw`(?:\s*:::[\w-]+(?:,[\w-]+)*)?`;
const ER_COUNT = String.raw`(?:only\s+)?(?:zero|one|many|[01])(?:\s+or\s+(?:zero|one|more|many))?(?:\(\d\)|\+)?`;
const ER_RELATION = String.raw`\s*(?:\|[o|]|\}[o|]|\s${ER_COUNT})\s*(?:--|\.\.|\.-|-\.|(?:optionally\s+)?to\s)\s*(?:[o|]\||[o|]\{|${ER_COUNT}\s)\s*`;

const C4_NAME = String.raw`[^\s,()"]+`;

const ARCHITECTURE_ID = String.raw`\w(?:[\w-]*\w)?`;

const REQUIREMENT_NAME = String.raw`(?:"[^"]*"|[^\s":{}<>,-]+)`;

const FORMS: Partial<Record<MermaidEditableDiagramKind, readonly StatementForm[]>> = {
  sequence: [
    form(
      String.raw`\s*(?:loop|alt|else|opt|par|par_over|and|critical|option|break|rect|box|end|title|accTitle|accDescr|autonumber)(?:[\s:].*)?`,
    ),
    form(
      String.raw`(\s*(?:create\s+)?(?:participant|actor)\s+)(${SEQUENCE_NAME})((?:\s*@\{.*\})?(?:\s+as\s.*)?\s*)`,
    ),
    form(String.raw`(\s*(?:destroy|activate|deactivate)\s+)(${SEQUENCE_NAME})(\s*)`),
    form(String.raw`(\s*note\s+(?:left\s+of|right\s+of|over)\s+)(${list(SEQUENCE_NAME)})(\s*:.*)`),
    form(String.raw`(\s*(?:links?|properties|details)\s+)(${SEQUENCE_NAME})(\s*:.*)`),
    form(String.raw`(\s*)(${SEQUENCE_NAME})(${SEQUENCE_ARROW})(${SEQUENCE_NAME})(\s*(?::.*)?)`),
  ],
  state: [
    form(
      String.raw`(\s*)(${STATE_NAME})(${STATE_CLASS}\s*-->\s*)(${STATE_NAME})(${STATE_CLASS}\s*(?::.*)?)`,
    ),
    form(String.raw`(\s*state\s+"[^"]*"\s+as\s+)(${STATE_NAME})(\s*(?:<<\w+>>\s*)?)`),
    form(String.raw`(\s*state\s+"[^"]*"\s+as\s+)(${STATE_NAME})(\s*\{\s*)`, { opens: true }),
    form(
      String.raw`(\s*state\s+)(${STATE_NAME})((?:\s+as\s+"[^"]*")?\s*(?:<<\w+>>|\[\[\w+\]\])?\s*)`,
    ),
    form(String.raw`(\s*state\s+)(${STATE_NAME})(\s*\{\s*)`, { opens: true }),
    form(String.raw`(\s*note\s+(?:left|right)\s+of\s+)(${STATE_NAME})(\s*:.*)`),
    form(String.raw`(\s*note\s+(?:left|right)\s+of\s+)(${STATE_NAME})(\s*)`, {
      until: /^\s*end\s+note\b/i,
    }),
    form(String.raw`(\s*(?:class|style)\s+)(${list(STATE_NAME)})(\s+\S.*)`),
    form(String.raw`(\s*click\s+)(${STATE_NAME})(\s.*)`),
    form(
      String.raw`\s*(?:(?:direction|classDef|hide|scale|title|accTitle|accDescr|note\s+")(?:[\s:].*)?|\}|--+)\s*`,
    ),
    form(String.raw`(\s*)(${STATE_NAME})(\s*:(?!::).*)`),
    form(String.raw`(\s*)(${STATE_NAME})(${STATE_CLASS}\s*)`),
  ],
  class: [
    form(
      String.raw`(\s*)(${CLASS_NAME})(${CLASS_TYPE}(?:\s*"[^"]*")?${CLASS_RELATION}\s*(?:"[^"]*"\s*)?)(${CLASS_NAME})(${CLASS_TYPE}(?:\s*:::[\w-]+)?\s*(?::.*)?)`,
    ),
    form(
      String.raw`(\s*class\s+)(${CLASS_NAME})(${CLASS_TYPE}(?:\s*\["[^"]*"\])?(?:\s*:::[\w-]+)?(?:\s*<<[^>]*>>)?\s*(?:\{.*)?)`,
      { until: BRACE },
    ),
    form(String.raw`(\s*<<[^>]*>>\s*)(${CLASS_NAME})(\s*)`),
    form(String.raw`(\s*note\s+for\s+)(${CLASS_NAME})(\s*".*)`),
    form(String.raw`(\s*cssClass\s+")(${list(CLASS_NAME)})("\s.*)`),
    form(String.raw`(\s*style\s+)(${list(CLASS_NAME)})(\s+\S.*)`),
    form(String.raw`(\s*(?:click|link|callback)\s+)(${CLASS_NAME})(\s.*)`),
    form(String.raw`\s*namespace\s+[^{]*\{\s*`, { opens: true }),
    form(String.raw`\s*(?:(?:direction|classDef|title|accTitle|accDescr|note)(?:[\s:].*)?|\})\s*`),
    form(String.raw`(\s*)(${CLASS_NAME})(${CLASS_TYPE}\s*:(?!::).*)`),
  ],
  er: [
    form(
      String.raw`(\s*)(${ER_NAME})(${ER_STYLE}${ER_RELATION})(${ER_NAME})(${ER_STYLE}\s*(?::.*)?)`,
    ),
    form(String.raw`(\s*)(${ER_NAME})((?:\s*\[[^\]]*\])?${ER_STYLE}\s*\{.*)`, { until: BRACE }),
    form(String.raw`(\s*(?:style|class)\s+)(${list(ER_NAME)})(\s+\S.*)`),
    form(String.raw`\s*(?:direction|classDef|title|accTitle|accDescr|subgraph|end)(?:[\s:].*)?`),
    form(String.raw`(\s*)(${ER_NAME})((?:\s*\[[^\]]*\])?${ER_STYLE}\s*)`),
  ],
  c4: [
    form(
      String.raw`(\s*(?:(?:Bi)?Rel(?:_\w+)?\s*\(|RelIndex\s*\([^,()]*,|UpdateRelStyle\s*\()\s*)(${C4_NAME})(\s*,\s*)(${C4_NAME})(\s*[,)].*)`,
    ),
    form(
      String.raw`\s*(?:(?:title|accTitle|accDescr|direction)(?:[\s:].*)?|UpdateLayoutConfig.*|\})\s*`,
    ),
    form(String.raw`(\s*\w+\s*\(\s*)(${C4_NAME})(\s*[,)].*\{\s*)`, { opens: true }),
    form(String.raw`(\s*\w+\s*\(\s*)(${C4_NAME})(\s*[,)].*)`),
  ],
  architecture: [
    form(String.raw`(\s*(?:service|group|junction)\s+)(${ARCHITECTURE_ID})((?:[\s([].*)?)`),
    form(
      String.raw`(\s*)(${ARCHITECTURE_ID})((?:\{group\})?\s*:\s*[LRTB]\s*<?\s*(?:--|-\[[^\]]*\]-)\s*>?\s*[LRTB]\s*:\s*)(${ARCHITECTURE_ID})((?:\{group\})?\s*)`,
    ),
    form(String.raw`\s*(?:title|accTitle|accDescr)(?:[\s:].*)?`),
  ],
  requirement: [
    form(
      String.raw`(\s*(?:(?:functional|interface|performance|physical)?requirement|designConstraint|element)\s+)(${REQUIREMENT_NAME})((?:\s*:::[\w-]+)?\s*\{.*)`,
      { until: BRACE },
    ),
    form(
      String.raw`(\s*)(${REQUIREMENT_NAME})(\s*(?:-\s*\w+\s*->|<-\s*\w+\s*-)\s*)(${REQUIREMENT_NAME})(\s*)`,
    ),
    form(String.raw`(\s*(?:style|class)\s+)(${list(REQUIREMENT_NAME)})(\s+\S.*)`),
    form(String.raw`\s*(?:direction|classDef|title|accTitle|accDescr)(?:[\s:].*)?`),
    form(String.raw`(\s*)(${REQUIREMENT_NAME})((?:\s*:::[\w-]+)?\s*)`),
  ],
};

export function firstHeaderLine(lines: readonly string[]): number {
  return Math.max(
    0,
    lines.findIndex((line) => /\S/.test(line) && !line.trimStart().startsWith('%%')),
  );
}

function withoutQuotedText(text: string): string {
  return text.replace(/"[^"]*"/g, '');
}

function readNames(match: RegExpExecArray): StatementName[] {
  const names: StatementName[] = [];
  let offset = 0;
  match.slice(1).forEach((part, group) => {
    if (group % 2 === 1) {
      for (const item of part.matchAll(/"[^"]*"|`[^`]*`|[^\s,"`](?:[^,"`]*[^\s,"`])?/g)) {
        const start = offset + item.index;
        names.push({
          id: item[0].replace(/^(["`])(.*)\1$/, '$2'),
          start,
          end: start + item[0].length,
          group,
        });
      }
    }
    offset += part.length;
  });
  return names;
}

/** Sequence and state diagrams also end a statement at `;`. */
function statementLine(kind: MermaidEditableDiagramKind, line: string): string | null {
  if (kind !== 'sequence' && kind !== 'state') return line;
  const single = line.replace(/;\s*$/, (end) => ' '.repeat(end.length));
  return /;/.test(withoutQuotedText(single).replace(/#\w+;/g, '')) ? null : single;
}

/** The statements after the header, or none for a grammar whose items have no ids. */
export function readNamedStatements(
  kind: MermaidEditableDiagramKind,
  lines: readonly string[],
): NamedStatement[] {
  const forms = FORMS[kind];
  if (!forms) return [];
  const statements: NamedStatement[] = [];
  const comment = kind === 'sequence' || kind === 'state' ? /^\s*(?:%%|#|$)/ : /^\s*(?:%%|$)/;
  let depth = 0;
  for (let index = firstHeaderLine(lines) + 1; index < lines.length; index += 1) {
    if (comment.test(lines[index])) continue;
    const line = statementLine(kind, lines[index]);
    let match: RegExpExecArray | null = null;
    const found =
      line === null
        ? undefined
        : [DESCRIPTION, ...forms].find((candidate) => {
            match = candidate.pattern.exec(line);
            return match !== null;
          });
    const start = index;
    if (found?.until === BRACE) {
      // The body starts at a `{` that the first line does not close.
      const body = /\{([^}]*)$/.exec(withoutQuotedText(lines[start]));
      while (body && index < lines.length - 1) {
        index += 1;
        if (BRACE.test(withoutQuotedText(lines[index]))) break;
      }
    } else if (found?.until) {
      while (index < lines.length - 1) {
        index += 1;
        if (found.until.test(lines[index])) break;
      }
    }
    if (/^\s*\}/.test(lines[start])) depth = Math.max(0, depth - 1);
    statements.push({
      start,
      end: index,
      names: match ? readNames(match) : null,
      opens: found?.opens ?? false,
      depth,
    });
    if (found?.opens) depth += 1;
  }
  return statements;
}

/** Whether `text` contains `id` as a word of its own, for lines the reader does not know. */
export function mentionsId(text: string, id: string): boolean {
  const escaped = id.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
  return new RegExp(`(^|[^\\w])${escaped}(?=$|[^\\w])`).test(withoutQuotedText(text));
}
