import { describe, expect, it } from 'vitest';
import {
  extractContent,
  stripMarkdown,
  type ExtractionResult,
} from '../generate/contentExtractor.js';

const SAMPLE_TEXT = [
  'Mount Rainier is the largest volcano in the Cascades, standing at 14,411 feet.',
  'In July 1899, the mountain was designated a national park.',
  'The park sees roughly 2 million visitors each year.',
  '"The mountain was calling me," wrote John Muir after his 1888 expedition.',
  'Temperatures range from 20 degrees to 70 degrees depending on elevation.',
  'The park features hiking, camping, fishing, and climbing.',
  'Imagine standing above the clouds at sunrise!',
  'Paradise is a popular visitor area known for its wildflower meadows.',
  'Rainier is the most glaciated peak in the lower 48 states.',
].join(' ');

describe('extractContent', () => {
  let result: ExtractionResult;

  // Run extraction once for all tests
  it('extracts elements from sample text', () => {
    result = extractContent(SAMPLE_TEXT);
    expect(result.elements.length).toBeGreaterThan(0);
    expect(result.sourceLength).toBe(SAMPLE_TEXT.length);
  });

  it('finds stats', () => {
    const stats = result.elements.filter((e) => e.type === 'stat');
    expect(stats.map((s) => s.data)).toMatchObject([
      { value: '14,411 feet' },
      { value: '2 million' },
    ]);
  });

  it('finds dates', () => {
    const dates = result.elements.filter((e) => e.type === 'date');
    expect(dates.map((d) => d.data)).toMatchObject([{ date: 'July 1899' }]);
  });

  it('finds quotes', () => {
    const quotes = result.elements.filter((e) => e.type === 'quote');
    expect(quotes.length).toBeGreaterThan(0);
    const quoteData = quotes[0].data;
    if (quoteData.type === 'quote') {
      expect(quoteData.quote).toContain('mountain was calling me');
    }
  });

  it('respects minConfidence filter', () => {
    const strict = extractContent(SAMPLE_TEXT, { minConfidence: 0.9 });
    const loose = extractContent(SAMPLE_TEXT, { minConfidence: 0.1 });
    expect(strict.elements).toEqual([]);
    expect(loose.elements.length).toBeGreaterThan(0);
  });

  it('respects types filter', () => {
    const onlyStats = extractContent(SAMPLE_TEXT, { types: ['stat'] });
    for (const elem of onlyStats.elements) {
      expect(elem.type).toBe('stat');
    }
  });

  it('respects maxPerType', () => {
    const limited = extractContent(SAMPLE_TEXT, { maxPerType: 1 });
    const typeCounts = new Map<string, number>();
    for (const elem of limited.elements) {
      typeCounts.set(elem.type, (typeCounts.get(elem.type) ?? 0) + 1);
    }
    for (const count of typeCounts.values()) {
      expect(count).toBeLessThanOrEqual(1);
    }
  });

  it('deduplicates overlapping extractions', () => {
    // The first sentence also reads as a fact and a definition.
    const first = result.elements.filter((e) => e.sourcePosition === 0);
    expect(first.map((e) => e.type)).toEqual(['stat']);
  });

  it('returns correct stats counts', () => {
    expect(result.stats.totalCount).toBe(result.elements.length);
    expect(result.stats.statCount).toBe(result.elements.filter((e) => e.type === 'stat').length);
  });

  it('sorts elements by source position', () => {
    for (let i = 1; i < result.elements.length; i++) {
      expect(result.elements[i].sourcePosition).toBeGreaterThanOrEqual(
        result.elements[i - 1].sourcePosition,
      );
    }
  });
});

describe('extractContent — statistic descriptions', () => {
  it('keeps a mid-sentence statistic when removing it would damage the grammar', () => {
    const sentence =
      'The Barbuda Highlands, on the eastern side, reach a modest 125 feet at their highest point.';
    const result = extractContent(sentence, { types: ['stat'] });
    const stat = result.elements.find((element) => element.data.type === 'stat');

    expect(stat?.data).toMatchObject({
      type: 'stat',
      value: '125 feet',
      description: sentence,
    });
  });

  it('still removes a statistic introduced by a separable prepositional phrase', () => {
    const result = extractContent('From 10 feet, the lookout surveys the valley.', {
      types: ['stat'],
    });
    const stat = result.elements.find((element) => element.data.type === 'stat');

    expect(stat?.data).toMatchObject({
      type: 'stat',
      value: '10 feet',
      description: 'The lookout surveys the valley.',
    });
  });
});

