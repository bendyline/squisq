/**
 * TimelineTrack pointer-interaction contract.
 *
 * Regression: timeline interaction used to rewrite embedded HTML media into
 * `{[video …]}` / `{[audio …]}` annotations. Clicks must not mutate source,
 * while timing drags must preserve the original playable HTML element.
 */

import { describe, it, expect, afterEach, vi } from 'vitest';
import { render, screen, act, fireEvent } from '@testing-library/react';
import type { Doc } from '@bendyline/squisq/schemas';
import { EditorProvider, useEditorContext } from '../EditorContext';
import type { MediaEditRenderManager } from '@bendyline/squisq-video-react/media-edit';
import { TimelineTrack } from '../TimelineTrack';

const MD = [
  '# Intro {[duration=12]}',
  '',
  '<video src="video/rec.webm" controls width="240"></video>',
  '',
  '# Next {[duration=8]}',
  '',
  'Body text.',
  '',
].join('\n');

let latestSource = '';
function SourceProbe() {
  latestSource = useEditorContext().markdownSource;
  return null;
}

/**
 * Dispatch a pointer-type event carrying a real `clientX`. A `MouseEvent` with a
 * pointer type name gives us reliable coordinates (jsdom's `PointerEvent`
 * support is patchy) and satisfies both React's delegated `onPointerDown` and
 * the component's own `window` pointer listeners.
 */
type PointerType = 'pointerdown' | 'pointermove' | 'pointerup' | 'pointercancel';

function firePointer(target: EventTarget, type: PointerType, clientX: number) {
  act(() => {
    target.dispatchEvent(new MouseEvent(type, { bubbles: true, cancelable: true, clientX }));
  });
}

/** As {@link firePointer}, but from a finger: `pointerType: 'touch'` + an id. */
function fireTouch(
  target: EventTarget,
  type: PointerType,
  clientX: number,
  { clientY = 0, pointerId = 1 }: { clientY?: number; pointerId?: number } = {},
) {
  act(() => {
    const event = new MouseEvent(type, { bubbles: true, cancelable: true, clientX, clientY });
    Object.defineProperty(event, 'pointerType', { value: 'touch' });
    Object.defineProperty(event, 'pointerId', { value: pointerId });
    target.dispatchEvent(event);
  });
}

function renderTimeline(markdown = MD, clipLabel = 'rec') {
  render(
    <EditorProvider initialMarkdown={markdown} initialView="wysiwyg">
      <SourceProbe />
      <TimelineTrack />
    </EditorProvider>,
  );
  return screen.getByText(clipLabel).closest('.squisq-timeline-clip') as HTMLElement;
}

