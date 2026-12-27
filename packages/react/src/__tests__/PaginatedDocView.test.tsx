/**
 * Pagination interactions and host-content refresh regressions for PaginatedDocView.
 * Mock scroll geometry preserves browser navigation semantics in jsdom.
 */
import type { ReactNode } from 'react';
import { describe, expect, it, vi } from 'vitest';
import { fireEvent, render, waitFor } from '@testing-library/react';
import { PaginatedDocView } from '../PaginatedDocView.js';

function configureScroller(container: HTMLElement, scroller: HTMLElement): void {
  const pageNodes = Array.from(container.querySelectorAll<HTMLElement>('.squisq-paginated-page'));
  Object.defineProperty(scroller, 'clientWidth', { configurable: true, value: 100 });
  Object.defineProperty(scroller, 'scrollLeft', { configurable: true, writable: true, value: 0 });
  pageNodes.forEach((page, index) => {
    Object.defineProperty(page, 'offsetLeft', { configurable: true, value: index * 100 });
  });
  Object.defineProperty(scroller, 'scrollTo', {
    configurable: true,
    value: ({ left = 0 }: ScrollToOptions) => {
      scroller.scrollLeft = left;
      fireEvent.scroll(scroller);
    },
  });
}

describe('PaginatedDocView', () => {
  it('renders pages with accessible navigation and an indicator', async () => {
    const onPageChange = vi.fn();
    const { container, getByRole } = render(
      <PaginatedDocView
        pages={[
          { key: 'one', label: 'First', content: <p>First page</p> },
          { key: 'two', label: 'Second', content: <p>Second page</p> },
        ]}
        focusOnMount={false}
        onPageChange={onPageChange}
      />,
    );
    const scroller = getByRole('region', { name: 'Document pages' });
    configureScroller(container, scroller);

    expect(container.querySelectorAll('.squisq-paginated-page')).toHaveLength(2);
    expect(container.textContent).toContain('1 / 2');
    fireEvent.click(getByRole('button', { name: 'Next page' }));
    await waitFor(() => expect(container.textContent).toContain('2 / 2'));
    expect(onPageChange).toHaveBeenCalledWith(1);
  });

  it('supports arrow-key navigation', async () => {
    const { container, getByRole } = render(
      <PaginatedDocView
        pages={[
          { key: 'one', label: 'First', content: 'One' },
          { key: 'two', label: 'Second', content: 'Two' },
        ]}
        focusOnMount={false}
      />,
    );
    const scroller = getByRole('region');
    configureScroller(container, scroller);
    fireEvent.keyDown(scroller, { key: 'ArrowRight' });
    await waitFor(() => expect(container.textContent).toContain('2 / 2'));
    fireEvent.keyDown(scroller, { key: 'ArrowLeft' });
    await waitFor(() => expect(container.textContent).toContain('1 / 2'));
  });

  it('does not let an earlier smooth-scroll frame undo rapid navigation', async () => {
    const { container, getByRole } = render(
      <PaginatedDocView
        pages={[
          { key: 'one', label: 'First', content: 'One' },
          { key: 'two', label: 'Second', content: 'Two' },
          { key: 'three', label: 'Third', content: 'Three' },
        ]}
        focusOnMount={false}
      />,
    );
    const scroller = getByRole('region');
    const pageNodes = Array.from(container.querySelectorAll('.squisq-paginated-page'));
    Object.defineProperty(scroller, 'clientWidth', { configurable: true, value: 100 });
    Object.defineProperty(scroller, 'scrollLeft', { configurable: true, writable: true, value: 0 });
    Object.defineProperty(scroller, 'scrollTo', { configurable: true, value: vi.fn() });
    pageNodes.forEach((page, index) => {
      Object.defineProperty(page, 'offsetLeft', { configurable: true, value: index * 100 });
    });

    fireEvent.click(getByRole('button', { name: 'Next page' }));
    fireEvent.click(getByRole('button', { name: 'Next page' }));
    scroller.scrollLeft = 100;
    fireEvent.scroll(scroller);
    await new Promise((resolve) => requestAnimationFrame(resolve));
    expect(container.textContent).toContain('1 / 3');
    scroller.scrollLeft = 200;
    fireEvent.scroll(scroller);

    await waitFor(() => expect(container.textContent).toContain('3 / 3'));
  });
});

