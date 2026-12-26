/**
 * Prop-surface tests for the video export components.
 *
 * `playerScript` is unused on the browser export path (frames are captured
 * from a live in-page DocPlayer), so both VideoExportButton and
 * VideoExportModal must accept being rendered without it.
 */

import { describe, it, expect, vi } from 'vitest';
import { fireEvent, render, renderHook } from '@testing-library/react';
import axe from 'axe-core';
import { contrastRatio } from '@bendyline/squisq/schemas';
import { VideoExportButton } from '../VideoExportButton';
import { resolveVideoSaveActionLabel, VideoExportModal } from '../VideoExportModal';
import { useVideoExport } from '../hooks/useVideoExport';
import { minimalDoc } from './videoExportFixtures';

function selectValue(container: HTMLElement, label: string): string {
  return container.querySelector<HTMLSelectElement>(`[aria-label="${label}"]`)!.value;
}

describe('VideoExportButton', () => {
  it('renders without a playerScript prop', () => {
    const { getByRole } = render(<VideoExportButton doc={minimalDoc()} />);
    expect(getByRole('button', { name: 'Export Video' })).toBeTruthy();
  });

  it('accepts a defaultConfig prop', () => {
    const { getByRole } = render(
      <VideoExportButton doc={minimalDoc()} defaultConfig={{ quality: 'high', fps: 30 }} />,
    );
    expect(getByRole('button', { name: 'Export Video' })).toBeTruthy();
  });

  it('does not submit a form it is placed in', () => {
    const onSubmit = vi.fn((event: React.FormEvent) => event.preventDefault());
    const { getByRole } = render(
      <form onSubmit={onSubmit}>
        <VideoExportButton doc={minimalDoc()} />
      </form>,
    );
    fireEvent.click(getByRole('button', { name: 'Export Video' }));
    expect(getByRole('dialog', { name: 'Export Video' })).toBeTruthy();
    expect(onSubmit).not.toHaveBeenCalled();
  });

  it('uses a GIF-specific default label when configured for GIF output', () => {
    const { getByRole } = render(
      <VideoExportButton doc={minimalDoc()} defaultConfig={{ outputFormat: 'gif' }} />,
    );
    expect(getByRole('button', { name: 'Export GIF' })).toBeTruthy();
  });

  it('forwards the requested color scheme to its portaled modal', () => {
    const { getByRole } = render(<VideoExportButton doc={minimalDoc()} colorScheme="dark" />);
    fireEvent.click(getByRole('button', { name: 'Export Video' }));
    expect(document.querySelector('[data-color-scheme="dark"]')).toBeTruthy();
  });

  it('forwards host palette overrides to its portaled modal', () => {
    const { getByRole } = render(
      <VideoExportButton doc={minimalDoc()} uiPalette={{ surface: '#123456' }} />,
    );
    fireEvent.click(getByRole('button', { name: 'Export Video' }));
    const modal = document.querySelector<HTMLElement>('[data-squisq-video-export-modal]');
    expect(modal?.style.background).toBe('rgb(18, 52, 86)');
  });
});