describe('TimelineTrack embedded-clip interaction', () => {
  it('samples video frames across the background of a media bar', () => {
    const clip = renderTimeline();
    const filmstrip = clip.querySelector('.squisq-timeline-video-filmstrip');
    const frames = filmstrip?.querySelectorAll('video') ?? [];

    expect(filmstrip).not.toBeNull();
    expect(frames).toHaveLength(3);
    expect(frames[0]?.getAttribute('src')).toBe('video/rec.webm');
    expect(frames[0]?.getAttribute('preload')).toBe('metadata');
  });

  it('renders multiple videos in one block on independent tracks', () => {
    const multiVideoMarkdown = [
      '# Intro {[duration=12]}',
      '',
      '<video src="video/camera.webm" controls></video>',
      '<video src="video/screen.webm" controls></video>',
      '',
    ].join('\n');

    render(
      <EditorProvider initialMarkdown={multiVideoMarkdown} initialView="wysiwyg">
        <TimelineTrack />
      </EditorProvider>,
    );

    const cameraTrack = screen.getByText('camera').closest('[data-testid="timeline-media-track"]');
    const screenTrack = screen.getByText('screen').closest('[data-testid="timeline-media-track"]');
    expect(cameraTrack).not.toBeNull();
    expect(screenTrack).not.toBeNull();
    expect(cameraTrack).not.toBe(screenTrack);
    expect(screen.getAllByTestId('timeline-media-track')).toHaveLength(2);
  });

  it('plays embedded videos through one unmuted host even when a preview pane is visible', () => {
    const play = vi
      .spyOn(window.HTMLMediaElement.prototype, 'play')
      .mockImplementation(() => Promise.resolve());
    const multiVideoMarkdown = [
      '# Intro {[duration=12]}',
      '',
      '<video src="video/camera.webm" controls></video>',
      '<video src="video/screen.webm" controls></video>',
      '',
    ].join('\n');

    const { container } = render(
      <EditorProvider initialMarkdown={multiVideoMarkdown} initialView="wysiwyg">
        <TimelineTrack videoVisible />
      </EditorProvider>,
    );

    const playbackVideos = container.querySelectorAll(
      '.squisq-timeline-media-host video[data-clip-id]',
    );
    expect(playbackVideos).toHaveLength(2);
    expect([...playbackVideos].every((video) => !(video as HTMLVideoElement).muted)).toBe(true);

    fireEvent.click(screen.getByRole('button', { name: 'Play' }));
    for (const video of playbackVideos) {
      expect(play.mock.instances).toContain(video);
    }
  });

  it('keeps overlapping unlocked videos visible as dedicated tracks', () => {
    const unlockedVideoMarkdown = [
      '# Intro {[duration=12]}',
      '',
      '<video src="video/presenter.webm" controls data-squisq-video-placement="overlay" data-squisq-video-lock-to-block="false"></video>',
      '<video src="video/slides.webm" controls data-squisq-video-placement="picture-in-picture" data-squisq-video-lock-to-block="false"></video>',
      '',
    ].join('\n');

    render(
      <EditorProvider initialMarkdown={unlockedVideoMarkdown} initialView="wysiwyg">
        <TimelineTrack />
      </EditorProvider>,
    );

    const presenterTrack = screen
      .getByText('presenter')
      .closest('[data-testid="timeline-media-track"]');
    const slidesTrack = screen.getByText('slides').closest('[data-testid="timeline-media-track"]');
    expect(presenterTrack).not.toBeNull();
    expect(slidesTrack).not.toBeNull();
    expect(presenterTrack).not.toBe(slidesTrack);
  });

  it('does not rewrite an embedded <video> into a tag on a plain click', () => {
    const clip = renderTimeline();
    const before = latestSource;

    firePointer(clip, 'pointerdown', 100);
    firePointer(window, 'pointerup', 100); // released without moving → a click

    expect(latestSource).toBe(before);
    expect(latestSource).not.toContain('{[video');
  });

  it('keeps the inline video playable and writes timing attributes on a drag', () => {
    const clip = renderTimeline();

    firePointer(clip, 'pointerdown', 100);
    firePointer(window, 'pointermove', 160); // 60px ≫ threshold → a real drag
    firePointer(window, 'pointerup', 160);

    expect(latestSource).toContain('<video src="video/rec.webm"');
    expect(latestSource).toContain('data-squisq-video-start-at=');
    expect(latestSource).not.toContain('clip-end');
    expect(latestSource).not.toContain('{[video');
  });

  it('keeps inline audio as HTML when its start is dragged', () => {
    const audioMarkdown = [
      '# Intro {[duration=12]}',
      '',
      '<audio src="audio/take.webm" controls></audio>',
      '',
    ].join('\n');
    render(
      <EditorProvider initialMarkdown={audioMarkdown} initialView="wysiwyg">
        <SourceProbe />
        <TimelineTrack />
      </EditorProvider>,
    );
    const clip = screen.getByText('take.webm').closest('.squisq-timeline-clip') as HTMLElement;

    firePointer(clip, 'pointerdown', 100);
    firePointer(window, 'pointermove', 160);
    firePointer(window, 'pointerup', 160);

    expect(latestSource).toContain('<audio src="audio/take.webm" controls');
    expect(latestSource).toContain('data-squisq-audio-start-at=');
    expect(latestSource).not.toContain('clip-end');
    expect(latestSource).not.toContain('{[audio');
  });

  // The played part of this clip is 0–5 and 10–20 of the file: 15 s, 270 px.
  const CUT =
    '# Intro {[duration=30]}\n\n<video src="rec.mp4" data-squisq-video-clip-end="20" data-squisq-video-cuts="5-10"></video>\n';

  it('moves a cut clip without changing where it ends', () => {
    const clip = renderTimeline(CUT);
    expect(clip.style.width).toBe('270px');
    firePointer(clip, 'pointerdown', 100);
    firePointer(window, 'pointermove', 136);
    firePointer(window, 'pointerup', 136);
    expect(latestSource).toContain('data-squisq-video-start-at="2"');
    expect(latestSource).toContain('data-squisq-video-clip-end="20"');
  });

  it('resizes a cut clip to the point in the file where the bar ends', () => {
    const clip = renderTimeline(CUT);
    const edge = clip.querySelector('.squisq-timeline-edge--right') as HTMLElement;
    firePointer(edge, 'pointerdown', 270);
    firePointer(window, 'pointermove', 252);
    firePointer(window, 'pointerup', 252);
    expect(latestSource).toBe(CUT.replace('"20"', '"19"'));
  });

  it('seeks to the start of a delayed clip on a click', () => {
    const clip = renderTimeline(
      '# Intro {[duration=30]}\n\n<video src="rec.mp4" data-squisq-video-start-at="5"></video>\n',
    );
    firePointer(clip, 'pointerdown', 100);
    firePointer(window, 'pointerup', 100);
    expect(screen.getByTestId('timeline-playhead').style.left).toBe('90px');
  });

  it('does not drag a media link that is part of a sentence', () => {
    const source = '# Intro {[duration=30]}\n\nSee the [demo](rec.mp4) for the details.\n';
    const clip = renderTimeline(source);
    firePointer(clip, 'pointerdown', 100);
    firePointer(window, 'pointermove', 136);
    firePointer(window, 'pointerup', 136);
    expect(latestSource).toBe(source);
    expect(clip.querySelector('.squisq-timeline-edge')).toBeNull();
    expect(clip.title).toContain('paragraph of its own');
  });
});

