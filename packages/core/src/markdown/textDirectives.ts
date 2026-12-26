/**
 * When a colon in running text starts a directive.
 *
 * remark-directive alone reads any `:` followed by a letter as a text
 * directive, so `AWS re:Invent`, `npm run build:core` and `localhost:port` each
 * hold one with no label and no attributes. No renderer can draw such a
 * directive, so its word would be missing from titles, slides, captions,
 * narration, image descriptions and exports.
 *
 * Here a text directive needs something to work on: a label (`:note[hello]`)
 * or an attribute (`:icon{name=star}`). A bare `:word`, `:word[]` or `:word{}`
 * is text. Leaf (`::name`) and container (`:::name`) directives are unchanged.
 *
 * The writer follows the same rule, so it escapes a colon only where the text
 * would otherwise read back as a directive.
 */

import type { Processor } from 'unified';

const COLON = 58;

type Code = number | null;
// micromark's State is a recursive function type; `undefined` ends a run.
type State = (code: Code) => State | undefined;

interface TokenizeContext {
  events: Array<[string, { type: string }, unknown]>;
}

interface Construct {
  tokenize: (this: TokenizeContext, effects: unknown, ok: State, nok: State) => State;
}

interface SyntaxExtension {
  text?: Record<number, Construct | undefined>;
}

interface UnsafePattern {
  character: string;
  before?: string;
  after?: string;
  atBreak?: boolean;
  inConstruct?: string | string[];
}

interface WriterState {
  safe: (value: string, info: unknown) => string;
}

interface WriterExtension {
  unsafe?: UnsafePattern[];
  handlers?: Record<
    string,
    (node: { value: string }, parent: unknown, state: WriterState, info: unknown) => string
  >;
}

/** Tokens present only when a directive has label text or an attribute. */
const CONTENT_TOKENS = new Set(['directiveTextLabelString', 'directiveTextAttribute']);

/** Whether the directive that just ended has a label or an attribute. */
function hasContent(events: TokenizeContext['events']): boolean {
  for (let i = events.length - 1; i >= 0; i--) {
    const [kind, token] = events[i];
    if (CONTENT_TOKENS.has(token.type)) return true;
    if (kind === 'enter' && token.type === 'directiveText') return false;
  }
  return false;
}

function requireContent(directive: Construct): Construct {
  return {
    ...directive,
    tokenize(effects, ok, nok) {
      return directive.tokenize.call(
        this,
        effects,
        // Failing here makes micromark read the colon as text.
        (code) => (hasContent(this.events) ? ok(code) : nok(code)),
        nok,
      );
    },
  };
}

/**
 * A colon that must be escaped: one whose name is followed by `{`, by a `[`
 * the next node opens, or by the end of what the writer knows of the line. A
 * `[` inside text needs no check, because the writer always escapes it.
 */
const UNSAFE_COLON: UnsafePattern = {
  character: ':',
  after: '[A-Za-z][\\w-]*(?:\\{|\\[?$)',
  inConstruct: 'phrasing',
};

/** A colon and the word after it, as the writer escapes them. */
const COLON_WORD_RE = /:[A-Za-z](?:[A-Za-z0-9-]|\\_)*/g;

/**
 * Text, with `test:my_suite` as the author wrote it: an underscore between two
 * letters or digits never opens emphasis. This has to happen here, not in the
 * finished Markdown, because a table pads its columns to the width of the text.
 */
const COLON_WORD_WRITER: WriterExtension = {
  handlers: {
    text: (node, _parent, state, info) =>
      state
        .safe(node.value, info)
        .replace(COLON_WORD_RE, (word) =>
          word.replace(/([A-Za-z0-9](?:\\_)+)(?=[A-Za-z0-9])/g, (run) => run.replace(/\\/g, '')),
        ),
  },
};

/**
 * unified plugin: a bare `:word` is text, both ways. Use it AFTER
 * `remark-directive`, whose construct and escape rule it narrows.
 */
export function remarkTextDirectiveRules(this: Processor): undefined {
  const data = this.data() as {
    micromarkExtensions?: SyntaxExtension[];
    toMarkdownExtensions?: WriterExtension[];
  };
  for (const extension of data.micromarkExtensions ?? []) {
    const directive = extension.text?.[COLON];
    if (directive) extension.text = { ...extension.text, [COLON]: requireContent(directive) };
  }
  const writers = (data.toMarkdownExtensions ??= []);
  for (const extension of writers) {
    extension.unsafe = extension.unsafe?.map((pattern) =>
      pattern.character === ':' && pattern.after === '[A-Za-z]' ? UNSAFE_COLON : pattern,
    );
  }
  writers.push(COLON_WORD_WRITER);
}