describe('extractContent — values that need a digit', () => {
  it.each([
    'The dancers move their hands, feet and eyes in slow patterns across the stage.',
    'In ancient cultures, times were hard for everyone living there.',
    'The survey ended in 1990, miles of road were then closed to all traffic.',
  ])('finds no statistic in "%s"', (text) => {
    expect(extractContent(text, { types: ['stat'] }).elements).toEqual([]);
  });
});

describe('extractContent — dates', () => {
  const dateOf = (text: string) => extractContent(text, { types: ['date'] }).elements[0]?.data;

  it.each([
    [
      'In 1995, the museum opened its doors after a long campaign.',
      '1995',
      'The museum opened its doors after a long campaign.',
    ],
    [
      'From 1990 to 1995, the museum closed its doors every winter.',
      '1990 to 1995',
      'The museum closed its doors every winter.',
    ],
    [
      'Before 1995, the museum opened its doors only in summer.',
      'Before 1995',
      'Before 1995, the museum opened its doors only in summer.',
    ],
  ])('reads the date of "%s"', (text, date, description) => {
    expect(dateOf(text)).toMatchObject({ date, description });
  });

  it.each([
    ['The museum won a national design award in 1995 for its new wing.', 'celebratory'],
    ['She studied botany in 1910 and warmed to the software of nature.', 'neutral'],
    ['The mill was lost to fires in 1910 during the war.', 'somber'],
  ])('reads the mood of whole words in "%s"', (text, mood) => {
    expect(dateOf(text)).toMatchObject({ mood });
  });
});

describe('extractContent — quotes', () => {
  const quotesOf = (text: string): string[] =>
    extractContent(text, { types: ['quote'] }).elements.map((element) =>
      element.data.type === 'quote' ? element.data.quote : '',
    );

  it('does not read the text between two short quoted phrases as a quote', () => {
    expect(
      quotesOf('The "Old Mill" was built by settlers in the area and "New Mill" followed.'),
    ).toEqual([]);
    expect(
      quotesOf('The "Old Mill," built by settlers, was called "the oldest house in the valley".'),
    ).toEqual(['the oldest house in the valley']);
  });

  it("leaves out the sentence's comma inside the closing mark", () => {
    expect(
      quotesOf('"The mountain was calling me and I had to go," wrote John Muir that summer.'),
    ).toEqual(['The mountain was calling me and I had to go']);
  });
});

describe('extractContent — facts', () => {
  const factsOf = (text: string): string[] =>
    extractContent(text, { types: ['fact'] }).elements.map((element) => element.text);

  it('does not state a question as a fact', () => {
    expect(factsOf('Who built the first lighthouse at Cape Hatteras in Carolina?')).toEqual([]);
    expect(factsOf('Settlers built the first lighthouse at Cape Hatteras in Carolina.')).toEqual([
      'Settlers built the first lighthouse at Cape Hatteras in Carolina',
    ]);
  });

  it('needs a whole word of significance', () => {
    expect(factsOf('The monkeys commonly sleep through the hot afternoon.')).toEqual([]);
  });
});