describe('PaginatedDocView keyboard', () => {
  const page = (key: string, content: ReactNode = key) => ({ key, label: key, content });

  it('takes focus once, when it mounts', () => {
    const view = (...keys: string[]) => (
      <>
        <input aria-label="Search" />
        <PaginatedDocView pages={keys.map((key) => page(key))} />
      </>
    );
    const { getByRole, rerender } = render(view('a'));
    expect(document.activeElement).toBe(getByRole('region'));
    getByRole('textbox').focus();
    rerender(view('a', 'b'));
    expect(document.activeElement).toBe(getByRole('textbox'));
  });

  it('leaves arrow keys to fields, players, handled events and shortcuts', async () => {
    const { container, getByRole, getByTestId } = render(
      <PaginatedDocView
        pages={[
          page(
            'one',
            <>
              <input />
              <video data-testid="video" />
              <button onKeyDown={(event) => event.preventDefault()}>Own keys</button>
            </>,
          ),
          page('two'),
        ]}
        focusOnMount={false}
      />,
    );
    const scroller = getByRole('region');
    configureScroller(container, scroller);
    const right = { key: 'ArrowRight' };
    expect(fireEvent.keyDown(getByRole('textbox'), right)).toBe(true);
    expect(fireEvent.keyDown(getByTestId('video'), right)).toBe(true);
    fireEvent.keyDown(getByRole('button', { name: 'Own keys' }), right);
    for (const modifier of ['altKey', 'ctrlKey', 'metaKey', 'shiftKey']) {
      expect(fireEvent.keyDown(scroller, { ...right, [modifier]: true })).toBe(true);
    }
    await new Promise((resolve) => requestAnimationFrame(resolve));
    expect(container.textContent).toContain('1 / 2');
    expect(fireEvent.keyDown(scroller, right)).toBe(false);
  });

  it('turns pages in a reader that a dialog holds, not from a dialog in a page', () => {
    const { container, getAllByRole, getByRole } = render(
      <div role="dialog" aria-modal="true">
        <PaginatedDocView
          pages={[page('one', <div role="dialog" tabIndex={-1} />), page('two')]}
          focusOnMount={false}
        />
      </div>,
    );
    const scroller = getByRole('region');
    configureScroller(container, scroller);
    const right = { key: 'ArrowRight' };
    expect(fireEvent.keyDown(getAllByRole('dialog')[1]!, right)).toBe(true);
    expect(fireEvent.keyDown(scroller, right)).toBe(false);
  });
});

describe('PaginatedDocView content refresh', () => {
  it('keeps the current page when a host refreshes content with the same page keys', async () => {
    const pages = [
      { key: 'one', label: 'First', content: 'One' },
      { key: 'two', label: 'Second', content: 'Two' },
    ];
    const { container, getByRole, rerender } = render(
      <PaginatedDocView pages={pages} focusOnMount={false} />,
    );
    const scroller = getByRole('region');
    configureScroller(container, scroller);
    fireEvent.click(getByRole('button', { name: 'Next page' }));
    await waitFor(() => expect(container.textContent).toContain('2 / 2'));

    rerender(
      <PaginatedDocView
        pages={pages.map((page) => ({ ...page, content: `${page.content} updated` }))}
        focusOnMount={false}
      />,
    );
    expect(container.textContent).toContain('Two updated');
    expect(container.textContent).toContain('2 / 2');
    expect(scroller.scrollLeft).toBe(100);

    // Async related/gallery pages can be inserted before the selected page.
    rerender(
      <PaginatedDocView
        pages={[{ key: 'late', label: 'Late page', content: 'Loaded later' }, ...pages]}
        focusOnMount={false}
      />,
    );
    expect(container.textContent).toContain('3 / 3');
    expect(scroller.scrollLeft).toBe(200);
  });
});

it('starts on a late-loading cover before the reader has navigated', () => {
  const title = { key: 'title', label: 'Title', content: 'Title' };
  const { container, getByRole, rerender } = render(
    <PaginatedDocView pages={[title]} focusOnMount={false} />,
  );
  const scroller = getByRole('region');
  configureScroller(container, scroller);
  rerender(
    <PaginatedDocView
      pages={[{ key: 'cover', label: 'Cover', content: 'Cover' }, title]}
      focusOnMount={false}
    />,
  );
  expect(container.textContent).toContain('1 / 2');
  expect(scroller.scrollLeft).toBe(0);
});
