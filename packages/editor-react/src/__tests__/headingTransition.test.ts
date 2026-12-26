import { describe, it, expect } from 'vitest';
import { markdownToDoc } from '@bendyline/squisq/doc';
import { parseMarkdown } from '@bendyline/squisq/markdown';
import {
  readHeadingLineTransition,
  setHeadingLineTransition,
  readBlockAttrsTransition,
  setHeadingAttrsTransition,
  EMPTY_TRANSITION,
} from '../headingTransition';

describe('readHeadingLineTransition', () => {
  it('returns empty for a plain heading', () => {
    expect(readHeadingLineTransition('## Tips')).toEqual(EMPTY_TRANSITION);
  });

  it('returns empty for a non-heading line', () => {
    expect(readHeadingLineTransition('Just a paragraph')).toEqual(EMPTY_TRANSITION);
  });

  it('reads transition from a Pandoc block', () => {
    expect(readHeadingLineTransition('## Tips {transition=fade}')).toEqual({
      type: 'fade',
      direction: '',
      duration: '',
    });
  });

  it('reads type, direction and duration together', () => {
    expect(
      readHeadingLineTransition(
        '## Tips {transition=push transitionDirection=left transitionDuration=0.7}',
      ),
    ).toEqual({ type: 'push', direction: 'left', duration: '0.7' });
  });

  it('reads a hand-typed transition from the {[…]} template params', () => {
    expect(readHeadingLineTransition('## Tips {[title transition=zoom]}')).toEqual({
      type: 'zoom',
      direction: '',
      duration: '',
    });
  });

  it('reads a transition from a param-only {[…]} annotation', () => {
    expect(readHeadingLineTransition('## Tips {[transition=zoom]}')).toEqual({
      type: 'zoom',
      direction: '',
      duration: '',
    });
  });

  it('prefers the Pandoc block over the template params when both set it', () => {
    expect(
      readHeadingLineTransition('## Tips {transition=fade} {[title transition=zoom]}'),
    ).toEqual({ type: 'fade', direction: '', duration: '' });
  });
});