describe('TimelineTrack in a read-only document', () => {
  it('selects a clip on a press, and neither a drag nor a menu changes the source', () => {
    render(
      <EditorProvider initialMarkdown={MD} initialView="wysiwyg" readOnly>
        <SourceProbe />
        <TimelineTrack />
      </EditorProvider>,
    );
    const clip = screen.getByText('rec').closest('.squisq-timeline-clip') as HTMLElement;
    const edges = [...document.querySelectorAll('.squisq-timeline-edge')];
    expect(edges.length).toBeGreaterThan(0);
    for (const target of [clip, ...edges]) {
      firePointer(target, 'pointerdown', 100);
      firePointer(window, 'pointermove', 180);
      firePointer(window, 'pointerup', 180);
    }
    expect(latestSource).toBe(MD);
    expect(screen.queryAllByRole('button', { name: /options for/ })).toHaveLength(0);
  });
});

describe('TimelineTrack item menus', () => {
  it('moves the block sliders properties into the block options menu', () => {
    renderTimeline();
    fireEvent.click(screen.getByRole('button', { name: 'Block options for Intro' }));

    const autotime = screen.getByRole('checkbox', { name: 'Autotime block' });
    expect((autotime as HTMLInputElement).checked).toBe(false);
    fireEvent.click(autotime);
    expect(latestSource.split('\n')[0]).not.toContain('duration=');

    fireEvent.change(screen.getByRole('spinbutton', { name: 'Block start time in seconds' }), {
      target: { value: '2.5' },
    });
    expect(latestSource.split('\n')[0]).toContain('startTime=2.5');

    fireEvent.click(screen.getByTitle('Block transition'));
    fireEvent.click(screen.getByRole('menuitemradio', { name: 'Fade' }));
    expect(latestSource.split('\n')[0]).toContain('transition=fade');
  });

  it('keeps a pinned start time while the field holds something invalid', () => {
    renderTimeline(MD.replace('duration=12', 'startTime=5 duration=12'));
    fireEvent.click(screen.getByRole('button', { name: 'Block options for Intro' }));
    const field = screen.getByRole('spinbutton', { name: 'Block start time in seconds' });
    fireEvent.change(field, { target: { value: '-3' } });
    expect(latestSource.split('\n')[0]).toBe('# Intro {[startTime=5 duration=12]}');
    fireEvent.change(field, { target: { value: '' } });
    expect(latestSource.split('\n')[0]).toBe('# Intro {[duration=12]}');
  });

  it('closes the options menu when the ruler or a bar edge is pressed', () => {
    const clip = renderTimeline();
    for (const target of [
      screen.getByTestId('timeline-ruler'),
      clip.querySelector('.squisq-timeline-edge--right') as HTMLElement,
    ]) {
      fireEvent.click(screen.getByRole('button', { name: 'Video options for rec' }));
      expect(screen.queryByRole('dialog', { name: 'Timeline video options' })).not.toBeNull();
      firePointer(target, 'pointerdown', 100);
      firePointer(window, 'pointerup', 100);
      expect(screen.queryByRole('dialog', { name: 'Timeline video options' })).toBeNull();
    }
  });

  it('loads block thumbnails from the host’s base path', () => {
    const { container } = render(
      <EditorProvider initialMarkdown={'# Intro\n\n![Hero](hero.png)\n'} initialView="wysiwyg">
        <TimelineTrack basePath="/docs/assets" />
      </EditorProvider>,
    );
    const thumbnail = container.querySelector('.squisq-timeline-block-thumb');
    expect(thumbnail?.innerHTML).toContain('/docs/assets/hero.png');
  });

  it('rounds a length just under two minutes up to 2:00', () => {
    renderTimeline(MD.replace('duration=12', 'duration=119.6'));
    const block = document.querySelector<HTMLElement>('.squisq-timeline-block');
    expect(block?.title).toBe('Intro — 2:00');
  });

  it('edits video placement, locking, PIP size, shape, and position', () => {
    renderTimeline();
    fireEvent.click(screen.getByRole('button', { name: 'Video options for rec' }));
    fireEvent.click(screen.getByRole('button', { name: 'PIP' }));
    expect(latestSource).toContain('data-squisq-video-placement="picture-in-picture"');

    const lock = screen.getByRole('checkbox', { name: 'Lock to block' });
    expect((lock as HTMLInputElement).checked).toBe(true);
    fireEvent.click(lock);
    expect(latestSource).toContain('data-squisq-video-lock-to-block="false"');

    fireEvent.change(screen.getByRole('combobox', { name: 'Picture-in-picture size' }), {
      target: { value: 'large' },
    });
    fireEvent.change(screen.getByRole('combobox', { name: 'Picture-in-picture shape' }), {
      target: { value: 'wide' },
    });
    fireEvent.change(screen.getByRole('combobox', { name: 'Picture-in-picture position' }), {
      target: { value: 'top-left' },
    });
    expect(latestSource).toContain('data-squisq-video-pip-size="large"');
    expect(latestSource).toContain('data-squisq-video-pip-shape="wide"');
    expect(latestSource).toContain('data-squisq-video-pip-position="top-left"');
  });

  it('turns a video written as a link into a media tag when it is placed', () => {
    render(
      <EditorProvider
        initialMarkdown={'# Intro {[duration=12]}\n\n![Harbor tour](video/rec.webm)\n\nBody.\n'}
        initialView="wysiwyg"
        mediaEditRenders={
          {
            sync: vi.fn(),
            subscribe: () => () => {},
            getVersion: () => 0,
            getIndexVersion: () => 0,
            processedAudio: () => undefined,
            collectGarbage: vi.fn(async () => []),
          } as unknown as MediaEditRenderManager
        }
      >
        <SourceProbe />
        <TimelineTrack />
      </EditorProvider>,
    );
    fireEvent.click(screen.getByRole('button', { name: 'Video options for rec' }));
    expect(screen.queryByRole('button', { name: 'Edit clip…' })).toBeNull();
    fireEvent.click(screen.getByRole('button', { name: 'PIP' }));
    expect(screen.queryByRole('button', { name: 'Edit clip…' })).not.toBeNull();
    fireEvent.change(screen.getByRole('combobox', { name: 'Picture-in-picture size' }), {
      target: { value: 'large' },
    });
    expect(latestSource).toBe(
      '# Intro {[duration=12]}\n\n' +
        '{[video src=video/rec.webm title="Harbor tour" placement=picture-in-picture pipSize=large]}' +
        '\n\nBody.\n',
    );
  });

  it('offers no video options for a link among other text, which cannot keep them', () => {
    renderTimeline('# Intro {[duration=12]}\n\nWatch [the tour](video/rec.webm) first.\n');
    expect(screen.queryByRole('button', { name: 'Video options for rec' })).toBeNull();
  });
});

