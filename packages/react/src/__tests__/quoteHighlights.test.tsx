import { useRef, useState } from 'react';
import { act, render, waitFor } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { parseMarkdown } from '@bendyline/squisq/markdown';
import { MarkdownRenderer } from '../MarkdownRenderer';
import { selectedQuote, shownText } from '../quotes/shownText';
import { useQuoteHighlights } from '../quotes/useQuoteHighlights';

function elementOf(html: string): HTMLElement {
  const element = document.createElement('div');
  element.innerHTML = html;
  document.body.append(element);
  return element;
}

/** Select from the first `from` to the end of the next `to`, as text nodes. */
function select(root: Element, from: string, to = from): Selection {
  const nodes: Text[] = [];
  const walker = document.createTreeWalker(root, NodeFilter.SHOW_TEXT);
  while (walker.nextNode()) nodes.push(walker.currentNode as Text);
  const first = nodes.find((node) => node.data.includes(from))!;
  const last = nodes.slice(nodes.indexOf(first)).find((node) => node.data.includes(to))!;
  const selection = document.getSelection()!;
  selection.setBaseAndExtent(
    first,
    first.data.indexOf(from),
    last,
    last.data.indexOf(to) + to.length,
  );
  return selection;
}

afterEach(() => {
  document.getSelection()?.removeAllRanges();
  document.body.replaceChildren();
});

describe('the text that an element shows', () => {
  it('divides paragraphs, lines and cells, and leaves controls out', () => {
    const root = elementOf(
      `<h2>Title</h2>
       <p>One <b>two</b> <i>three</i><br>four</p>
       <div class="frame"><pre>a\n  b</pre><button>Copy</button></div>
       <ul><li>x</li><li>y</li></ul>
       <table><tr><td>1</td><td>2</td></tr><tr><td>3</td></tr></table>`,
    );
    expect(shownText(root).text).toBe('Title\n\nOne two three\nfour\n\na\n  b\n\nx\ny\n\n1 2\n3');
  });

  it('finds the place of a range, across elements', () => {
    const shown = shownText(elementOf('<p>One <b>two</b> three</p><p>four</p>'));
    const start = shown.text.indexOf('two');
    const range = shown.rangeOf({ start, end: shown.text.indexOf('four') + 2 })!;
    expect(range.toString()).toBe('two threefo');
    expect(shown.rangeOf({ start: 3, end: 3 })).toBeNull();
  });
});

describe('the passage that is selected', () => {
  it('has whole words, and enough of them to be found again', () => {
    const root = elementOf('<p>The old <b>lamp</b> is bright.</p><p>The new lamp is dim.</p>');
    expect(selectedQuote(root, select(root, 'righ'))).toBe('bright');
    expect(selectedQuote(root, select(root, 'dim', 'dim'))).toBe('dim');
    expect(selectedQuote(root, select(root, 'new l'))).toBe('new lamp');
    expect(selectedQuote(root, select(root, 'lamp'))).toBe('old lamp is');
    expect(selectedQuote(root, select(root, 'bright', 'The new'))).toBe('bright.\n\nThe new');
  });

  it('ends where the element does, and is nothing outside it', () => {
    const before = elementOf('<p>Before it.</p>');
    const root = elementOf('<p>Inside.</p>');
    const after = elementOf('<p>After it.</p>');
    const selection = document.getSelection()!;
    selection.setBaseAndExtent(before.firstChild!, 0, after.firstChild!, 0);
    expect(selectedQuote(root, selection)).toBe('Inside.');
    expect(selectedQuote(root, select(after, 'After'))).toBeNull();
    selection.removeAllRanges();
    expect(selectedQuote(root)).toBeNull();
  });
});

describe('useQuoteHighlights', () => {
  const highlights = new Map<string, Set<Range>>();
  const painted = (name = 'squisq-quote') =>
    [...(highlights.get(name) ?? [])].map((range) => range.toString());

  beforeEach(() => {
    highlights.clear();
    vi.stubGlobal('Highlight', class extends Set<Range> {});
    vi.stubGlobal('CSS', { highlights });
  });
  afterEach(() => vi.unstubAllGlobals());

  let places: readonly (Range | null)[] = [];
  let renders = 0;
  function Marked({ source, quotes, name }: { source: string; quotes: string[]; name?: string }) {
    const root = useRef<HTMLDivElement>(null);
    places = useQuoteHighlights(root, quotes, name ? { name } : {});
    renders += 1;
    return (
      <div ref={root}>
        <MarkdownRenderer nodes={parseMarkdown(source).children} />
      </div>
    );
  }
  const SOURCE = 'A lamp **should be** no [brighter](https://a.example).\n\nEasy to turn off.';

  it('paints each quote it finds, and changes nothing in the page', () => {
    const plain = render(<MarkdownRenderer nodes={parseMarkdown(SOURCE).children} />);
    const { container, unmount } = render(
      <Marked source={SOURCE} quotes={['lamp should be no brighter', 'a chair', 'off.']} />,
    );
    expect(painted()).toEqual(['lamp should be no brighter', 'off.']);
    expect(places.map((place) => place?.toString())).toEqual([
      'lamp should be no brighter',
      undefined,
      'off.',
    ]);
    expect(container.firstElementChild!.innerHTML).toBe(plain.container.innerHTML);
    unmount();
    expect(highlights.size).toBe(0);
  });

  it('follows the quotes and the text', async () => {
    const { rerender, container } = render(<Marked source={SOURCE} quotes={['lamp']} />);
    rerender(<Marked source={SOURCE} quotes={['Easy']} />);
    expect(painted()).toEqual(['Easy']);
    rerender(<Marked source="Not easy.\n\nEasy now." quotes={['Easy']} />);
    await waitFor(() => expect(painted()).toEqual(['Easy']));
    act(() => container.querySelector('p')!.append(' Easy.'));
    await waitFor(() => expect(painted()).toEqual([]));
    rerender(<Marked source={SOURCE} quotes={[]} />);
    expect(highlights.size).toBe(0);
  });

  it('settles, and shares a name between elements', async () => {
    const both = (
      <>
        <Marked source="One." quotes={['One']} />
        <Marked source="Two." quotes={['Two']} />
        <Marked source="Three." quotes={['Three']} name="other" />
      </>
    );
    const { rerender } = render(both);
    expect(painted().sort()).toEqual(['One', 'Two']);
    expect(painted('other')).toEqual(['Three']);
    renders = 0;
    rerender(both);
    await act(async () => {
      await new Promise((done) => setTimeout(done, 20));
    });
    expect(renders).toBeLessThanOrEqual(3);
  });

  it('still says where the quotes are without the highlight API', () => {
    vi.stubGlobal('CSS', {});
    render(<Marked source={SOURCE} quotes={['lamp']} />);
    expect(places[0]?.toString()).toBe('lamp');
  });

  it('marks a quote that somebody adds', () => {
    let add = (_: string) => {};
    function Growing() {
      const [quotes, setQuotes] = useState<string[]>([]);
      add = (quote) => setQuotes((before) => [...before, quote]);
      return <Marked source={SOURCE} quotes={quotes} />;
    }
    render(<Growing />);
    expect(painted()).toEqual([]);
    act(() => add('Easy to turn'));
    expect(painted()).toEqual(['Easy to turn']);
  });
});