describe('setHeadingLineTransition', () => {
  it('adds a squiggly annotation to a plain heading', () => {
    expect(setHeadingLineTransition('## Tips', { type: 'fade', direction: '', duration: '' })).toBe(
      '## Tips {[transition=fade]}',
    );
  });

  it('folds into an existing {[…]} template annotation', () => {
    expect(
      setHeadingLineTransition('## Tips {[title]}', { type: 'fade', direction: '', duration: '' }),
    ).toBe('## Tips {[title transition=fade]}');
  });

  it('includes direction and duration when present', () => {
    expect(
      setHeadingLineTransition('## Tips', { type: 'push', direction: 'up', duration: '1.2' }),
    ).toBe('## Tips {[transition=push transitionDirection=up transitionDuration=1.2]}');
  });

  it('migrates an existing Pandoc transition, preserving other params and the id', () => {
    expect(
      setHeadingLineTransition('## Tips {#intro transition=fade x=10}', {
        type: 'zoom',
        direction: '',
        duration: '',
      }),
    ).toBe('## Tips {#intro x=10} {[transition=zoom]}');
  });

  it('migrates into an existing template annotation without duplicating channels', () => {
    expect(
      setHeadingLineTransition('## Tips {#intro transition=fade} {[title color=blue]}', {
        type: 'zoom',
        direction: '',
        duration: '',
      }),
    ).toBe('## Tips {#intro} {[title color=blue transition=zoom]}');
  });

  it('removes the transition (and an empty block) when set to none', () => {
    expect(setHeadingLineTransition('## Tips {transition=fade}', EMPTY_TRANSITION)).toBe('## Tips');
  });

  it('keeps a non-empty Pandoc block when only the transition is cleared', () => {
    expect(setHeadingLineTransition('## Tips {#intro transition=fade}', EMPTY_TRANSITION)).toBe(
      '## Tips {#intro}',
    );
  });

  it('drops direction/duration when the type is cleared', () => {
    expect(
      setHeadingLineTransition(
        '## Tips {transition=push transitionDirection=left}',
        EMPTY_TRANSITION,
      ),
    ).toBe('## Tips');
  });

  it('round-trips through read', () => {
    const next = { type: 'wipe', direction: 'right', duration: '0.5' };
    const line = setHeadingLineTransition('## Tips {[title]}', next);
    expect(readHeadingLineTransition(line)).toEqual(next);
  });

  it('keeps the template when the tag comes before the {#id} block', () => {
    const line = '## Dock crew {[factCard transition=fade]} {#dock-crew duration=6}';
    expect(readHeadingLineTransition(line).type).toBe('fade');

    const zoomed = setHeadingLineTransition(line, { type: 'zoom', direction: '', duration: '' });
    expect(zoomed).toBe('## Dock crew {#dock-crew duration=6} {[factCard transition=zoom]}');
    const block = markdownToDoc(parseMarkdown(`${zoomed}\n\nBody.\n`)).blocks[0];
    expect(block).toMatchObject({ template: 'factCard', title: 'Dock crew' });

    expect(setHeadingLineTransition(line, EMPTY_TRANSITION)).toBe(
      '## Dock crew {#dock-crew duration=6} {[factCard]}',
    );
  });

  it('writes inside the closing hashes of a closed heading', () => {
    const fade = { type: 'fade', direction: '', duration: '' };
    expect(setHeadingLineTransition('## Tips ##', fade)).toBe('## Tips {[transition=fade]}');
    expect(setHeadingLineTransition('## Tips {[title]} ##', fade)).toBe(
      '## Tips {[title transition=fade]}',
    );
    expect(setHeadingLineTransition('## Learn C#', fade)).toBe('## Learn C# {[transition=fade]}');
  });

  it('keeps the carriage return of a CRLF line', () => {
    const fade = { type: 'fade', direction: '', duration: '' };
    expect(setHeadingLineTransition('## Tips {[title]}\r', fade)).toBe(
      '## Tips {[title transition=fade]}\r',
    );
    expect(readHeadingLineTransition('## Tips {[transition=fade]}\r').type).toBe('fade');
  });

  it('leaves non-heading lines untouched', () => {
    expect(
      setHeadingLineTransition('paragraph', { type: 'fade', direction: '', duration: '' }),
    ).toBe('paragraph');
  });
});

describe('block-attrs (WYSIWYG) helpers', () => {
  it('reads from the dataBlockAttrs inner', () => {
    expect(readBlockAttrsTransition('#intro transition=fade', null)).toEqual({
      type: 'fade',
      direction: '',
      duration: '',
    });
  });

  it('reads a hand-typed transition from dataTemplateParams', () => {
    expect(readBlockAttrsTransition(null, 'transition=zoom x=1')).toEqual({
      type: 'zoom',
      direction: '',
      duration: '',
    });
  });

  it('writes transition edits to dataTemplateParams by default', () => {
    expect(
      setHeadingAttrsTransition(null, null, { type: 'fade', direction: '', duration: '' }),
    ).toEqual({
      blockAttrsInner: null,
      templateParams: 'transition=fade',
    });
  });

  it('migrates legacy dataBlockAttrs transitions to dataTemplateParams', () => {
    expect(
      setHeadingAttrsTransition('#intro transition=fade', 'color=blue', {
        type: 'zoom',
        direction: '',
        duration: '',
      }),
    ).toEqual({
      blockAttrsInner: '#intro',
      templateParams: 'color=blue transition=zoom',
    });
  });

  it('clears transitions from both WYSIWYG channels', () => {
    expect(
      setHeadingAttrsTransition('#intro transition=fade', 'transition=zoom', EMPTY_TRANSITION),
    ).toEqual({
      blockAttrsInner: '#intro',
      templateParams: null,
    });
  });
});