describe('TimelineTrack narration-timed geometry', () => {
  // A caller (EditorShell) passes the narration-timed projection so the bars
  // match what plays. Bar geometry must come from that doc, not the editor's
  // raw parse — otherwise the playhead and the composition disagree.
  it('positions block bars from the passed doc, not the editor context doc', () => {
    const timedDoc = {
      articleId: 't',
      duration: 18,
      audio: { segments: [] },
      blocks: [
        { id: 'b0', title: 'Alpha', startTime: 0, duration: 10, audioSegment: 0 },
        { id: 'b1', title: 'Bravo', startTime: 10, duration: 8, audioSegment: 0 },
      ],
    } as unknown as Doc;

    render(
      <EditorProvider initialMarkdown={'# Intro\n\nbody\n\n# Next\n\nmore\n'} initialView="wysiwyg">
        <TimelineTrack doc={timedDoc} />
      </EditorProvider>,
    );

    // Bars come from the passed doc; the context doc's headings are not used.
    const bravo = screen.getByTitle(/Bravo/).closest('.squisq-timeline-block') as HTMLElement;
    expect(bravo).not.toBeNull();
    // startTime 10s × the default 18px/s ruler scale = 180px.
    expect(bravo.style.left).toBe('180px');
    expect(screen.queryByTitle(/Intro/)).toBeNull();
  });
});

