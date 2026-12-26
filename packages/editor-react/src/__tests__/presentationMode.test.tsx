import { useRef } from 'react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { act, cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { EditorProvider } from '../EditorContext';
import { parseMarkdown } from '@bendyline/squisq/markdown';
import {
  PresentationModeControl,
  PresentationModeProvider,
  presentationTitle,
} from '../presentation/PresentationMode';
import { PreviewSettingsProvider } from '../PreviewControls';
import { fakePopup } from './fakePopup';

function Harness({
  allowWindow,
  allowFullscreen,
}: {
  allowWindow?: boolean;
  allowFullscreen?: boolean;
} = {}) {
  const rootRef = useRef<HTMLDivElement>(null);
  return (
    <div ref={rootRef} data-testid="shell">
      <PreviewSettingsProvider doc={null}>
        <PresentationModeProvider
          rootRef={rootRef}
          allowWindow={allowWindow}
          allowFullscreen={allowFullscreen}
        >
          <PresentationModeControl />
          <div data-testid="content">Preview</div>
        </PresentationModeProvider>
      </PreviewSettingsProvider>
    </div>
  );
}

function renderHarness(
  props?: { allowWindow?: boolean; allowFullscreen?: boolean },
  markdown = '# Presentation',
) {
  return render(
    <EditorProvider initialMarkdown={markdown} initialView="preview">
      <Harness {...props} />
    </EditorProvider>,
  );
}

afterEach(() => {
  cleanup();
  vi.restoreAllMocks();
});

