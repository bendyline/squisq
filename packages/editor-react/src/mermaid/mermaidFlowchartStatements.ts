/**
 * Reads flowchart source into statements with exact offsets, following the
 * token rules of Mermaid's own lexer. Source edits use it to tell a node id
 * from the same word inside a label, a subgraph title, or a comment.
 */

/** A node as a statement writes it. The offsets include its shape and classes. */
export interface FlowchartNodeText {
  id: string;
  start: number;
  end: number;
}

export interface FlowchartLinkText {
  /** End of the operator, before any spaces. A pipe label is written here. */
  operatorEnd: number;
  /** End of the `|label|` after the operator, or null without one. */
  pipeEnd: number | null;
  /** The label is written inside the operator, as in `A -- label --> B`. */
  inlineLabel: boolean;
  /** Author-defined edge id, as in `A e1@--> B`. */
  id?: string;
}

export interface FlowchartStatement {
  start: number;
  end: number;
  /** Leading keyword, `%%` for a comment, or empty for nodes and connections. */
  keyword: string;
  /**
   * Nodes between the links: `A & B --> C` is two groups. A `style`, `class`,
   * or `click` statement has one group, and `subgraph` has its id if it has one.
   */
  groups: FlowchartNodeText[][];
  links: FlowchartLinkText[];
}

const LINK = /\s*[xo<]?(?:--+[-xo>]|==+[=xo>]|-?\.+-[xo>]?)|\s*~~~+/y;
const LABELED_LINK = /\s*[xo<]?(--|==|-\.)\s*/y;
const LABELED_LINK_END: Readonly<Record<string, RegExp>> = {
  '--': /[xo<]?--+[-xo>]/g,
  '==': /[xo<]?==+[=xo>]/g,
  '-.': /[xo<]?-?\.+-[xo>]?/g,
};
const LINK_ID = /([^\s"]+)@(?=[^{"])/y;
const NODE_ID = /(?:[A-Za-z0-9!#$%'*+.,`?\\_/\u0080-\uFFFF]|&(?=\S)|-(?![>\-.])|=(?!=)|:(?!::))+/y;
const KEYWORD =
  /(?:(accTitle|accDescr)(?=\s*[:{])|(direction)(?=\s+(?:TB|TD|BT|RL|LR)\b)|(graph|flowchart-elk|flowchart|swimlane-beta|subgraph|end|classDef|linkStyle|style|class|click)\b)/y;

function matchAt(pattern: RegExp, source: string, index: number): RegExpExecArray | null {
  pattern.lastIndex = index;
  return pattern.exec(source);
}

/** Next match of `pattern` outside double quotes. */
function findUnquoted(pattern: RegExp, source: string, index: number): RegExpExecArray | null {
  let from = index;
  for (;;) {
    const match = matchAt(pattern, source, from);
    const quote = source.indexOf('"', from);
    if (!match || quote < 0 || match.index < quote) return match;
    const close = source.indexOf('"', quote + 1);
    if (close < 0) return null;
    from = close + 1;
  }
}

function endOfLine(source: string, index: number): number {
  const newline = source.indexOf('\n', index);
  return newline < 0 ? source.length : newline;
}

/** End of the shape, shape data, and classes that follow a node id. */
function nodeTextEnd(source: string, index: number): number {
  let end = index;
  for (;;) {
    if (source.startsWith('@{', end)) {
      const close = findUnquoted(/\}/g, source, end + 2);
      if (!close) return source.length;
      end = close.index + 1;
      continue;
    }
    const styled = matchAt(/:::[\w-]+/y, source, end);
    if (styled) {
      end += styled[0].length;
      continue;
    }
    const open = matchAt(/[[({]{1,3}|>/y, source, end);
    if (!open) return end;
    const close = findUnquoted(/[\])}]/g, source, end + open[0].length);
    if (!close) return source.length;
    end = close.index;
    for (let depth = open[0].length; depth > 0 && /[\])}]/.test(source[end] ?? ''); depth -= 1) {
      end += 1;
    }
  }
}

function readLink(source: string, index: number): (FlowchartLinkText & { end: number }) | null {
  const plain = matchAt(LINK, source, index);
  if (plain) {
    const operatorEnd = index + plain[0].length;
    const pipe = matchAt(/\s*\|/y, source, operatorEnd);
    const close = pipe && findUnquoted(/\|/g, source, operatorEnd + pipe[0].length);
    const pipeEnd = close ? close.index + 1 : null;
    const end = matchAt(/\s*/y, source, pipeEnd ?? operatorEnd)?.[0].length ?? 0;
    return { operatorEnd, pipeEnd, inlineLabel: false, end: (pipeEnd ?? operatorEnd) + end };
  }
  const open = matchAt(LABELED_LINK, source, index);
  if (!open) return null;
  const close = findUnquoted(LABELED_LINK_END[open[1]], source, index + open[0].length);
  if (!close) return null;
  const operatorEnd = close.index + close[0].length;
  const end = operatorEnd + (matchAt(/\s*/y, source, operatorEnd)?.[0].length ?? 0);
  return { operatorEnd, pipeEnd: null, inlineLabel: true, end };
}