describe('TimelineTrack block-edge drags', () => {
  // All pixel math uses the default 18 px/s ruler scale.
  it('writes a duration pin when a block right edge is dragged', () => {
    renderTimeline();
    const intro = screen.getByTitle(/Intro/) as HTMLElement;
    const edge = intro.querySelector('.squisq-timeline-edge--right') as HTMLElement;

    firePointer(edge, 'pointerdown', 300);
    firePointer(window, 'pointermove', 336); // +36px = +2s
    firePointer(window, 'pointerup', 336);

    expect(latestSource.split('\n')[0]).toBe('# Intro {[duration=14]}');
  });

  it('live-previews the ripple: the following bar tracks the dragged edge', () => {
    renderTimeline();
    const intro = screen.getByTitle(/Intro/) as HTMLElement;
    const next = screen.getByTitle(/Next/) as HTMLElement;
    expect(next.style.left).toBe(`${12 * 18}px`);

    const edge = intro.querySelector('.squisq-timeline-edge--right') as HTMLElement;
    firePointer(edge, 'pointerdown', 300);
    firePointer(window, 'pointermove', 336); // +2s
    // The dragged bar previews at 14s and the next bar follows its end — the
    // same contiguous layout the committed narration ripple produces, so the
    // preview is WYSIWYG rather than a re-flow the commit walks back.
    expect(intro.style.width).toBe(`${14 * 18}px`);
    expect(next.style.left).toBe(`${14 * 18}px`);
    firePointer(window, 'pointerup', 336);
  });

  it('dragging a block left edge resizes the previous block (boundary move)', () => {
    renderTimeline();
    const next = screen.getByTitle(/Next/) as HTMLElement;
    const edge = next.querySelector('.squisq-timeline-edge--left') as HTMLElement;

    firePointer(edge, 'pointerdown', 216);
    firePointer(window, 'pointermove', 198); // −18px = −1s
    firePointer(window, 'pointerup', 198);

    expect(latestSource.split('\n')[0]).toBe('# Intro {[duration=11]}');
    // The boundary belongs to the previous block; the dragged block keeps its pin.
    expect(latestSource).toContain('# Next {[duration=8]}');
  });

  it('offers no edge drags on a dynamic-slides document and only clears its pins', () => {
    // A narrated dynamic deck refuses pinned sections, so one stray drag here
    // used to swap the whole video back to the authored blocks.
    const dynamic = [
      '---',
      'squisq-transform: dynamic-slides',
      '---',
      '',
      '# Intro {[duration=12 startTime=1]}',
      '',
      'Body text.',
      '',
      '# Next',
      '',
      'More text.',
      '',
    ].join('\n');
    const { container } = render(
      <EditorProvider initialMarkdown={dynamic} initialView="wysiwyg">
        <SourceProbe />
        <TimelineTrack />
      </EditorProvider>,
    );
    expect(container.querySelector('.squisq-timeline-edge')).toBeNull();

    fireEvent.click(screen.getByRole('button', { name: 'Block options for Next' }));
    expect(screen.queryByRole('checkbox', { name: 'Autotime block' })).toBeNull();
    expect(screen.queryByRole('spinbutton', { name: 'Block duration in seconds' })).toBeNull();
    expect(screen.queryByRole('button', { name: 'Clear pinned timing' })).toBeNull();
    fireEvent.keyDown(document, { key: 'Escape' });

    fireEvent.click(screen.getByRole('button', { name: 'Block options for Intro' }));
    fireEvent.click(screen.getByRole('button', { name: 'Clear pinned timing' }));
    expect(latestSource).toContain('# Intro\n');
    expect(latestSource).not.toContain('duration=');
    expect(latestSource).not.toContain('startTime=');
    expect(screen.queryByRole('button', { name: 'Clear pinned timing' })).toBeNull();
  });

  it('a bare click on a block edge never writes a pin', () => {
    renderTimeline();
    const before = latestSource;
    const intro = screen.getByTitle(/Intro/) as HTMLElement;
    const edge = intro.querySelector('.squisq-timeline-edge--right') as HTMLElement;

    firePointer(edge, 'pointerdown', 300);
    firePointer(window, 'pointerup', 302); // < 4px travel — a click, not a drag

    expect(latestSource).toBe(before);
  });

  it('drops a drag the browser cancels, so a later release cannot commit it', () => {
    renderTimeline();
    const before = latestSource;
    const intro = screen.getByTitle(/Intro/) as HTMLElement;
    const edge = intro.querySelector('.squisq-timeline-edge--right') as HTMLElement;

    firePointer(edge, 'pointerdown', 300);
    firePointer(window, 'pointermove', 336);
    firePointer(window, 'pointercancel', 336);
    firePointer(window, 'pointerup', 336);

    expect(latestSource).toBe(before);
    expect(intro.style.width).toBe(`${12 * 18}px`);
  });
});

