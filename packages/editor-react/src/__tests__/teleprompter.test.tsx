import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import {
  act,
  cleanup,
  fireEvent,
  render,
  renderHook,
  screen,
  within,
} from '@testing-library/react';
import { parseMarkdown } from '@bendyline/squisq/markdown';
import { markdownToDoc } from '@bendyline/squisq/doc';
import { buildNarrationScript } from '@bendyline/squisq/narration';
import { DEFAULT_THEME } from '@bendyline/squisq/schemas';
import { TeleprompterView } from '../teleprompter/TeleprompterView';
import { TeleprompterSurface } from '../teleprompter/TeleprompterSurface';
import { stepScroll, targetOffsetFor, type TokenLineMap } from '../teleprompter/scrollModel';
import { drawPrompterFrame, type CanvasPrompterFrame } from '../teleprompter/canvasRenderer';
import { useFloatingWindow } from '../teleprompter/useFloatingWindow';
import { createFloatingWindowManager, detectFloatTiers } from '../teleprompter/floatingWindow';
import { PCM_WORKLET_SOURCE, PCM_WORKLET_NAME } from '../teleprompter/pcmWorklet';
import { useTeleprompter, vadConfigForSensitivity } from '../teleprompter/useTeleprompter';
import { DEFAULT_TELEPROMPTER_PREFS, normalizeTeleprompterPrefs } from '../teleprompter/types';
import { fakeDevice } from './fakeMediaRecorder';
import { fakePopup } from './fakePopup';

const MD = `# First Section

One two three four five six seven eight.

## Second Section

Nine ten eleven twelve.
`;

afterEach(() => {
  cleanup();
  // Prefs persist to localStorage; keep tests order-independent.
  window.localStorage.removeItem('squisq:teleprompter-prefs');
});

describe('scrollModel', () => {
  const lines: TokenLineMap = {
    tokenTops: [0, 0, 0, 60, 60, 120, 120, 180],
    tokenHeights: [60, 60, 60, 60, 60, 60, 60, 60],
  };

  it('places the active line at the eye-line', () => {
    // Token 5 sits at top 120; eye-line = 35% of 600 = 210 → offset keeps it clamped ≥ 0.
    expect(targetOffsetFor(5, lines, 600)).toBe(0);
    // Smaller viewport pushes real scrolling: 120 + 30 − 0.35×200 = 80.
    expect(targetOffsetFor(5, lines, 200)).toBe(80);
    // Fractional positions interpolate between token tops.
    expect(targetOffsetFor(4.5, lines, 200)).toBe(60 + 30 + 30 - 70);
  });

  it('clamps to non-negative offsets and empty maps', () => {
    expect(targetOffsetFor(0, lines, 600)).toBe(0);
    expect(targetOffsetFor(3, { tokenTops: [], tokenHeights: [] }, 600)).toBe(0);
  });

  it('stepScroll approaches the target and respects the speed clamp', () => {
    // A huge jump advances by at most maxPxPerSec × dt.
    expect(stepScroll(0, 100000, 16, 2600)).toBeCloseTo(2600 * 0.016, 5);
    // Small distances converge and snap exactly.
    let offset = 0;
    for (let i = 0; i < 120; i++) offset = stepScroll(offset, 300, 16);
    expect(offset).toBe(300);
    // No time → no movement.
    expect(stepScroll(50, 300, 0)).toBe(50);
  });
});