describe('extractContent — currency statistics', () => {
  const values = (text: string): string[] =>
    extractContent(text, { types: ['stat'] }).elements.map((element) =>
      element.data.type === 'stat' ? element.data.value : '',
    );

  it('keeps the currency sign of an amount, with or without a magnitude', () => {
    expect(
      values('In December 2007 the company announced a $500 million plan to reopen the mine.'),
    ).toEqual(['$500 million']);
    expect(
      values('The assessor put the damage across the county at $85,444,052 that July.'),
    ).toEqual(['$85,444,052']);
    expect(
      values('Insurance claims for the fire came to more than $453.7 million in all.'),
    ).toEqual(['$453.7 million']);
    expect(values('The stadium was built for €1.2 billion before the tournament.')).toEqual([
      '€1.2 billion',
    ]);
    expect(values('The tower was first expected to cost US$400 million to complete.')).toEqual([
      'US$400 million',
    ]);
  });

  it('does not take the comma that follows an amount', () => {
    expect(values('It sold for $9,000, then changed hands twice more in a decade.')).toEqual([
      '$9,000',
    ]);
  });

  it('still finds plain magnitudes beside a currency amount', () => {
    expect(
      values('The canal cost $8 million to dig. Some 14 million tons of cargo pass each year.'),
    ).toEqual(['$8 million', '14 million']);
  });

  it('keeps the bigger figure of a sentence over an amount that only comes with it', () => {
    expect(
      values('The reserve covers 5 billion barrels, though the first lease sold for US$320,000.'),
    ).toEqual(['5 billion']);
  });

  it('does not make a slide of small change', () => {
    expect(values('Admission was £5 in its first season, and the bus cost another $2.')).toEqual(
      [],
    );
  });

  it('keeps "fewer than" on a percentage, as it keeps "less than"', () => {
    expect(values('Census figures put fewer than 5% of residents below the poverty line.')).toEqual(
      ['fewer than 5%'],
    );
  });
});

describe('extractContent — comparisons', () => {
  it('detects "from X to Y" comparisons', () => {
    const text = 'Temperatures range from 20 degrees to 70 degrees depending on altitude.';
    const result = extractContent(text, { types: ['comparison'] });
    expect(result.elements.map((e) => e.data)).toMatchObject([
      { left: { label: '20 degrees' }, right: { label: '70 degrees' } },
    ]);
  });

  it.each([
    [
      'The committee weighed the older wooden bridge versus the modern steel replacement span near the harbor.',
      'the older wooden bridge',
      'the modern steel replacement',
    ],
    [
      'Attendance climbed from the low hundreds to the tens of thousands across the decade.',
      'the low hundreds',
      'the tens of thousands',
    ],
    [
      'A ticket costs 13.5 dollars versus 24.2 dollars.',
      'A ticket costs 13.5 dollars',
      '24.2 dollars',
    ],
  ])('labels both sides of "%s" with whole words', (text, left, right) => {
    const result = extractContent(text, { types: ['comparison'] });
    expect(result.elements.map((e) => e.data)).toMatchObject([
      { left: { label: left }, right: { label: right } },
    ]);
  });

  it('reads past a long run of spaces quickly', () => {
    const text = `Choose tea versus coffee${' '.repeat(20_000)}and rest.`;
    const started = performance.now();
    const result = extractContent(text, { types: ['comparison'] });
    expect(performance.now() - started).toBeLessThan(1000);
    expect(result.elements.map((e) => e.data)).toMatchObject([
      { left: { label: 'Choose tea' }, right: { label: 'coffee' } },
    ]);
  });

  it('does not let a comparison capture cross a sentence boundary', () => {
    const text = 'The fare rose from ten cents to a dollar. Robertson paid it.';
    const result = extractContent(text, { types: ['comparison'] });
    expect(result.elements.map((e) => e.data)).toMatchObject([
      { left: { label: 'ten cents' }, right: { label: 'a dollar' } },
    ]);
  });

  it('rejects idiomatic "from X to X" non-comparisons', () => {
    // "from witness to witness", "from day to day" mean "it varied", not "A vs B".
    for (const text of [
      'The testimony varied from witness to witness across the trial.',
      'Conditions changed from day to day during the expedition.',
      'The practice was handed down from generation to generation.',
    ]) {
      const result = extractContent(text, { types: ['comparison'] });
      const comparisons = result.elements.filter((e) => e.data.type === 'comparison');
      expect(comparisons.length).toBe(0);
    }
  });
});