describe('TimelineTrack touch', () => {
  afterEach(() => {
    vi.useRealTimers();
  });

  it('a finger swiping across a clip scrolls the track instead of moving the clip', () => {
    vi.useFakeTimers();
    const clip = renderTimeline();
    const before = latestSource;

    fireTouch(clip, 'pointerdown', 100);
    fireTouch(window, 'pointermove', 160); // travels before the long press
    act(() => {
      vi.advanceTimersByTime(1000);
    });
    fireTouch(window, 'pointerup', 160);

    expect(latestSource).toBe(before);
    expect(clip.classList.contains('squisq-timeline-clip--lifted')).toBe(false);
  });

  it('a long press lifts a clip, and the finger then moves it', () => {
    vi.useFakeTimers();
    const clip = renderTimeline();

    fireTouch(clip, 'pointerdown', 100);
    fireTouch(window, 'pointermove', 103); // jitter within the touch slop
    act(() => {
      vi.advanceTimersByTime(400);
    });
    expect(clip.classList.contains('squisq-timeline-clip--lifted')).toBe(true);
    fireTouch(window, 'pointermove', 163);
    fireTouch(window, 'pointerup', 163);

    expect(latestSource).toContain('<video src="video/rec.webm"');
    expect(latestSource).toContain('data-squisq-video-start-at=');
    expect(latestSource).not.toContain('{[video');
  });

  it('a tap on a clip never edits it', () => {
    vi.useFakeTimers();
    const clip = renderTimeline();
    const before = latestSource;

    fireTouch(clip, 'pointerdown', 100);
    fireTouch(window, 'pointerup', 106); // inside the wider touch slop

    expect(latestSource).toBe(before);
  });

  it('a second finger cannot hijack or end a block-edge drag', () => {
    renderTimeline();
    const intro = screen.getByTitle(/Intro/) as HTMLElement;
    const edge = intro.querySelector('.squisq-timeline-edge--right') as HTMLElement;

    // Block edges are dedicated handles: a finger grabs them at once.
    fireTouch(edge, 'pointerdown', 300, { pointerId: 1 });
    fireTouch(window, 'pointermove', 400, { pointerId: 2 });
    fireTouch(window, 'pointerup', 400, { pointerId: 2 });
    fireTouch(window, 'pointermove', 336, { pointerId: 1 });
    fireTouch(window, 'pointerup', 336, { pointerId: 1 });

    expect(latestSource.split('\n')[0]).toBe('# Intro {[duration=14]}');
  });
});