describe('drawPrompterFrame', () => {
  /** The state of a 2D context that these tests read, 10px to a letter. */
  class FakeContext {
    private state = { fill: '#000000', alpha: 1, mirrored: false };
    private saved: (typeof this.state)[] = [];
    texts: { text: string; y: number; mirrored: boolean }[] = [];
    fills: { fill: string; alpha: number }[] = [];
    font = '';
    textAlign = '';
    textBaseline = '';
    set fillStyle(color: string) {
      // As a canvas does: an invalid color changes nothing.
      if (/^#(?:[\da-f]{3,4}|[\da-f]{6}|[\da-f]{8})$/i.test(color)) this.state.fill = color;
    }
    set globalAlpha(alpha: number) {
      this.state.alpha = alpha;
    }
    save() {
      this.saved.push({ ...this.state });
    }
    restore() {
      this.state = this.saved.pop()!;
    }
    scale(x: number) {
      if (x < 0) this.state.mirrored = !this.state.mirrored;
    }
    translate() {}
    beginPath() {}
    moveTo() {}
    lineTo() {}
    closePath() {}
    fill() {}
    measureText(text: string) {
      return { width: text.length * 10 };
    }
    fillText(text: string, _x: number, y: number) {
      this.texts.push({ text, y, mirrored: this.state.mirrored });
    }
    fillRect() {
      this.fills.push({ fill: this.state.fill, alpha: this.state.alpha });
    }
  }

  function drawFrame(
    markdown: string,
    { width = 84, ...frame }: Partial<CanvasPrompterFrame> & { width?: number } = {},
  ): FakeContext {
    const context = new FakeContext();
    const canvas = { width, height: 300, getContext: () => context };
    drawPrompterFrame(canvas as unknown as HTMLCanvasElement, {
      script: buildNarrationScript(markdownToDoc(parseMarkdown(markdown))),
      wordPos: 0,
      fontSizePx: 40,
      mirrored: false,
      colors: { bg: '#fff', text: '#000', accent: '#f00' },
      countdownRemaining: null,
      recording: false,
      ...frame,
    });
    return context;
  }

  it('wraps every script by its own words', () => {
    const lines = (markdown: string) => {
      const { texts } = drawFrame(markdown, { width: 170 });
      const rows = new Map<number, string[]>();
      for (const { text, y } of texts) rows.set(y, [...(rows.get(y) ?? []), text]);
      return [...rows.values()].map((words) => words.join(' '));
    };
    // The same words and length, in another order.
    expect(lines('elephantine\n\nbb cc dd\n')).toEqual(['elephantine', 'bb cc dd']);
    expect(lines('bb cc dd\n\nelephantine\n')).toEqual(['bb cc dd', 'elephantine']);
  });

  it('flips the countdown with the text in mirror mode', () => {
    const { texts } = drawFrame('one two', { mirrored: true, countdownRemaining: 3 });
    expect(texts.map(({ text, mirrored }) => [text, mirrored])).toEqual([
      ['one', true],
      ['two', true],
      ['3', true],
    ]);
  });

  it('lets the script show through the countdown with any background color', () => {
    const { fills } = drawFrame('one two', { countdownRemaining: 3 });
    expect(fills).toEqual([
      { fill: '#fff', alpha: 1 },
      { fill: '#fff', alpha: 0.8 },
    ]);
  });

  it('holds the text still along a line and glides only to a word on the next one', () => {
    // Room for two of the four words: "one two" / "six ten".
    const topOfFirstLine = (wordPos: number) =>
      drawFrame('one two six ten\n', { wordPos }).texts.find(({ text }) => text === 'one')!.y;

    const start = topOfFirstLine(0);
    expect(topOfFirstLine(0.9)).toBe(start);
    expect(topOfFirstLine(1)).toBe(start);
    const nextLine = topOfFirstLine(2);
    expect(nextLine).toBeLessThan(start);
    expect(topOfFirstLine(1.5)).toBeCloseTo((start + nextLine) / 2);
    expect(topOfFirstLine(3.9)).toBe(nextLine);
  });
});

describe('TeleprompterSurface scroll', () => {
  const script = buildNarrationScript(markdownToDoc(parseMarkdown(MD)));
  const active = 6;
  let lineHeight: number;
  let frames: FrameRequestCallback[];
  let observed: Element[];
  let relayout: () => void;

  /** Let the scroll settle, or run just the next frame. */
  const runFrames = (count: number, from: number) => {
    for (let i = 0; i < count; i++) frames.splice(0).forEach((frame) => frame(from + i * 250));
  };
  const surface = (fontSizePx: number) => (
    <TeleprompterSurface
      script={script}
      wordPos={active}
      fontSizePx={fontSizePx}
      mirrored={false}
      lineGuide={false}
      countdownRemaining={null}
      recordingIndicator={false}
      theme={DEFAULT_THEME}
    />
  );
  const offset = (container: HTMLElement) =>
    -Number(
      /translateY\((.+)px\)/.exec(
        container.querySelector<HTMLElement>('.squisq-teleprompter-scroll')!.style.transform,
      )![1],
    );

  beforeEach(() => {
    frames = [];
    observed = [];
    lineHeight = 1000;
    vi.stubGlobal('requestAnimationFrame', (frame: FrameRequestCallback) => frames.push(frame));
    vi.stubGlobal(
      'ResizeObserver',
      class {
        constructor(callback: () => void) {
          relayout = callback;
        }
        observe(element: Element) {
          observed.push(element);
        }
        disconnect() {}
      },
    );
    // One word per line.
    vi.spyOn(HTMLElement.prototype, 'getBoundingClientRect').mockImplementation(function (
      this: HTMLElement,
    ) {
      return new DOMRect(0, Number(this.dataset.tokenIdx ?? 0) * lineHeight, 100, 0);
    });
  });
  afterEach(() => {
    vi.restoreAllMocks();
    vi.unstubAllGlobals();
  });

  it('keeps the active word on the eye line when the text size changes', () => {
    const { container, rerender } = render(surface(40));
    const start = performance.now();
    runFrames(40, start);
    expect(offset(container)).toBe(active * 1000);

    lineHeight = 1100;
    rerender(surface(44));
    runFrames(1, performance.now());
    expect(offset(container)).toBe(active * 1100);
  });

  it('measures again when a late font wraps the script differently', () => {
    const { container } = render(surface(40));
    runFrames(40, performance.now());
    expect(observed).toContain(container.querySelector('.squisq-teleprompter-scroll'));

    lineHeight = 1100;
    relayout();
    runFrames(40, performance.now() + 20_000);
    expect(offset(container)).toBe(active * 1100);
  });
});

describe('detectFloatTiers', () => {
  it('reports popup + docked under jsdom (no PiP APIs)', () => {
    const tiers = detectFloatTiers();
    expect(tiers).toContain('popup');
    expect(tiers[tiers.length - 1]).toBe('docked');
    expect(tiers).not.toContain('document-pip');
    expect(tiers).not.toContain('video-pip');
  });

  it('reports document-pip first when the API exists', () => {
    const win = window as Window & { documentPictureInPicture?: unknown };
    win.documentPictureInPicture = { requestWindow: () => Promise.reject(new Error('stub')) };
    try {
      expect(detectFloatTiers()[0]).toBe('document-pip');
    } finally {
      delete win.documentPictureInPicture;
    }
  });
});

/**
 * Regression: a float that resolves after close(), dispose() or a newer open()
 * is closed on arrival, never adopted. Otherwise an always-on-top window stays
 * open with no owner.
 */
describe('createFloatingWindowManager — late-resolving floats', () => {
  interface PipStub {
    closed: boolean;
    document: Document;
    addEventListener: () => void;
    removeEventListener: () => void;
    close: () => void;
  }

  /**
   * Installs a Document-PiP API whose `requestWindow` stays pending until the
   * returned `release()` runs — the window in which close/dispose can race.
   */
  function installDeferredDocPip() {
    const opened: PipStub[] = [];
    let release: (() => void) | null = null;
    const pending = new Promise<void>((resolve) => {
      release = resolve;
    });
    const win = window as Window & { documentPictureInPicture?: unknown };
    win.documentPictureInPicture = {
      requestWindow: async () => {
        await pending;
        const doc = document.implementation.createHTMLDocument('float');
        const stub: PipStub = {
          closed: false,
          document: doc,
          addEventListener: () => {},
          removeEventListener: () => {},
          close: () => {
            stub.closed = true;
          },
        };
        opened.push(stub);
        return stub as unknown as Window;
      },
    };
    return {
      opened,
      release: () => release?.(),
      cleanup: () => delete win.documentPictureInPicture,
    };
  }

  const OPTS = {
    width: 320,
    height: 480,
    title: 'Prompter',
    preferredTier: 'document-pip' as const,
  };

  it('closes (not adopts) a float that resolves after close()', async () => {
    const pip = installDeferredDocPip();
    try {
      const manager = createFloatingWindowManager({ styleCss: '' });
      const opening = manager.open(OPTS);

      manager.close(); // user brings the prompter back while PiP is pending
      pip.release();
      const tier = await opening;

      expect(tier).toBe('docked');
      expect(manager.isOpen).toBe(false);
      expect(manager.getPortalTarget()).toBeNull();
      // The window did open — it must have been closed on arrival.
      expect(pip.opened).toHaveLength(1);
      expect(pip.opened[0].closed).toBe(true);
    } finally {
      pip.cleanup();
    }
  });

  it('closes a float that resolves after dispose()', async () => {
    const pip = installDeferredDocPip();
    try {
      const manager = createFloatingWindowManager({ styleCss: '' });
      const opening = manager.open(OPTS);

      manager.dispose(); // view unmounted mid-open
      pip.release();
      const tier = await opening;

      expect(tier).toBe('docked');
      expect(manager.isOpen).toBe(false);
      // Otherwise: an always-on-top window with an empty root and no owner.
      expect(pip.opened[0].closed).toBe(true);
    } finally {
      pip.cleanup();
    }
  });

  it('keeps only the newest float when opens overlap', async () => {
    const first = installDeferredDocPip();
    const manager = createFloatingWindowManager({ styleCss: '' });
    try {
      const firstOpen = manager.open(OPTS);
      // A second open supersedes the first (double-click on the float button).
      const second = installDeferredDocPip();
      try {
        const secondOpen = manager.open(OPTS);
        first.release();
        second.release();
        const [firstTier, secondTier] = await Promise.all([firstOpen, secondOpen]);

        expect(firstTier).toBe('docked');
        expect(secondTier).toBe('document-pip');
        expect(manager.isOpen).toBe(true);
        // The superseded float must not linger.
        expect(first.opened[0].closed).toBe(true);
        expect(second.opened[0].closed).toBe(false);
      } finally {
        second.cleanup();
      }
    } finally {
      manager.dispose();
      first.cleanup();
    }
  });

  it('copies the page styles with the media they are for', async () => {
    const pip = installDeferredDocPip();
    const print = { media: { mediaText: 'print' }, disabled: false };
    vi.spyOn(document, 'styleSheets', 'get').mockReturnValue([
      { ...print, href: null, cssRules: [{ cssText: 'p { display: none; }' }] },
      {
        ...print,
        href: 'https://host.example/print.css',
        get cssRules() {
          throw new DOMException('cross-origin', 'SecurityError');
        },
      },
      // Readable, but its relative URLs only resolve from its own address.
      {
        ...print,
        href: 'http://localhost/theme/fonts.css',
        cssRules: [{ cssText: '@font-face { src: url(fonts/a.woff2); }' }],
      },
      { ...print, href: null, cssRules: [], disabled: true },
    ] as unknown as StyleSheetList);
    const manager = createFloatingWindowManager({ styleCss: '' });
    try {
      const opening = manager.open(OPTS);
      pip.release();
      await opening;
      const copied = Array.from(pip.opened[0].document.head.querySelectorAll('link, style'));
      expect(copied.map((element) => [element.tagName, element.getAttribute('media')])).toEqual([
        ['STYLE', 'print'],
        ['LINK', 'print'],
        ['LINK', 'print'],
        ['STYLE', null], // the prompter's own rules
      ]);
    } finally {
      vi.restoreAllMocks();
      manager.dispose();
      pip.cleanup();
    }
  });

  it('still adopts an uncontested float', async () => {
    const pip = installDeferredDocPip();
    const manager = createFloatingWindowManager({ styleCss: '' });
    try {
      const opening = manager.open(OPTS);
      pip.release();
      const tier = await opening;

      // The guard must not break the path it protects.
      expect(tier).toBe('document-pip');
      expect(manager.isOpen).toBe(true);
      expect(manager.getPortalTarget()).not.toBeNull();
      expect(pip.opened[0].closed).toBe(false);
    } finally {
      manager.dispose();
      pip.cleanup();
    }
  });
});

describe('useFloatingWindow', () => {
  afterEach(() => vi.restoreAllMocks());

  it('opens a window after React remounted it, as StrictMode does', async () => {
    const { popup } = fakePopup(document.implementation.createHTMLDocument(''));
    vi.spyOn(window, 'open').mockReturnValue(popup);
    const { result } = renderHook(() => useFloatingWindow(''), { reactStrictMode: true });
    await act(async () => result.current.open('popup'));
    expect(result.current.tier).toBe('popup');
    expect(result.current.portalTarget).not.toBeNull();
    expect(result.current.openFailed).toBe(false);
  });

  it('says so when no window could be opened', async () => {
    const open = vi.spyOn(window, 'open').mockReturnValue(null);
    const { result } = renderHook(() => useFloatingWindow(''));
    await act(async () => result.current.open('popup'));
    expect(result.current.openFailed).toBe(true);

    open.mockReturnValue(fakePopup(document.implementation.createHTMLDocument('')).popup);
    await act(async () => result.current.open('popup'));
    expect(result.current.openFailed).toBe(false);
  });
});

describe('pcmWorklet source', () => {
  it('registers a tap that posts the input in frames of 1024 samples', () => {
    const factory = new Function(
      'registerProcessor',
      'AudioWorkletProcessor',
      'currentTime',
      PCM_WORKLET_SOURCE,
    );
    type Tap = new () => { process(inputs: Float32Array[][]): boolean };
    const registered = new Map<string, Tap>();
    const posted: { pcm: Float32Array }[] = [];
    class ProcessorStub {
      port = { postMessage: (message: { pcm: Float32Array }) => posted.push(message) };
    }
    factory((name: string, tap: Tap) => registered.set(name, tap), ProcessorStub, 0);
    const tap = new (registered.get(PCM_WORKLET_NAME)!)();
    for (let quantum = 0; quantum < 16; quantum++) {
      tap.process([[Float32Array.from({ length: 128 }, (_, i) => quantum * 128 + i)]]);
    }
    expect(posted.map(({ pcm }) => [pcm.length, pcm[0], pcm[1023]])).toEqual([
      [1024, 0, 1023],
      [1024, 1024, 2047],
    ]);
  });
});

describe('vadConfigForSensitivity', () => {
  it('maps 0.5 to the engine defaults and keeps hysteresis ordering', () => {
    const mid = vadConfigForSensitivity(0.5);
    expect(mid.enterRatio).toBeCloseTo(3.0, 5);
    for (const s of [0, 0.25, 0.5, 0.75, 1]) {
      const cfg = vadConfigForSensitivity(s);
      expect(cfg.enterRatio!).toBeGreaterThan(cfg.exitRatio!);
    }
    // Higher sensitivity → lower (easier) enter threshold.
    expect(vadConfigForSensitivity(0.9).enterRatio!).toBeLessThan(
      vadConfigForSensitivity(0.1).enterRatio!,
    );
  });
});

describe('normalizeTeleprompterPrefs', () => {
  it('clamps finite numeric preferences to their supported ranges', () => {
    expect(
      normalizeTeleprompterPrefs({ fontSizePx: 10_000, baseWpm: -50, vadSensitivity: 4 }),
    ).toMatchObject({ fontSizePx: 96, baseWpm: 80, vadSensitivity: 1 });
  });

  it('rejects invalid persisted types, enum values, and non-finite numbers', () => {
    expect(
      normalizeTeleprompterPrefs({
        fontSizePx: Number.NaN,
        baseWpm: Number.POSITIVE_INFINITY,
        mirrored: 'false',
        voiceTracking: 0,
        countdownSec: 7,
        lineGuide: null,
        micDeviceId: { value: 'device' },
      }),
    ).toEqual(DEFAULT_TELEPROMPTER_PREFS);
  });

  it('uses the current preferences as fallback when sanitizing a patch', () => {
    const current = { ...DEFAULT_TELEPROMPTER_PREFS, baseWpm: 210, mirrored: true };
    expect(normalizeTeleprompterPrefs({ ...current, baseWpm: 'fast' }, current)).toMatchObject({
      baseWpm: 210,
      mirrored: true,
    });
  });
});

describe('useTeleprompter countIn', () => {
  const doc = markdownToDoc(parseMarkdown(MD));

  beforeEach(() => {
    vi.useFakeTimers();
  });

  afterEach(() => {
    vi.useRealTimers();
  });

  /** Start a count-in and expose its result once it settles. */
  function startCountIn(controller: { countIn: () => Promise<boolean> }) {
    const outcome: { rolled?: boolean } = {};
    act(() => {
      void controller.countIn().then((rolled) => {
        outcome.rolled = rolled;
      });
    });
    return outcome;
  }

  async function advance(ms: number) {
    await act(async () => {
      await vi.advanceTimersByTimeAsync(ms);
    });
  }

  it('resolves true only when the countdown ends and the prompter rolls', async () => {
    const { result } = renderHook(() => useTeleprompter({ doc }));
    const outcome = startCountIn(result.current);
    expect(result.current.transport).toBe('countdown');

    await advance(2_999);
    expect(outcome.rolled).toBeUndefined();
    expect(result.current.countdownRemaining).toBe(1);

    await advance(1);
    expect(outcome.rolled).toBe(true);
    expect(result.current.transport).toBe('rolling');
  });

  it('resolves false when the countdown is cancelled, and never rolls later', async () => {
    const { result } = renderHook(() => useTeleprompter({ doc }));
    const outcome = startCountIn(result.current);
    await advance(1_000);

    act(() => result.current.pause());
    await advance(0);
    expect(outcome.rolled).toBe(false);

    await advance(5_000);
    expect(result.current.transport).toBe('stopped');
  });

  it('resolves false when the prompter unmounts mid-countdown', async () => {
    const { result, unmount } = renderHook(() => useTeleprompter({ doc }));
    const outcome = startCountIn(result.current);
    unmount();
    await advance(0);
    expect(outcome.rolled).toBe(false);
  });

  it('resolves at once with the countdown off or the prompter already rolling', async () => {
    const { result } = renderHook(() => useTeleprompter({ doc }));
    act(() => result.current.setPrefs({ countdownSec: 0 }));

    const first = startCountIn(result.current);
    await advance(0);
    expect(first.rolled).toBe(true);
    expect(result.current.transport).toBe('rolling');

    const second = startCountIn(result.current);
    await advance(0);
    expect(second.rolled).toBe(true);
  });
});

describe('TeleprompterView', () => {
  function renderView(markdown: string | null) {
    const doc = markdown ? markdownToDoc(parseMarkdown(markdown)) : null;
    render(<TeleprompterView doc={doc} theme={DEFAULT_THEME} />);
    return doc;
  }

  it('renders one span per script token plus block markers and controls', () => {
    const doc = renderView(MD);
    const script = buildNarrationScript(doc!);
    const spans = document.querySelectorAll('[data-token-idx]');
    expect(spans.length).toBe(script.tokens.length);
    expect(
      screen.getByText('First Section', { selector: '.squisq-teleprompter-block-marker' }),
    ).toBeTruthy();
    expect(screen.getByTestId('teleprompter-controls')).toBeTruthy();
    expect(screen.getByRole('button', { name: 'Start prompter' })).toBeTruthy();
  });

  it('mirrors the live surface into a presentation target without duplicating controls', () => {
    const doc = markdownToDoc(parseMarkdown(MD));
    const audienceDocument = document.implementation.createHTMLDocument('Audience');
    const audienceTarget = audienceDocument.createElement('div');
    audienceDocument.body.appendChild(audienceTarget);

    render(
      <TeleprompterView doc={doc} theme={DEFAULT_THEME} presentationTarget={audienceTarget} />,
    );

    expect(audienceTarget.querySelector('[aria-label="Audience presentation"]')).toBeTruthy();
    expect(audienceTarget.querySelectorAll('[data-token-idx]').length).toBe(
      buildNarrationScript(doc).tokens.length,
    );
    expect(audienceTarget.querySelector('[data-testid="teleprompter-controls"]')).toBeNull();
    expect(screen.getAllByTestId('teleprompter-controls')).toHaveLength(1);
  });

  it('moves its toolbar row into a toolbar target, leaving the settings in the rail', () => {
    const doc = markdownToDoc(parseMarkdown(MD));
    const statusBar = document.createElement('div');
    document.body.appendChild(statusBar);
    try {
      render(<TeleprompterView doc={doc} theme={DEFAULT_THEME} toolbarTarget={statusBar} />);

      const moved = statusBar.querySelector<HTMLElement>('.squisq-teleprompter-statusbar');
      expect(moved?.querySelector('.squisq-teleprompter-bar')).toBeTruthy();
      expect(moved?.dataset.transport).toBe('stopped');
      expect(within(moved!).getByRole('button', { name: 'Start prompter' })).toBeTruthy();
      const rail = screen.getByTestId('teleprompter-controls');
      expect(rail.querySelector('.squisq-teleprompter-bar')).toBeNull();
      expect(within(rail).getByRole('button', { name: 'Voice pace' })).toBeTruthy();
    } finally {
      statusBar.remove();
    }
  });

  it('keeps its toolbar row atop the rail without a toolbar target', () => {
    renderView(MD);
    expect(
      screen.getByTestId('teleprompter-controls').querySelector('.squisq-teleprompter-bar'),
    ).toBeTruthy();
    expect(document.querySelector('.squisq-teleprompter-statusbar')).toBeNull();
  });

  it('shows an empty state for an empty doc', () => {
    renderView(null);
    expect(screen.getByText(/Nothing to narrate yet/)).toBeTruthy();
    expect(screen.queryByTestId('teleprompter-controls')).toBeNull();
  });

  it('mirrors the empty state into a presentation target', () => {
    const audienceDocument = document.implementation.createHTMLDocument('Audience');
    const audienceTarget = audienceDocument.createElement('div');
    audienceDocument.body.appendChild(audienceTarget);

    render(
      <TeleprompterView doc={null} theme={DEFAULT_THEME} presentationTarget={audienceTarget} />,
    );

    expect(audienceTarget.querySelector('[aria-label="Audience presentation"]')).toBeTruthy();
    expect(audienceTarget.textContent).toContain('Nothing to narrate yet');
    expect(audienceTarget.querySelector('[data-testid="teleprompter-controls"]')).toBeNull();
  });

  it('start button enters countdown and Escape cancels back to stopped', () => {
    renderView(MD);
    fireEvent.click(screen.getByRole('button', { name: 'Start prompter' }));
    // Default prefs use a 3 s countdown → the overlay digit appears.
    expect(document.querySelector('.squisq-teleprompter-countdown-digit')?.textContent).toBe('3');
    fireEvent.keyDown(screen.getByTestId('teleprompter-view'), { key: 'Escape' });
    expect(document.querySelector('.squisq-teleprompter-countdown-digit')).toBeNull();
    expect(screen.getByRole('button', { name: 'Start prompter' })).toBeTruthy();
  });

  it('mirror toggle flips the surface class', () => {
    renderView(MD);
    const surface = screen.getByTestId('teleprompter-surface');
    expect(surface.className).not.toContain('--mirrored');
    fireEvent.click(screen.getByRole('button', { name: 'Mirror' }));
    expect(screen.getByTestId('teleprompter-surface').className).toContain('--mirrored');
  });

  it('offers a microphone picker only when there is more than one microphone', async () => {
    let listed = [
      // Chromium's alias for the real microphone below, which is not a choice.
      fakeDevice('default', 'audioinput', 'Default - Built-in microphone'),
      fakeDevice('built-in', 'audioinput', 'Built-in microphone'),
    ];
    const mediaDevices = Object.assign(new EventTarget(), {
      enumerateDevices: vi.fn(async () => listed),
    });
    Object.defineProperty(navigator, 'mediaDevices', { configurable: true, value: mediaDevices });
    try {
      renderView(MD);
      const picker = () =>
        screen.queryByRole('combobox', { name: 'Microphone input', hidden: true });
      await act(async () => {
        mediaDevices.dispatchEvent(new Event('devicechange'));
      });
      expect(mediaDevices.enumerateDevices).toHaveBeenCalled();
      expect(picker()).toBeNull();
      expect(screen.getByRole('meter', { name: 'Mic level', hidden: true })).toBeTruthy();

      // A headset arrives: now there is a choice.
      listed = [...listed, fakeDevice('headset', 'audioinput', 'Headset microphone')];
      await act(async () => {
        mediaDevices.dispatchEvent(new Event('devicechange'));
      });
      expect(
        Array.from((picker() as HTMLSelectElement).options).map((option) => option.textContent),
      ).toEqual(['Default mic', 'Built-in microphone', 'Headset microphone']);
    } finally {
      // Unmount first: the microphone hook stops listening for device changes.
      cleanup();
      Reflect.deleteProperty(navigator, 'mediaDevices');
    }
  });

  it('groups the rail into playback, countdown, and Pacing / Microphone / Display areas', () => {
    renderView(MD);
    const controls = screen.getByTestId('teleprompter-controls');

    // Playback is one connected segment; the countdown sits beside it, in no
    // settings area.
    const playback = within(controls).getByRole('group', { name: 'Playback' });
    expect(within(playback).getByRole('button', { name: 'Start prompter' })).toBeTruthy();
    expect(within(playback).getByRole('button', { name: 'Restart prompter' })).toBeTruthy();
    const countdown = within(controls).getByLabelText('Countdown');
    expect(countdown.closest('[data-section]')).toBeNull();

    const pacing = within(controls).getByRole('group', { name: 'Pacing' });
    expect(within(pacing).getByLabelText('Speed')).toBeTruthy();
    expect(within(pacing).getByRole('button', { name: 'Voice pace' })).toBeTruthy();
    const mic = within(controls).getByRole('group', { name: 'Microphone' });
    // No microphones listed here, so nothing to pick between: the level stays.
    expect(within(mic).queryByRole('combobox', { name: 'Microphone input' })).toBeNull();
    expect(within(mic).getByLabelText('Sensitivity')).toBeTruthy();
    expect(within(mic).getByRole('meter', { name: 'Mic level' })).toBeTruthy();
    const display = within(controls).getByRole('group', { name: 'Display' });
    expect(within(display).getByLabelText('Text size')).toBeTruthy();
    expect(within(display).getByRole('button', { name: 'Mirror' })).toBeTruthy();
    expect(within(display).getByRole('button', { name: 'Guide' })).toBeTruthy();

    // Labels are words plus chrome icons — no emoji or Unicode arrow glyphs.
    expect(controls.textContent).not.toMatch(/\p{Extended_Pictographic}|[⇋⇱⇤⟲▸▶⏸⏺⏹⚠]/u);
  });

  it('switches the settings area a narrow rail shows through its tab strip', () => {
    renderView(MD);
    const sections = document.querySelector('.squisq-teleprompter-sections')!;
    // The strip is display:none on a wide rail, so query the hidden tree too.
    const tab = (name: string) => screen.getByRole('button', { name, hidden: true });
    expect(sections.getAttribute('data-active-section')).toBe('pacing');
    expect(tab('Pacing').getAttribute('aria-pressed')).toBe('true');

    fireEvent.click(tab('Display'));
    expect(sections.getAttribute('data-active-section')).toBe('display');
    expect(tab('Display').getAttribute('aria-pressed')).toBe('true');
    expect(tab('Pacing').getAttribute('aria-pressed')).toBe('false');
    expect(tab('Mic').getAttribute('aria-controls')).toBe('squisq-prompter-section-mic');
  });

  it('nudges one word with left/right arrows while preserving line-sized up/down jumps', () => {
    const doc = markdownToDoc(parseMarkdown(MD));
    function Harness() {
      const controller = useTeleprompter({ doc });
      return (
        <div data-testid="input-harness" onKeyDown={controller.handleKeyDown}>
          <output data-testid="word-position">{controller.wordPos}</output>
          <output data-testid="transport-state">{controller.transport}</output>
          <input aria-label="Editable control" />
          <button type="button">Ordinary button</button>
          <button type="button" role="tab">
            Arrow-driven tab
          </button>
        </div>
      );
    }
    render(<Harness />);
    const harness = screen.getByTestId('input-harness');

    fireEvent.keyDown(harness, { key: 'ArrowRight' });
    expect(screen.getByTestId('word-position').textContent).toBe('1');
    fireEvent.keyDown(harness, { key: 'ArrowRight' });
    expect(screen.getByTestId('word-position').textContent).toBe('2');
    fireEvent.keyDown(harness, { key: 'ArrowRight', repeat: true });
    expect(screen.getByTestId('word-position').textContent).toBe('2');
    fireEvent.keyDown(harness, { key: 'ArrowLeft' });
    expect(screen.getByTestId('word-position').textContent).toBe('1');

    // Vertical arrows explicitly control automatic advancement.
    fireEvent.keyDown(harness, { key: 'ArrowUp' });
    expect(screen.getByTestId('transport-state').textContent).toBe('countdown');
    fireEvent.keyDown(harness, { key: 'ArrowDown' });
    expect(screen.getByTestId('transport-state').textContent).toBe('stopped');
    expect(screen.getByTestId('word-position').textContent).toBe('1');

    // Space is deliberately not a Narrate transport shortcut.
    fireEvent.keyDown(harness, { key: ' ' });
    expect(screen.getByTestId('transport-state').textContent).toBe('stopped');

    // Narrate shortcuts must not steal arrows from its form controls.
    fireEvent.keyDown(screen.getByRole('textbox', { name: 'Editable control' }), {
      key: 'ArrowRight',
    });
    expect(screen.getByTestId('word-position').textContent).toBe('1');

    // Ordinary button focus does not disable global Narrate navigation.
    fireEvent.keyDown(screen.getByRole('button', { name: 'Ordinary button' }), {
      key: 'ArrowRight',
    });
    expect(screen.getByTestId('word-position').textContent).toBe('2');

    // Widgets that own arrow-key navigation retain their native behavior.
    fireEvent.keyDown(screen.getByRole('tab', { name: 'Arrow-driven tab' }), {
      key: 'ArrowRight',
    });
    expect(screen.getByTestId('word-position').textContent).toBe('2');
  });

  it('leaves key combinations to the browser, but takes brackets typed with AltGr or Option', () => {
    const doc = markdownToDoc(parseMarkdown(MD));
    const { result } = renderHook(() => useTeleprompter({ doc }));
    const press = (init: KeyboardEventInit) => {
      const event = new KeyboardEvent('keydown', { ...init, cancelable: true });
      act(() => result.current.handleKeyDown(event));
      return event.defaultPrevented;
    };
    const { baseWpm, mirrored } = result.current.prefs;

    expect(press({ key: 'ArrowRight', altKey: true })).toBe(false);
    expect(press({ key: '[', metaKey: true })).toBe(false);
    expect(press({ key: '[', ctrlKey: true })).toBe(false);
    expect(press({ key: 'm', ctrlKey: true })).toBe(false);
    expect(result.current.wordPos).toBe(0);
    expect(result.current.prefs).toMatchObject({ baseWpm, mirrored });

    expect(press({ key: ']', ctrlKey: true, altKey: true })).toBe(true);
    expect(press({ key: ']', altKey: true })).toBe(true);
    expect(result.current.prefs.baseWpm).toBe(baseWpm + 20);
    act(() => result.current.setPrefs({ baseWpm }));
  });

  it('turns wheel travel on the script surface into gentle one-word nudges', () => {
    const doc = markdownToDoc(parseMarkdown(MD));
    const script = buildNarrationScript(doc);
    const onNudge = vi.fn();
    const onSeekToken = vi.fn();
    const onToggleAutoAdvance = vi.fn();
    render(
      <TeleprompterSurface
        script={script}
        wordPos={0}
        fontSizePx={48}
        mirrored={false}
        lineGuide={false}
        countdownRemaining={null}
        recordingIndicator={false}
        theme={DEFAULT_THEME}
        onNudge={onNudge}
        onSeekToken={onSeekToken}
        onToggleAutoAdvance={onToggleAutoAdvance}
      />,
    );
    const surface = screen.getByTestId('teleprompter-surface');
    const wheel = (deltaY: number, timeStamp: number, ctrlKey = false) => {
      const event = new WheelEvent('wheel', { bubbles: true, cancelable: true, deltaY, ctrlKey });
      Object.defineProperty(event, 'timeStamp', { value: timeStamp });
      fireEvent(surface, event);
    };

    // Even a tiny high-resolution trackpad delta nudges immediately.
    wheel(1, 1_000);
    expect(onNudge).toHaveBeenLastCalledWith(1);

    // Sustained gestures can advance again after the shorter 60 ms throttle.
    wheel(1, 1_050);
    expect(onNudge).toHaveBeenCalledTimes(1);
    wheel(1, 1_061);
    expect(onNudge).toHaveBeenCalledTimes(2);

    // Reversing direction is immediate too.
    wheel(-1, 1_062);
    expect(onNudge).toHaveBeenLastCalledWith(-1);
    expect(onNudge).toHaveBeenCalledTimes(3);

    // Preserve browser zoom gestures.
    wheel(100, 1_200, true);
    expect(onNudge).toHaveBeenCalledTimes(3);

    const word = surface.querySelector<HTMLElement>('[data-token-idx="5"]')!;
    fireEvent.click(word);
    expect(onSeekToken).not.toHaveBeenCalled();
    fireEvent.doubleClick(word);
    expect(onSeekToken).toHaveBeenCalledWith(5);

    fireEvent.mouseDown(surface, { button: 0 });
    expect(onToggleAutoAdvance).not.toHaveBeenCalled();
    fireEvent.mouseDown(surface, { button: 1 });
    expect(onToggleAutoAdvance).toHaveBeenCalledTimes(1);
    fireEvent(surface, new MouseEvent('auxclick', { bubbles: true, cancelable: true, button: 1 }));
    expect(onToggleAutoAdvance).toHaveBeenCalledTimes(1);
  });
});
