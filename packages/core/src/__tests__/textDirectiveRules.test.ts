import { describe, expect, it } from 'vitest';
import { remarkTextDirectiveRules } from '../markdown/textDirectives.js';

interface Rule {
  character: string;
  after?: string;
  before?: string;
  atBreak?: boolean;
  afterNode?: string;
  inConstruct?: string | string[];
}

/** What the plugin makes of the writer rules it finds. */
function rulesAfter(extensions: { unsafe: Rule[]; handlers?: Record<string, unknown> }[]) {
  const data = { toMarkdownExtensions: extensions };
  remarkTextDirectiveRules.call({ data: () => data } as never);
  return extensions.map(({ unsafe }) => unsafe);
}

const handlers = { textDirective: () => '' };
const opensLine: Rule = { character: ':', atBreak: true, before: ':+' };

describe('the colon rule of mdast-util-directive', () => {
  it.each<[string, Rule]>([
    ['3.1', { character: ':', before: '[^:]', after: '[A-Za-z]', inConstruct: ['phrasing'] }],
    [
      '3.2',
      {
        character: ':',
        before: '[^:]',
        after: '[^\\s\\p{P}\\p{S}]',
        inConstruct: ['phrasing'],
      },
    ],
  ])('is narrowed as %s writes it', (_release, rule) => {
    const beside: Rule = { character: ':', afterNode: 'textDirective', inConstruct: ['phrasing'] };
    const [rules] = rulesAfter([{ handlers, unsafe: [rule, beside, opensLine] }]);
    const colon = new RegExp(`:(?:${rules[0].after})`, 'u');
    expect(['at 10:30 now', 're:Invent now', ':smile: now'].some((text) => colon.test(text))).toBe(
      false,
    );
    expect(colon.test('a:b{c=d}')).toBe(true);
    expect(rules.slice(1)).toEqual([beside, opensLine]);
  });

  it('leaves the colon rules of other extensions alone', () => {
    const autolink: Rule = {
      character: ':',
      before: '[ps]',
      after: '\\/',
      inConstruct: 'phrasing',
    };
    const [rules] = rulesAfter([{ unsafe: [autolink] }]);
    expect(rules).toEqual([autolink]);
  });

  it('tells the writer which nodes stand beside a text', () => {
    const data: { toMarkdownExtensions: { handlers?: Record<string, unknown> }[] } = {
      toMarkdownExtensions: [],
    };
    remarkTextDirectiveRules.call({ data: () => data } as never);
    const write = data.toMarkdownExtensions[0].handlers?.text as (...args: unknown[]) => string;
    const seen: unknown[] = [];
    const children = [{ type: 'strong' }, { type: 'text', value: 'a:' }, { type: 'textDirective' }];
    const state = {
      indexStack: [0, 1],
      safe: (value: string, config: unknown) => {
        seen.push(config);
        return value;
      },
    };
    expect(write(children[1], { children }, state, { before: ' ' })).toBe('a:');
    expect(seen).toEqual([{ before: ' ', beforeNode: children[0], afterNode: children[2] }]);
  });
});
