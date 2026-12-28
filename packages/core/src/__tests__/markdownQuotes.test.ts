import { describe, expect, it } from 'vitest';
import {
  addQuote,
  findQuotes,
  parseMarkdown,
  quotableRange,
  readQuotes,
  removeQuote,
  resolveReferenceNodes,
  setQuoteRemark,
} from '../markdown/index.js';

const section = { heading: 'Highlights' };

const NOTE = `# How to choose a lamp

Try this one for the hallway.

##  highlights

Some words before them.

> A lamp should be **no brighter** than
> the room needs.

Ours is far too bright.

- And the [other](https://lamps.example) one is not.

> Easy to turn off.
>
> And on.

## Afterwards

> Not one of them.
`;

describe('quotes with remarks', () => {
  it('reads each quote of the section with its remark', () => {
    expect(readQuotes(NOTE, section)).toEqual([
      {
        text: 'A lamp should be no brighter than the room needs.',
        remark: 'Ours is far too bright.\n\n- And the [other](https://lamps.example) one is not.',
      },
      { text: 'Easy to turn off.\n\nAnd on.', remark: '' },
    ]);
    expect(readQuotes('# Nothing\n\n> A quote.\n', section)).toEqual([]);
    expect(readQuotes('', section)).toEqual([]);
  });

  it('makes the section at the end when there is none', () => {
    expect(addQuote('My words.\n\n', section, { text: ' One. ', remark: 'So it *is*.' })).toBe(
      'My words.\n\n## Highlights\n\n> One.\n\nSo it *is*.\n',
    );
    expect(addQuote('', { heading: 'Marked', depth: 3 }, { text: 'One.' })).toBe(
      '### Marked\n\n> One.\n',
    );
    expect(addQuote('My words.', section, { text: ' \n ' })).toBe('My words.');
  });

  it('adds to the end of the section and changes nothing else', () => {
    const more = addQuote(NOTE, section, { text: 'Third.' });
    expect(more).toBe(NOTE.replace('> And on.\n', '> And on.\n\n> Third.\n'));
    expect(readQuotes(more, section)).toHaveLength(3);
    const lines = addQuote(NOTE.replace(/\n/g, '\r\n'), section, { text: 'a\nb', remark: 'c\nd' });
    expect(lines.replace(/\r\n/g, '')).not.toMatch(/[\r\n]/);
    expect(readQuotes(lines, section)[2]).toEqual({ text: 'a\nb', remark: 'c\r\nd' });
  });

  it.each([
    'One line\nand another\n\nand a paragraph',
    '# no heading\n- no item\n> no quote\n1. no number\n---',
    '[!NOTE]\nNot an alert.',
    '<!-- not hidden --> <b>not bold</b> *a* _b_ `c` [d](e) $5 and $6, re:Invent {[quote]}',
    '```\nnot code',
  ])('gives back the words of %j', (text) => {
    const words = (value: string) => value.replace(/\s+/g, ' ');
    const [quote] = readQuotes(addQuote('', section, { text, remark: 'Yes.' }), section);
    expect(words(quote.text)).toBe(words(text));
    expect(quote.remark).toBe('Yes.');
  });

  it('changes and removes a remark', () => {
    const other = setQuoteRemark(NOTE, section, 1, 'Very much so.');
    expect(other).toBe(NOTE.replace('> And on.\n', '> And on.\n\nVery much so.\n'));
    expect(setQuoteRemark(other, section, 1, '')).toBe(NOTE);
    expect(setQuoteRemark(NOTE, section, 1, ' ')).toBe(NOTE);
    expect(setQuoteRemark(NOTE, section, 5, 'x')).toBe(NOTE);
  });

  it.each(['# A heading', '> a quote', '```js\nnever closed', '<!-- never closed', 'Text\n==='])(
    'does not let the remark %j reach what comes after it',
    (remark) => {
      const changed = setQuoteRemark(NOTE, section, 0, remark);
      const quotes = readQuotes(changed, section);
      expect(quotes.map(({ text }) => text)).toEqual(readQuotes(NOTE, section).map((q) => q.text));
      expect(quotes[0].remark.replace(/\\/g, '')).toContain(remark.split('\n')[0]);
      expect(changed.endsWith('## Afterwards\n\n> Not one of them.\n')).toBe(true);
    },
  );

  it('removes a quote with its remark, and the section with the last one', () => {
    const one = removeQuote(NOTE, section, 0);
    expect(one).toContain('Some words before them.\n\n> Easy to turn off.\n>\n> And on.\n\n## Af');
    const none = removeQuote(one, section, 0);
    expect(none).toContain('Some words before them.\n\n## Afterwards');
    const made = addQuote('My words.\n', section, { text: 'One.', remark: 'Yes.' });
    expect(removeQuote(made, section, 0)).toBe('My words.\n');
    expect(removeQuote(addQuote('', section, { text: 'One.' }), section, 0)).toBe('');
    expect(removeQuote(NOTE, section, 9)).toBe(NOTE);
  });
});