describe('extractContent — impact lines', () => {
  it('detects short punchy sentences', () => {
    const text =
      'Imagine standing above the clouds! Discover the hidden valley. The weather is variable.';
    const result = extractContent(text, { types: ['impactLine'] });
    expect(result.elements.map((e) => e.data)).toMatchObject([
      { text: 'Imagine standing above the clouds' },
      { text: 'Discover the hidden valley' },
    ]);
  });

  it('needs the opening verb itself, not a word that starts with it', () => {
    const text =
      'Experienced crews rebuilt it. Considerable rain fell here. Lookouts were posted nightly.';
    expect(extractContent(text, { types: ['impactLine'] }).elements).toEqual([]);
  });

  it('does not split sentences on abbreviations or initials', () => {
    // Regression: "…at George W. Tibbetts' store…" was split at "W." into the
    // fragment "They were met at George W" and shown as a standalone slide.
    const text =
      "They were met at George W. Tibbetts' store by a crowd of white and Native men " +
      'who intimidated them into turning back.';
    const result = extractContent(text, { types: ['impactLine', 'fact'] });
    for (const el of result.elements) {
      // No fragment should end on a bare single-letter initial.
      expect(el.text).not.toMatch(/\b[A-Z]$/);
    }
  });

  it('keeps initials-heavy name lists intact as one sentence', () => {
    const text =
      'A jury named M. DeWitt Rumsey, Joseph Day, and David Hughes among the killers. ' +
      'The verdict shocked the town.';
    const result = extractContent(text, { types: ['fact', 'impactLine'] });
    // The "M." initial must not spawn a "A jury named M" fragment.
    for (const el of result.elements) {
      expect(el.text).not.toMatch(/named M$/);
    }
  });
});

describe('extractContent — lists', () => {
  it.each([
    [
      'Activities including hiking, camping, fishing, and climbing are popular.',
      ['hiking', 'camping', 'fishing', 'climbing'],
    ],
    [
      'The park welcomes groups such as hikers, cyclists, and people who are new here.',
      ['hikers', 'cyclists', 'people who are new here'],
    ],
  ])('reads the items of "%s"', (text, items) => {
    const result = extractContent(text, { types: ['list'] });
    expect(result.elements.map((e) => e.data)).toMatchObject([{ items }]);
  });
});

describe('extractContent — definitions', () => {
  it.each([
    'There is a small museum near the harbor with old boats.',
    'This is the best place to watch the sunset from.',
    'Here is a list of the boats kept in the harbor.',
    'What is the best place to watch the sunset from?',
  ])('finds no term in "%s"', (text) => {
    expect(extractContent(text, { types: ['definition'] }).elements).toEqual([]);
  });

  it('detects "Term is a definition" patterns', () => {
    const text =
      'Paradise is a popular visitor area known for its wildflower meadows and scenic viewpoints.';
    const result = extractContent(text, { types: ['definition'] });
    expect(result.elements.length).toBeGreaterThan(0);
    const defData = result.elements[0].data;
    if (defData.type === 'definition') {
      expect(defData.term).toBe('Paradise');
    }
  });
});

describe('stripMarkdown', () => {
  it('removes headers', () => {
    expect(stripMarkdown('# Hello\n## World')).toBe('Hello\nWorld');
  });

  it('removes bold and italic', () => {
    expect(stripMarkdown('**bold** and *italic*')).toBe('bold and italic');
  });

  it('keeps underscores inside a word', () => {
    const text = 'Set max_page_size to 10 and use foo_bar_baz.';
    expect(stripMarkdown(text)).toBe(text);
    expect(stripMarkdown('_soft_ and __loud__')).toBe('soft and loud');
  });

  it('removes links, keeping text', () => {
    expect(stripMarkdown('[Click here](https://example.com)')).toBe('Click here');
  });

  it('removes images entirely', () => {
    expect(stripMarkdown('![alt text](image.png)')).toBe('');
  });

  it('removes code blocks', () => {
    expect(stripMarkdown('before\n```js\ncode\n```\nafter')).toBe('before\n\nafter');
  });

  it('removes blockquote markers', () => {
    expect(stripMarkdown('> quoted text')).toBe('quoted text');
  });

  it('collapses excess newlines', () => {
    expect(stripMarkdown('a\n\n\n\nb')).toBe('a\n\nb');
  });
});