describe('TimelineTrack scrubbing', () => {
  // jsdom lays nothing out, so the ruler's left edge (time 0) is clientX 0.
  const playheadLeft = () => screen.getByTestId('timeline-playhead').style.left;

  it('pressing the ruler seeks there and dragging keeps scrubbing until cancelled', () => {
    renderTimeline();
    const ruler = screen.getByTestId('timeline-ruler');

    fireTouch(ruler, 'pointerdown', 36);
    expect(playheadLeft()).toBe('36px');
    fireTouch(window, 'pointermove', 90);
    expect(playheadLeft()).toBe('90px');
    fireTouch(window, 'pointercancel', 90);
    fireTouch(window, 'pointermove', 180);
    expect(playheadLeft()).toBe('90px');
  });

  it('pressing the knob lane jumps the playhead there', () => {
    renderTimeline();

    fireTouch(screen.getByTestId('timeline-scrub-lane'), 'pointerdown', 72);
    fireTouch(window, 'pointerup', 72);
    expect(playheadLeft()).toBe('72px');
  });

  it('grabbing the playhead does not jump it; dragging it scrubs', () => {
    renderTimeline();
    const playhead = screen.getByTestId('timeline-playhead');

    fireTouch(playhead, 'pointerdown', 4);
    expect(playheadLeft()).toBe('0px');
    expect(playhead.classList.contains('squisq-timeline-playhead--scrubbing')).toBe(true);
    fireTouch(window, 'pointermove', 54);
    fireTouch(window, 'pointerup', 54);
    expect(playheadLeft()).toBe('54px');
    expect(playhead.classList.contains('squisq-timeline-playhead--scrubbing')).toBe(false);
  });

  it('stops at the end of the document', () => {
    renderTimeline();

    fireTouch(screen.getByTestId('timeline-ruler'), 'pointerdown', 5000);
    fireTouch(window, 'pointerup', 5000);
    expect(playheadLeft()).toBe(`${20 * 18}px`);
  });
});