describe('finding a quote in a text', () => {
  const text = 'One  lamp\u00a0is\nenough. Two lamps are too many.';

  it('looks past white space and what nobody sees', () => {
    const [found, across] = findQuotes(text, ['lamp is enough.', 'enough.\n\nTwo\u00ad lamps']);
    expect(text.slice(found?.start, found?.end)).toBe('lamp\u00a0is\nenough.');
    expect(text.slice(across?.start, across?.end)).toBe('enough. Two lamps');
  });

  it('finds nothing where it cannot be sure', () => {
    expect(findQuotes(text, ['lamp', 'chair', ' ', ''])).toEqual([null, null, null, null]);
    expect(findQuotes('', ['lamp'])).toEqual([null]);
  });

  it('is quick in a long text', () => {
    const long = 'word '.repeat(200_000);
    const began = performance.now();
    findQuotes(
      `${long}the end`,
      Array.from({ length: 50 }, (_, at) => `the end ${at}`),
    );
    expect(performance.now() - began).toBeLessThan(2_000);
  });
});

describe('the passage to quote for a selection', () => {
  const pick = (text: string, selected: string, from = 0) => {
    const start = text.indexOf(selected, from);
    const range = quotableRange(text, { start, end: start + selected.length });
    return range && text.slice(range.start, range.end);
  };

  it('takes whole words and no space around them', () => {
    expect(pick('No brighter than the room needs.', 'righter than th')).toBe('brighter than the');
    expect(pick('No brighter than the room.', ' brighter ')).toBe('brighter');
    expect(pick("It doesn't matter.", 'sn')).toBe("doesn't");
    expect(pick('\u660e\u308b\u3044\u90e8\u5c4b\u304c\u597d\u304d', '\u90e8\u5c4b')).toBe(
      '\u90e8\u5c4b',
    );
    expect(pick('a  b', '  ')).toBeNull();
  });

  it('grows until it is the only one like it', () => {
    const text = 'The old lamp is bright.\nThe new lamp is dim.\nNo lamp at all.';
    const passage = pick(text, 'lamp', text.indexOf('new'));
    expect(passage).toBe('new lamp is');
    expect(findQuotes(text, [passage ?? ''])[0]).not.toBeNull();
  });

  it('stays as it was when nothing around it helps', () => {
    expect(pick('Read more\nRead more\n', 'more', 10)).toBe('more');
  });
});

describe('references', () => {
  it('become the links and pictures they stand for', () => {
    const { children } = parseMarkdown(
      'See [this][a], ![a lamp][b] and [that][none].\n\n[a]: https://a.example "A"\n[b]: b.png\n',
    );
    const [paragraph] = resolveReferenceNodes(children);
    expect(JSON.stringify(paragraph)).toContain(
      '"type":"link","url":"https://a.example","title":"A"',
    );
    expect(JSON.stringify(paragraph)).toContain('"type":"image","url":"b.png"');
    const plain = parseMarkdown('No [reference](x).').children;
    expect(resolveReferenceNodes(plain)).toBe(plain);
  });
});
