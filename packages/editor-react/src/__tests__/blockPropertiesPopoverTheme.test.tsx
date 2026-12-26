import { fireEvent, render, screen, waitFor } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { BlockPropertiesPopover } from '../BlockPropertiesPopover';
import { TRANSITION_FLYOUT_PORTAL_ID } from '../TransitionPicker';

describe('BlockPropertiesPopover theme propagation', () => {
  it('copies dark mode and the document accent onto both portal roots', async () => {
    render(
      <BlockPropertiesPopover
        anchorRect={new DOMRect(20, 20, 20, 20)}
        blockAttrs={null}
        templateParams={null}
        colorScheme="dark"
        accentColor="#c2410c"
        onChange={vi.fn()}
        onAnnotationChange={vi.fn()}
        onClose={vi.fn()}
      />,
    );

    const panel = screen.getByRole('dialog', { name: 'Block properties' });
    expect(panel.getAttribute('data-theme')).toBe('dark');
    expect(panel.style.getPropertyValue('--squisq-block-props-accent')).toBe('#c2410c');

    fireEvent.click(screen.getByRole('button', { name: /Transition:/ }));

    await waitFor(() => {
      const flyout = document.getElementById(TRANSITION_FLYOUT_PORTAL_ID);
      expect(flyout?.getAttribute('data-theme')).toBe('dark');
      expect(flyout?.style.getPropertyValue('--squisq-block-props-accent')).toBe('#c2410c');
    });
  });
});

describe('BlockPropertiesPopover', () => {
  afterEach(() => vi.restoreAllMocks());

  function open(
    attrs: { blockAttrs?: string; templateParams?: string },
    anchorRect = new DOMRect(20, 20, 20, 20),
  ) {
    const spies = { onChange: vi.fn(), onAnnotationChange: vi.fn(), onClose: vi.fn() };
    render(
      <BlockPropertiesPopover
        anchorRect={anchorRect}
        blockAttrs={attrs.blockAttrs ?? null}
        templateParams={attrs.templateParams ?? null}
        {...spies}
      />,
    );
    return spies;
  }
  const field = (name: string) => screen.getByRole<HTMLInputElement>('spinbutton', { name });

  it.each([
    [{ templateParams: 'duration=8 startTime=3' }, '8', '3'],
    [{ blockAttrs: 'duration=1:30 startTime=1500ms' }, '90', '1.5'],
    [{ blockAttrs: 'duration=8', templateParams: 'duration=5' }, '8', ''],
  ])('shows the timing core reads from %j', (attrs, duration, startTime) => {
    open(attrs);
    expect(field('Block duration in seconds').value).toBe(duration);
    expect(field('Block start time in seconds').value).toBe(startTime);
  });

  it('changes and clears timing where the author wrote it', () => {
    const { onChange, onAnnotationChange } = open({
      blockAttrs: '#intro duration=4',
      templateParams: 'duration=8 mood="very calm" big',
    });
    const duration = field('Block duration in seconds');
    fireEvent.change(duration, { target: { value: '' } });
    expect(onAnnotationChange).toHaveBeenLastCalledWith({
      blockAttrsInner: '#intro',
      templateParams: 'mood="very calm" big',
    });
    fireEvent.change(duration, { target: { value: '12' } });
    expect(onAnnotationChange).toHaveBeenLastCalledWith({
      blockAttrsInner: '#intro',
      templateParams: 'mood="very calm" big duration=12',
    });
    expect(onChange).not.toHaveBeenCalled();
  });

  it('keeps the zeros of a build time while it is typed', () => {
    const { onAnnotationChange } = open({ templateParams: 'build=items' });
    const time = field('Build entrance duration in seconds');
    for (const typed of ['1', '1.0', '1.05']) {
      fireEvent.change(time, { target: { value: typed } });
      expect(time.value).toBe(typed);
    }
    expect(onAnnotationChange).toHaveBeenLastCalledWith({
      blockAttrsInner: null,
      templateParams: 'build=items buildDuration=1.05',
    });
  });

  it('closes only the transition list on the first Escape', () => {
    const { onClose } = open({});
    fireEvent.click(screen.getByRole('button', { name: /Transition:/ }));
    fireEvent.keyDown(screen.getByRole('searchbox'), { key: 'Escape' });
    expect(document.getElementById(TRANSITION_FLYOUT_PORTAL_ID)).toBeNull();
    expect(onClose).not.toHaveBeenCalled();
    fireEvent.keyDown(document.body, { key: 'Escape' });
    expect(onClose).toHaveBeenCalledTimes(1);
  });

  it.each([
    ['above the badge when only that side holds it', 500, 320, { top: 172, maxHeight: 486 }],
    ['scrolling on the roomier side when neither does', 300, 420, { top: 326, maxHeight: 366 }],
  ])('is placed again %s once Build adds its rows', (_name, badgeTop, height, placed) => {
    vi.stubGlobal('innerHeight', 700);
    const panelHeight = vi.spyOn(HTMLElement.prototype, 'scrollHeight', 'get');
    panelHeight.mockReturnValue(160);
    open({}, new DOMRect(20, badgeTop, 20, 20));
    const panel = screen.getByRole('dialog', { name: 'Block properties' });
    panelHeight.mockReturnValue(height);
    fireEvent.change(screen.getByRole('combobox', { name: 'Build' }), {
      target: { value: 'items' },
    });
    vi.unstubAllGlobals();
    expect({
      top: Number.parseFloat(panel.style.top),
      maxHeight: Number.parseFloat(panel.style.maxHeight),
    }).toEqual(placed);
    expect(panel.style.overflowY).toBe('auto');
  });
});