describe('VideoExportModal', () => {
  it('describes the default browser action as saving to Downloads', () => {
    expect(resolveVideoSaveActionLabel('mp4')).toBe('Save MP4 to Downloads');
    expect(resolveVideoSaveActionLabel('gif')).toBe('Save GIF to Downloads');
    expect(resolveVideoSaveActionLabel('mp4', () => 'Save MP4 as...')).toBe('Save MP4 as...');
  });

  it('is dismissed by Escape or its controls, never a stray backdrop click, and has no WCAG A/AA violations', async () => {
    const onClose = vi.fn();
    const { container, getByRole } = render(
      <VideoExportModal doc={minimalDoc()} onClose={onClose} />,
    );
    const dialog = getByRole('dialog', { name: 'Export Video' });
    expect(dialog.getAttribute('aria-modal')).toBe('true');

    const results = await axe.run(dialog, {
      runOnly: { type: 'tag', values: ['wcag2a', 'wcag2aa', 'wcag21a', 'wcag21aa'] },
      rules: { 'color-contrast': { enabled: false } },
    });
    expect(results.violations).toEqual([]);

    // A stray click on the backdrop must not throw away the chosen options.
    fireEvent.click(container.querySelector('[data-color-scheme="light"]')!);
    expect(onClose).not.toHaveBeenCalled();

    // Escape closes it, per the shared modal contract (docs/ACCESSIBILITY_AUDIT.md).
    // While an export runs, or before a finished one is saved, it does not —
    // see videoExportEscape.test.tsx.
    fireEvent.keyDown(document, { key: 'Escape' });
    expect(onClose).toHaveBeenCalledOnce();

    fireEvent.click(getByRole('button', { name: 'Close export dialog' }));
    expect(onClose).toHaveBeenCalledTimes(2);
  });

  it('closes from the explicit Cancel button', () => {
    const onClose = vi.fn();
    const { getByRole } = render(<VideoExportModal doc={minimalDoc()} onClose={onClose} />);

    fireEvent.click(getByRole('button', { name: 'Cancel' }));

    expect(onClose).toHaveBeenCalledOnce();
  });

  it('renders the configure state without a playerScript prop', () => {
    const { container } = render(<VideoExportModal doc={minimalDoc()} onClose={() => {}} />);
    expect(container.textContent).toContain('Export Video');
  });

  it('defaults MP4 export to 30fps', () => {
    const { container } = render(<VideoExportModal doc={minimalDoc()} onClose={() => {}} />);
    expect(selectValue(container, 'Frame Rate')).toBe('30');
  });

  it('shows a configured frame rate that is not one of the usual ones', () => {
    const { container } = render(
      <VideoExportModal doc={minimalDoc()} defaultConfig={{ fps: 25 }} onClose={() => {}} />,
    );
    const rate = container.querySelector<HTMLSelectElement>('[aria-label="Frame Rate"]')!;
    expect(rate.value).toBe('25');
    expect(rate.selectedOptions[0].textContent).toBe('25 fps');

    fireEvent.change(rate, { target: { value: '30' } });
    expect(Array.from(rate.options, (option) => option.value)).toEqual(['10', '15', '24', '30']);
  });

  it.each(['light', 'dark'] as const)('keeps its small text readable in %s mode', (colorScheme) => {
    const { container, getByRole, getByText } = render(
      <VideoExportModal
        doc={minimalDoc()}
        colorScheme={colorScheme}
        defaultConfig={{ outputFormat: 'gif', animationsEnabled: true }}
        onClose={() => {}}
      />,
    );
    const hex = (rgb: string) =>
      `#${rgb
        .match(/\d+/g)!
        .map((part) => Number(part).toString(16).padStart(2, '0'))
        .join('')}`;
    const modal = container.querySelector<HTMLElement>('[data-squisq-video-export-modal]')!;
    const muted = getByText(/Disabling motion/);
    const primary = getByRole('button', { name: 'Export GIF' });
    expect(
      contrastRatio(hex(muted.style.color), hex(modal.style.background)),
    ).toBeGreaterThanOrEqual(4.5);
    expect(
      contrastRatio(hex(primary.style.color), hex(primary.style.background)),
    ).toBeGreaterThanOrEqual(4.5);
  });

  it('seeds the initial selections from defaultConfig', () => {
    const { container } = render(
      <VideoExportModal
        doc={minimalDoc()}
        defaultConfig={{
          quality: 'high',
          fps: 30,
          orientation: 'portrait',
          captionMode: 'standard',
        }}
        onClose={() => {}}
      />,
    );
    // No ffmpeg.wasm core configured: MP4 is the only format, so no picker.
    expect(container.querySelector('[aria-label="Format"]')).toBeNull();
    expect(selectValue(container, 'Quality')).toBe('high');
    expect(selectValue(container, 'Frame Rate')).toBe('30');
    expect(selectValue(container, 'Orientation')).toBe('portrait');
    expect(selectValue(container, 'Captions')).toBe('standard');
    expect(selectValue(container, 'Animations and transitions')).toBe('enabled');
    expect(
      (container.querySelector('[aria-label="Include audio"]') as HTMLInputElement).checked,
    ).toBe(true);
    expect(selectValue(container, 'Preset')).toBe('custom');
    expect(container.textContent).toContain('Include audio');
    expect(container.textContent).not.toContain('Best effort');
  });

  it('normalizes the internal best-effort policy to the simple include-audio choice', () => {
    const { container } = render(
      <VideoExportModal
        doc={minimalDoc()}
        defaultConfig={{ audioPolicy: 'best-effort' }}
        onClose={() => {}}
      />,
    );
    const checkbox = container.querySelector('[aria-label="Include audio"]') as HTMLInputElement;
    expect(checkbox.checked).toBe(true);
    fireEvent.click(checkbox);
    expect(checkbox.checked).toBe(false);
  });

  it('defaults GIF export to 10fps, standard captions, and animations disabled', () => {
    const { container, getByRole } = render(
      <VideoExportModal
        doc={minimalDoc()}
        defaultConfig={{ outputFormat: 'gif' }}
        onClose={() => {}}
      />,
    );

    expect(getByRole('heading', { name: 'Export Animated GIF' })).toBeTruthy();
    expect(selectValue(container, 'Frame Rate')).toBe('10');
    expect(selectValue(container, 'Animations and transitions')).toBe('disabled');
    expect(selectValue(container, 'Captions')).toBe('standard');
    expect(container.textContent).toContain('Landscape (960 × 540)');
    expect(getByRole('button', { name: 'Export GIF' })).toBeTruthy();
  });

  it('offers Animated GIF only when the host configured an ffmpeg.wasm core', () => {
    const bare = render(<VideoExportModal doc={minimalDoc()} onClose={() => {}} />);
    expect(bare.container.querySelector('[aria-label="Format"]')).toBeNull();
    expect(bare.container.textContent).not.toContain('Animated GIF');
    bare.unmount();

    const withCore = render(
      <VideoExportModal
        doc={minimalDoc()}
        defaultConfig={{ ffmpegWasm: { coreURL: '/ffmpeg/ffmpeg-core.js' } }}
        onClose={() => {}}
      />,
    );
    const format = withCore.container.querySelector('[aria-label="Format"]') as HTMLSelectElement;
    expect(format.value).toBe('mp4');
    expect(Array.from(format.options, (option) => option.value)).toEqual(['mp4', 'gif']);
  });

  it('applies format recommendations when the format selection changes', () => {
    const { container } = render(
      <VideoExportModal
        doc={minimalDoc()}
        defaultConfig={{ ffmpegWasm: { coreURL: '/ffmpeg/ffmpeg-core.js' } }}
        onClose={() => {}}
      />,
    );
    const format = container.querySelector('[aria-label="Format"]')!;
    fireEvent.change(format, {
      target: { value: 'gif' },
    });

    expect(selectValue(container, 'Frame Rate')).toBe('10');
    expect(selectValue(container, 'Animations and transitions')).toBe('disabled');
    expect(selectValue(container, 'Captions')).toBe('standard');

    fireEvent.change(format, {
      target: { value: 'mp4' },
    });

    expect(selectValue(container, 'Frame Rate')).toBe('30');
    expect(selectValue(container, 'Animations and transitions')).toBe('enabled');
    expect(selectValue(container, 'Captions')).toBe('off');
  });

  it('preserves an explicit captions-off override for GIF export', () => {
    const { container } = render(
      <VideoExportModal
        doc={minimalDoc()}
        defaultConfig={{ outputFormat: 'gif', captionMode: 'off' }}
        onClose={() => {}}
      />,
    );

    expect(selectValue(container, 'Captions')).toBe('off');
  });

  it('applies dark colors to the modal surface and native controls', () => {
    const { container } = render(
      <VideoExportModal doc={minimalDoc()} colorScheme="dark" onClose={() => {}} />,
    );
    const overlay = container.querySelector('[data-color-scheme="dark"]');
    const modal = overlay?.firstElementChild as HTMLElement | null;
    const select = container.querySelector('select');
    expect(modal?.style.colorScheme).toBe('dark');
    expect(modal?.style.background).toBe('rgb(17, 24, 39)');
    expect(select?.style.colorScheme).toBe('dark');
  });

  it('applies host palette overrides to the dialog, controls, and primary action', () => {
    const { container, getByRole } = render(
      <VideoExportModal
        doc={minimalDoc()}
        uiPalette={{
          surface: '#123456',
          control: '#234567',
          primary: '#345678',
          primaryBorder: '#456789',
          primaryText: '#f1f2f3',
        }}
        onClose={() => {}}
      />,
    );
    const modal = container.querySelector<HTMLElement>('[data-squisq-video-export-modal]');
    const select = container.querySelector<HTMLSelectElement>('select');
    const primary = getByRole('button', { name: 'Export Video' });
    expect(modal?.style.background).toBe('rgb(18, 52, 86)');
    expect(select?.style.background).toBe('rgb(35, 69, 103)');
    expect(primary.style.background).toBe('rgb(52, 86, 120)');
    expect(primary.style.borderColor).toBe('rgb(69, 103, 137)');
    expect(primary.style.color).toBe('rgb(241, 242, 243)');
  });

  it('accepts a host save flow and action-label formatter', () => {
    const saveOutput = vi.fn();
    const { container } = render(
      <VideoExportModal
        doc={minimalDoc()}
        saveOutput={saveOutput}
        saveActionLabel={(format) => `Save ${format.toUpperCase()} as...`}
        onClose={() => {}}
      />,
    );

    expect(container.textContent).toContain('Export Video');
  });
});

describe('useVideoExport result shape', () => {
  it('exposes the additive audio result fields, defaulted for idle', () => {
    const { result } = renderHook(() => useVideoExport());
    expect(result.current.outputFormat).toBe('mp4');
    expect(result.current.outputBlob).toBeNull();
    expect(result.current.audioIncluded).toBe(false);
    expect(result.current.audioSkippedReason).toBeNull();
  });
});