/** A comma-separated id list, as `style`, `class`, and `click` statements use. */
function readIdList(source: string, index: number): FlowchartNodeText[] {
  const list = matchAt(/\s+([^\s;]+)/y, source, index);
  if (!list) return [];
  let start = index + list[0].length - list[1].length;
  return list[1].split(',').map((id) => {
    const item = { id, start, end: start + id.length };
    start = item.end + 1;
    return item;
  });
}

function readKeywordStatement(
  source: string,
  start: number,
  keyword: string,
): Omit<FlowchartStatement, 'start'> {
  const after = start + keyword.length;
  if (keyword === 'accTitle' || keyword === 'accDescr') {
    const block = matchAt(/\s*\{[^}]*\}?/y, source, after);
    const end = block ? after + block[0].length : endOfLine(source, after);
    return { end, keyword, groups: [], links: [] };
  }
  if (keyword === 'subgraph') {
    const id = matchAt(/[ \t]+"?([^\s[";]+)"?[ \t]*(?=\[|;|\r?\n|$)/y, source, after);
    const title = matchAt(/[^[\n;]*\[/y, source, after);
    const close = title && findUnquoted(/\]/g, source, after + title[0].length);
    const end = findUnquoted(/[;\n]/g, source, close ? close.index : after)?.index ?? source.length;
    const idStart = id ? after + id[0].indexOf(id[1]) : after;
    return {
      end,
      keyword,
      groups: id ? [[{ id: id[1], start: idStart, end: idStart + id[1].length }]] : [],
      links: [],
    };
  }
  const end = findUnquoted(/[;\n]/g, source, after)?.index ?? source.length;
  const named = keyword === 'style' || keyword === 'class' || keyword === 'click';
  return { end, keyword, groups: named ? [readIdList(source, after)] : [], links: [] };
}

function readNodeStatement(source: string, start: number): Omit<FlowchartStatement, 'start'> {
  const groups: FlowchartNodeText[][] = [[]];
  const links: FlowchartLinkText[] = [];
  let linkId: string | undefined;
  let index = start;
  let end = start;
  while (index < source.length) {
    // Mermaid lets a link start on the line after its source node.
    if (groups[groups.length - 1].length > 0) {
      const link = readLink(source, index);
      if (link) {
        const { end: linkEnd, ...text } = link;
        links.push(linkId ? { ...text, id: linkId } : text);
        groups.push([]);
        linkId = undefined;
        index = linkEnd;
        end = linkEnd;
        continue;
      }
    }
    const char = source[index];
    if (char === '\n' || char === ';') break;
    if (/\s|&/.test(char)) {
      index += 1;
      continue;
    }
    const edgeId = matchAt(LINK_ID, source, index);
    if (edgeId) {
      linkId = edgeId[1];
      index += edgeId[0].length;
      continue;
    }
    const id = matchAt(NODE_ID, source, index);
    if (id) {
      const nodeEnd = nodeTextEnd(source, index + id[0].length);
      groups[groups.length - 1].push({ id: id[0], start: index, end: nodeEnd });
      index = nodeEnd;
    } else {
      index += 1;
    }
    end = index;
  }
  return { end, keyword: '', groups, links };
}

export function readFlowchartStatements(source: string): FlowchartStatement[] {
  const statements: FlowchartStatement[] = [];
  let index = /^\s*---[ \t]*\r?\n[\s\S]*?\n[ \t]*---[ \t]*(?=\r?\n)/.exec(source)?.[0].length ?? 0;
  while (index < source.length) {
    if (/[\s;]/.test(source[index])) {
      index += 1;
      continue;
    }
    const start = index;
    let statement: Omit<FlowchartStatement, 'start'>;
    if (source.startsWith('%%', start)) {
      const close = source.startsWith('%%{', start) ? source.indexOf('}%%', start) : -1;
      const end = close < 0 ? endOfLine(source, start) : close + 3;
      statement = { end, keyword: '%%', groups: [], links: [] };
    } else {
      const keyword = matchAt(KEYWORD, source, start)?.[0];
      statement = keyword
        ? readKeywordStatement(source, start, keyword)
        : readNodeStatement(source, start);
    }
    statements.push({ start, ...statement });
    index = Math.max(statement.end, start + 1);
  }
  return statements;
}

/** The connections a statement draws, in Mermaid's order. */
export function flowchartStatementEdges(
  statement: FlowchartStatement,
): { source: string; target: string }[] {
  return statement.links.flatMap((_link, index) =>
    statement.groups[index].flatMap((source) =>
      statement.groups[index + 1].map((target) => ({ source: source.id, target: target.id })),
    ),
  );
}
