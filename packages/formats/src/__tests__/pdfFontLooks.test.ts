import { describe, expect, it, vi } from 'vitest';
import {
  isBoldFont,
  isItalicFont,
  isMonospaceFont,
  readFontNames,
  type FontNames,
} from '../pdf/fontLooks';
import { inlineNodes, type StyledRun } from '../pdf/styledText';
import { stringifyMarkdown } from '@bendyline/squisq/markdown';

const looks = (name: string) =>
  [isBoldFont(name) && 'bold', isItalicFont(name) && 'italic', isMonospaceFont(name) && 'mono']
    .filter(Boolean)
    .join(' ');

describe('font names', () => {
  it.each([
    ['Helvetica', ''],
    ['Arial-BoldMT', 'bold'],
    ['TimesNewRomanPS-BoldItalicMT', 'bold italic'],
    ['Lato-Black', 'bold'],
    ['Roboto-BlackItalic', 'bold italic'],
    ['Inter-SemiBold', 'bold'],
    ['BlackadderITC-Regular', ''],
    ['MinionPro-It', 'italic'],
    ['MinionPro-BoldIt', 'bold italic'],
    ['Summit', ''],
    ['CMR10', ''],
    ['CMBX12', 'bold'],
    ['CMTI10', 'italic'],
    ['CMBXTI10', 'bold italic'],
    ['Courier-BoldOblique', 'bold italic mono'],
    ['DejaVuSansMono', 'mono'],
    ['MonotypeCorsiva', ''],
    ['', ''],
  ])('%s is %j', (name, look) => {
    expect(looks(name)).toBe(look);
  });
});

describe('readFontNames', () => {
  const setFont = 37;
  const pageWith = (fonts: Record<string, unknown>) => ({
    getOperatorList: vi.fn(async () => ({
      fnArray: Object.keys(fonts).map(() => setFont),
      argsArray: Object.keys(fonts).map((id) => [id, 12]),
    })),
    commonObjs: {
      get: (id: string, callback?: (value: unknown) => void) => {
        if (id in fonts) queueMicrotask(() => callback?.(fonts[id]));
      },
    },
  });

  it('reads a page once, for fonts it has not met, and only those the page draws with', async () => {
    const names: FontNames = new Map([['f1', 'Lato']]);
    const known = pageWith({ f1: { name: 'Lato' } });
    await readFontNames(known, ['f1', ''], names, setFont);
    expect(known.getOperatorList).not.toHaveBeenCalled();

    const page = pageWith({ f2: { name: 'ABCDEF+Lato-Bold' }, broken: 'no such font', f3: {} });
    await readFontNames(page, ['f1', 'f2', 'broken', 'f3', 'elsewhere'], names, setFont);
    expect(page.getOperatorList).toHaveBeenCalledTimes(1);
    expect([...names]).toEqual([
      ['f1', 'Lato'],
      ['f2', 'Lato-Bold'],
      ['broken', ''],
      ['f3', ''],
    ]);
  });

  it('leaves the text of a page that cannot be drawn', async () => {
    const names: FontNames = new Map();
    const page = { ...pageWith({}), getOperatorList: () => Promise.reject(new Error('damaged')) };
    await expect(readFontNames(page, ['f1'], names, setFont)).resolves.toBeUndefined();
    expect(names.size).toBe(0);
  });
});

describe('inlineNodes', () => {
  const run = (text: string, look = ''): StyledRun => ({
    text,
    bold: look.includes('b'),
    italic: look.includes('i'),
    mono: look.includes('m'),
  });
  const markdown = (...runs: StyledRun[]) =>
    stringifyMarkdown({
      type: 'document',
      children: [{ type: 'paragraph', children: inlineNodes(runs, { links: true }) }],
    }).trim();

  it('joins neighbours that look alike, with the spaces between them', () => {
    expect(markdown(run('one ', 'b'), run(' '), run('two', 'b'), run(' three'))).toBe(
      '**one  two** three',
    );
  });

  it('keeps spaces outside a mark, and at the ends of a block out', () => {
    expect(markdown(run(' plain'), run(' bold ', 'b'), run('plain '))).toBe('plain **bold** plain');
  });

  it('nests one mark in the other', () => {
    expect(markdown(run('all '), run('bold ', 'b'), run('both', 'bi'), run(' end', 'b'))).toBe(
      'all **bold *both* end**',
    );
  });

  it('marks a comma or a dash only with the words beside it', () => {
    expect(markdown(run('a'), run(',', 'b'), run(' b'))).toBe('a, b');
    expect(markdown(run('a', 'b'), run(' — ', 'b'), run('b', 'b'))).toBe('**a — b**');
  });

  it('finds a link inside bold text, and none in code', () => {
    expect(markdown(run('see https://a.example/x', 'b'))).toBe('**see <https://a.example/x>**');
    expect(markdown(run('curl https://a.example', 'm'))).toBe('`curl https://a.example`');
  });
});