describe('PresentationModeControl', () => {
  it('omits presentation destinations disabled by the host', () => {
    renderHarness({ allowWindow: false, allowFullscreen: false });

    expect(screen.getByRole('button', { name: 'Present: Fill canvas' })).toBeTruthy();
    expect(screen.queryByRole('button', { name: 'Presentation options' })).toBeNull();
    expect(screen.queryByText('New window')).toBeNull();
    expect(screen.queryByText('Full screen')).toBeNull();
  });

  it('chooses the destination from an accessible radio menu and presents there', () => {
    const open = vi.spyOn(window, 'open').mockReturnValue(null);
    renderHarness();

    expect(screen.getByRole('button', { name: 'Present: Fill canvas' })).toBeTruthy();
    fireEvent.click(screen.getByRole('button', { name: 'Presentation options' }));

    const menu = screen.getByRole('menu', { name: 'Presentation options' });
    const items = within(menu).getAllByRole('menuitemradio');
    expect(items.map((item) => item.textContent)).toEqual([
      'Fill canvasUse the entire app canvas.',
      'New windowOpen an audience view synced to this one.',
      'Full screenFull screen is unavailable.',
    ]);
    expect(items[0].getAttribute('aria-checked')).toBe('true');
    expect(items.map((item) => item.tabIndex)).toEqual([0, -1, -1]);

    fireEvent.keyDown(items[0], { key: 'ArrowDown' });
    expect(document.activeElement).toBe(items[1]);
    const tabEvent = new KeyboardEvent('keydown', {
      key: 'Tab',
      bubbles: true,
      cancelable: true,
    });
    fireEvent(items[1], tabEvent);
    expect(tabEvent.defaultPrevented).toBe(true);
    expect(screen.queryByRole('menu', { name: 'Presentation options' })).toBeNull();
    expect(document.activeElement).toBe(
      screen.getByRole('button', { name: 'Presentation options' }),
    );

    fireEvent.click(screen.getByRole('button', { name: 'Presentation options' }));
    const reopenedMenu = screen.getByRole('menu', { name: 'Presentation options' });

    fireEvent.click(within(reopenedMenu).getByRole('menuitemradio', { name: /New window/ }));
    // Choosing a destination presents there at once (here the pop-up is
    // blocked) and keeps it as the launch button's destination.
    expect(open).toHaveBeenCalledOnce();
    expect(screen.getByRole('button', { name: 'Present: New window' })).toBeTruthy();
    expect(screen.queryByRole('menu', { name: 'Presentation options' })).toBeNull();
  });

  it('opens the menu above its button when there is no room below', () => {
    // The button sits at the bottom of the window, as under toolbarPosition="bottom".
    const buttonTop = window.innerHeight - 40;
    vi.spyOn(HTMLElement.prototype, 'getBoundingClientRect').mockReturnValue(
      new DOMRect(400, buttonTop, 30, 30),
    );
    vi.spyOn(HTMLElement.prototype, 'scrollHeight', 'get').mockReturnValue(170);
    renderHarness();
    fireEvent.click(screen.getByRole('button', { name: 'Presentation options' }));
    const { top, maxHeight } = screen.getByRole('menu', { name: 'Presentation options' }).style;
    expect(parseFloat(top) + parseFloat(maxHeight)).toBeLessThanOrEqual(buttonTop);
  });

  it('keeps the keyboard position in the menu when the page scrolls or resizes', () => {
    renderHarness();
    fireEvent.click(screen.getByRole('button', { name: 'Presentation options' }));
    const items = screen.getAllByRole('menuitemradio');
    expect(document.activeElement).toBe(items[0]);
    fireEvent.keyDown(items[0], { key: 'ArrowDown' });
    fireEvent.scroll(document.body);
    fireEvent(window, new Event('resize'));
    expect(document.activeElement).toBe(items[1]);
  });

  it('leaves an Escape to the menu that used it', () => {
    renderHarness();
    fireEvent.click(screen.getByRole('button', { name: 'Present: Fill canvas' }));
    const shell = screen.getByTestId('shell');
    const closePicker = (event: KeyboardEvent) => event.preventDefault();
    document.addEventListener('keydown', closePicker, { once: true });

    fireEvent.keyDown(document.body, { key: 'Escape' });
    expect(shell.getAttribute('data-presentation-mode')).toBe('control');
    fireEvent.keyDown(document.body, { key: 'Escape' });
    expect(shell.getAttribute('data-presentation-mode')).toBeNull();
  });

  it('presents in the canvas as soon as Fill canvas is chosen', () => {
    vi.spyOn(window, 'open').mockReturnValue(null);
    renderHarness();
    const shell = screen.getByTestId('shell');

    fireEvent.click(screen.getByRole('button', { name: 'Presentation options' }));
    fireEvent.click(screen.getByRole('menuitemradio', { name: /New window/ }));
    fireEvent.click(screen.getByRole('button', { name: 'Presentation options' }));
    fireEvent.click(screen.getByRole('menuitemradio', { name: /Fill canvas/ }));

    expect(shell.getAttribute('data-presentation-mode')).toBe('control');
    expect(screen.getByRole('button', { name: 'Exit presentation mode' })).toBeTruthy();
  });

  it('fills the host canvas and exits on Escape', async () => {
    renderHarness();
    const shell = screen.getByTestId('shell');
    const launchButton = screen.getByRole('button', { name: 'Present: Fill canvas' });

    launchButton.focus();
    fireEvent.click(launchButton);
    expect(shell.getAttribute('data-presentation-mode')).toBe('control');
    const exitButton = screen.getByRole('button', { name: 'Exit presentation mode' });
    expect(document.activeElement).toBe(exitButton);

    fireEvent.keyDown(document, { key: 'Escape' });
    await waitFor(() => expect(shell.hasAttribute('data-presentation-mode')).toBe(false));
    expect(screen.getByRole('button', { name: 'Present: Fill canvas' })).toBeTruthy();
    expect(document.activeElement).toBe(launchButton);
  });

  it('tracks native fullscreen exit from the browser', async () => {
    const originalRequest = Object.getOwnPropertyDescriptor(
      HTMLElement.prototype,
      'requestFullscreen',
    );
    const originalExit = Object.getOwnPropertyDescriptor(document, 'exitFullscreen');
    const originalElement = Object.getOwnPropertyDescriptor(document, 'fullscreenElement');
    let fullscreenElement: Element | null = null;
    const requestFullscreen = vi.fn(() => Promise.resolve());
    Object.defineProperty(HTMLElement.prototype, 'requestFullscreen', {
      configurable: true,
      value: requestFullscreen,
    });
    Object.defineProperty(document, 'exitFullscreen', {
      configurable: true,
      value: vi.fn(async () => {
        fullscreenElement = null;
      }),
    });
    Object.defineProperty(document, 'fullscreenElement', {
      configurable: true,
      get: () => fullscreenElement,
    });

    try {
      renderHarness();
      fireEvent.click(screen.getByRole('button', { name: 'Presentation options' }));
      fireEvent.click(
        screen.getByRole('menuitemradio', { name: /Full screen.*Use the entire OS screen/ }),
      );

      const shell = screen.getByTestId('shell');
      await waitFor(() => expect(requestFullscreen).toHaveBeenCalledWith({ navigationUI: 'hide' }));
      await waitFor(() => expect(shell.getAttribute('data-presentation-mode')).toBe('fullscreen'));
      expect(screen.getByRole('button', { name: 'Exit presentation mode' })).toBeTruthy();

      fullscreenElement = null;
      fireEvent(document, new Event('fullscreenchange'));
      await waitFor(() => expect(shell.hasAttribute('data-presentation-mode')).toBe(false));
    } finally {
      if (originalRequest) {
        Object.defineProperty(HTMLElement.prototype, 'requestFullscreen', originalRequest);
      } else {
        Reflect.deleteProperty(HTMLElement.prototype, 'requestFullscreen');
      }
      if (originalExit) Object.defineProperty(document, 'exitFullscreen', originalExit);
      else Reflect.deleteProperty(document, 'exitFullscreen');
      if (originalElement) Object.defineProperty(document, 'fullscreenElement', originalElement);
      else Reflect.deleteProperty(document, 'fullscreenElement');
    }
  });

  it('ends fullscreen presentation when the host releases the element after the await', async () => {
    const originalRequest = Object.getOwnPropertyDescriptor(
      HTMLElement.prototype,
      'requestFullscreen',
    );
    const originalExit = Object.getOwnPropertyDescriptor(document, 'exitFullscreen');
    const originalElement = Object.getOwnPropertyDescriptor(document, 'fullscreenElement');
    let fullscreenElement: Element | null = null;
    let requestedRoot: Element | null = null;
    Object.defineProperty(HTMLElement.prototype, 'requestFullscreen', {
      configurable: true,
      value: vi.fn(async () => {
        fullscreenElement = requestedRoot;
      }),
    });
    // Electron on macOS resolves `exitFullscreen()` roughly half a second
    // before the native transition releases the element.
    Object.defineProperty(document, 'exitFullscreen', {
      configurable: true,
      value: vi.fn(async () => undefined),
    });
    Object.defineProperty(document, 'fullscreenElement', {
      configurable: true,
      get: () => fullscreenElement,
    });

    try {
      renderHarness();
      requestedRoot = screen.getByTestId('shell');
      fireEvent.click(screen.getByRole('button', { name: 'Presentation options' }));
      fireEvent.click(screen.getByRole('menuitemradio', { name: /Full screen/ }));
      await waitFor(() =>
        expect(screen.getByTestId('shell').getAttribute('data-presentation-mode')).toBe(
          'fullscreen',
        ),
      );

      fireEvent.click(screen.getByRole('button', { name: 'Exit presentation mode' }));
      // Let the continuation of `await exitFullscreen()` run while the element
      // is still held. That is the exact moment a synchronous re-check
      // mistakes an exit that is merely still animating for a failed one.
      await act(async () => {
        await new Promise((resolve) => setTimeout(resolve, 0));
      });
      expect(screen.queryByRole('alert')).toBeNull();
      expect(screen.getByTestId('shell').getAttribute('data-presentation-mode')).toBe('fullscreen');

      fullscreenElement = null;
      fireEvent(document, new Event('fullscreenchange'));
      await waitFor(() =>
        expect(screen.getByTestId('shell').hasAttribute('data-presentation-mode')).toBe(false),
      );
      expect(screen.queryByRole('alert')).toBeNull();
    } finally {
      if (originalRequest) {
        Object.defineProperty(HTMLElement.prototype, 'requestFullscreen', originalRequest);
      } else {
        Reflect.deleteProperty(HTMLElement.prototype, 'requestFullscreen');
      }
      if (originalExit) Object.defineProperty(document, 'exitFullscreen', originalExit);
      else Reflect.deleteProperty(document, 'exitFullscreen');
      if (originalElement) Object.defineProperty(document, 'fullscreenElement', originalElement);
      else Reflect.deleteProperty(document, 'fullscreenElement');
    }
  });

  it('keeps fullscreen presentation active when browser exit is rejected', async () => {
    const originalRequest = Object.getOwnPropertyDescriptor(
      HTMLElement.prototype,
      'requestFullscreen',
    );
    const originalExit = Object.getOwnPropertyDescriptor(document, 'exitFullscreen');
    const originalElement = Object.getOwnPropertyDescriptor(document, 'fullscreenElement');
    let fullscreenElement: Element | null = null;
    let requestedRoot: Element | null = null;
    Object.defineProperty(HTMLElement.prototype, 'requestFullscreen', {
      configurable: true,
      value: vi.fn(async () => {
        fullscreenElement = requestedRoot;
      }),
    });
    Object.defineProperty(document, 'exitFullscreen', {
      configurable: true,
      value: vi.fn(async () => {
        throw new Error('exit denied');
      }),
    });
    Object.defineProperty(document, 'fullscreenElement', {
      configurable: true,
      get: () => fullscreenElement,
    });

    try {
      renderHarness();
      requestedRoot = screen.getByTestId('shell');
      fireEvent.click(screen.getByRole('button', { name: 'Presentation options' }));
      fireEvent.click(screen.getByRole('menuitemradio', { name: /Full screen/ }));
      await waitFor(() =>
        expect(screen.getByTestId('shell').getAttribute('data-presentation-mode')).toBe(
          'fullscreen',
        ),
      );

      fireEvent.click(screen.getByRole('button', { name: 'Stop presentation' }));
      await waitFor(() =>
        expect(screen.getByRole('alert').textContent).toContain('Could not exit full screen'),
      );
      expect(screen.getByTestId('shell').getAttribute('data-presentation-mode')).toBe('fullscreen');

      fullscreenElement = null;
      fireEvent(document, new Event('fullscreenchange'));
    } finally {
      if (originalRequest) {
        Object.defineProperty(HTMLElement.prototype, 'requestFullscreen', originalRequest);
      } else {
        Reflect.deleteProperty(HTMLElement.prototype, 'requestFullscreen');
      }
      if (originalExit) Object.defineProperty(document, 'exitFullscreen', originalExit);
      else Reflect.deleteProperty(document, 'exitFullscreen');
      if (originalElement) Object.defineProperty(document, 'fullscreenElement', originalElement);
      else Reflect.deleteProperty(document, 'fullscreenElement');
    }
  });

  it('opens a same-origin audience window and cleans up when it closes', async () => {
    const popupDocument = document.implementation.createHTMLDocument('');
    const { popup, popupEvents } = fakePopup(popupDocument);
    vi.spyOn(window, 'open').mockReturnValue(popup);

    renderHarness(undefined, '# Quarterly review\n\nNumbers.');
    fireEvent.click(screen.getByRole('button', { name: 'Presentation options' }));
    fireEvent.click(screen.getByRole('menuitemradio', { name: /New window/ }));

    const shell = screen.getByTestId('shell');
    await waitFor(() => expect(shell.getAttribute('data-presentation-mode')).toBe('window'));
    // The window carries the document's title, never the engine's name.
    expect(popupDocument.title).toBe('Quarterly review - Presentation');
    const popupRoot = popupDocument.querySelector<HTMLElement>('#squisq-presentation-root');
    expect(popupRoot).toBeTruthy();
    expect(popupRoot?.classList.contains('squisq-editor-shell')).toBe(true);
    expect(popupRoot?.dataset.theme).toBe('light');
    expect(popupRoot?.style.getPropertyValue('--squisq-presentation-bg')).toMatch(/^#/);
    const popupExit = popupDocument.querySelector<HTMLElement>(
      '[aria-label="Exit presentation mode"]',
    );
    expect(popupExit?.getAttribute('data-theme')).toBe('light');
    expect(popupExit?.style.getPropertyValue('--squisq-presentation-control-bg')).toMatch(/^#/);
    expect(popupExit?.style.getPropertyValue('--squisq-presentation-control-text')).toMatch(/^#/);

    // Re-selecting the checked destination only closes the menu; it must not
    // tear down the active audience window.
    fireEvent.click(screen.getByRole('button', { name: 'Presentation options' }));
    fireEvent.click(screen.getByRole('menuitemradio', { name: /New window/ }));
    expect(shell.getAttribute('data-presentation-mode')).toBe('window');
    expect(popup.close).not.toHaveBeenCalled();

    popupEvents.dispatchEvent(new Event('pagehide'));
    await waitFor(() => expect(shell.hasAttribute('data-presentation-mode')).toBe(false));
  });

  it('keeps print-only and disabled stylesheets out of the audience window', async () => {
    const popupDocument = document.implementation.createHTMLDocument('');
    vi.spyOn(window, 'open').mockReturnValue(fakePopup(popupDocument).popup);
    const print = { media: { mediaText: 'print' }, disabled: false };
    vi.spyOn(document, 'styleSheets', 'get').mockReturnValue([
      { ...print, href: 'https://host.example/print.css' },
      { ...print, href: null, cssRules: [{ cssText: 'p { display: none; }' }] },
      { ...print, href: 'https://host.example/off.css', disabled: true },
    ] as unknown as StyleSheetList);
    renderHarness();
    fireEvent.click(screen.getByRole('button', { name: 'Presentation options' }));
    fireEvent.click(screen.getByRole('menuitemradio', { name: /New window/ }));

    const copied = Array.from(popupDocument.head.querySelectorAll('link, style'));
    expect(copied.map((element) => [element.tagName, element.getAttribute('media')])).toEqual([
      ['LINK', 'print'],
      ['STYLE', 'print'],
      ['STYLE', null], // the presentation's own rules
    ]);
  });

  it('reports a blocked audience window without entering presentation', async () => {
    vi.spyOn(window, 'open').mockReturnValue(null);
    renderHarness();
    fireEvent.click(screen.getByRole('button', { name: 'Presentation options' }));
    fireEvent.click(screen.getByRole('menuitemradio', { name: /New window/ }));

    await waitFor(() =>
      expect(screen.getByRole('alert').textContent).toContain('presentation window was blocked'),
    );
    expect(screen.getByTestId('shell').hasAttribute('data-presentation-mode')).toBe(false);
  });

  it('cleans up when popup initialization fails after the portal is prepared', async () => {
    const popupDocument = document.implementation.createHTMLDocument('');
    const { popup } = fakePopup(popupDocument);
    vi.mocked(popup.focus).mockImplementation(() => {
      throw new Error('focus failed');
    });
    vi.spyOn(window, 'open').mockReturnValue(popup);

    renderHarness();
    fireEvent.click(screen.getByRole('button', { name: 'Presentation options' }));
    fireEvent.click(screen.getByRole('menuitemradio', { name: /New window/ }));

    await waitFor(() =>
      expect(screen.getByRole('alert').textContent).toContain('presentation window was blocked'),
    );
    expect(screen.getByTestId('shell').hasAttribute('data-presentation-mode')).toBe(false);
    expect(popup.close).toHaveBeenCalledOnce();
    expect(popupDocument.querySelector('[aria-label="Exit presentation mode"]')).toBeNull();
  });
});

describe('presentationTitle', () => {
  it('prefers the frontmatter title, then the top heading', () => {
    expect(presentationTitle(parseMarkdown('---\ntitle: Board deck\n---\n\n# Agenda'))).toBe(
      'Board deck - Presentation',
    );
    expect(presentationTitle(parseMarkdown('## Intro\n\n# Launch plan'))).toBe(
      'Launch plan - Presentation',
    );
  });

  it('falls back to a plain name without the engine brand', () => {
    expect(presentationTitle(parseMarkdown('Just prose.'))).toBe('Presentation');
    expect(presentationTitle(null)).toBe('Presentation');
  });
});
