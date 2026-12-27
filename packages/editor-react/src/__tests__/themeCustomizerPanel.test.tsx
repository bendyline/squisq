import { StrictMode, useState } from 'react';
import { cleanup, fireEvent, render, screen } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import type { Theme } from '@bendyline/squisq/schemas';
import { compileTheme, resolveTheme } from '@bendyline/squisq/schemas';
import { ThemeCustomizerPanel } from '../ThemeCustomizerPanel';

const { inferMock } = vi.hoisted(() => ({ inferMock: vi.fn() }));
vi.mock('@bendyline/squisq-formats/infer', () => ({ inferThemeFromFile: inferMock }));

const brandTheme = compileTheme({
  id: 'custom-brand',
  name: 'Brand',
  seedColors: { primary: '#4472c4' },
  colorSchemes: { accent1: { bg: '#000001', text: '#fffffe', accent: '#4472c4' } },
});

/** A host that stores every edit back into `value`, and the panel open on it. */
function openPanel(initial: Theme | null, onSave?: (theme: Theme) => void) {
  const themes: Theme[] = [];
  function Host() {
    const [value, setValue] = useState<Theme | null>(initial);
    return (
      <ThemeCustomizerPanel
        value={value}
        onChange={(theme) => {
          themes.push(theme);
          setValue(theme);
        }}
        onSave={onSave}
      />
    );
  }
  render(
    <StrictMode>
      <Host />
    </StrictMode>,
  );
  fireEvent.click(screen.getByRole('button', { name: 'Customize theme' }));
  return themes;
}

const last = (themes: Theme[]): Theme | undefined => themes[themes.length - 1];

function rename(name: string) {
  fireEvent.change(screen.getByLabelText('Theme name'), { target: { value: name } });
}

const initialViewport = {
  width: window.innerWidth,
  height: window.innerHeight,
};

describe('ThemeCustomizerPanel', () => {
  afterEach(() => {
    cleanup();
    Object.defineProperties(window, {
      innerWidth: { configurable: true, value: initialViewport.width },
      innerHeight: { configurable: true, value: initialViewport.height },
    });
  });

  it('clamps the popover inside a narrow viewport', () => {
    Object.defineProperties(window, {
      innerWidth: { configurable: true, value: 151 },
      innerHeight: { configurable: true, value: 800 },
    });

    const { container } = render(
      <ThemeCustomizerPanel value={null} onChange={() => undefined} triggerLabel="Theme..." />,
    );
    const customizer = container.querySelector<HTMLElement>('.squisq-theme-customizer')!;
    vi.spyOn(customizer, 'getBoundingClientRect').mockReturnValue(new DOMRect(17, 12, 77, 28));

    fireEvent.click(screen.getByRole('button', { name: 'Customize theme' }));

    const dialog = screen.getByRole('dialog', { name: 'Customize theme' });
    expect(dialog.style.position).toBe('fixed');
    expect(dialog.style.left).toBe('8px');
    expect(dialog.style.top).toBe('40px');
    expect(dialog.style.width).toBe('135px');
    expect(dialog.style.maxHeight).toBe('748px');
  });

  it('closes on Escape and returns focus to its trigger', () => {
    render(<ThemeCustomizerPanel value={null} onChange={() => undefined} />);
    const trigger = screen.getByRole('button', { name: 'Customize theme' });
    fireEvent.click(trigger);

    fireEvent.keyDown(document, { key: 'Escape' });

    expect(screen.queryByRole('dialog', { name: 'Customize theme' })).toBeNull();
    expect(document.activeElement).toBe(trigger);
  });

  it('keeps the accents of an imported file through later edits', async () => {
    inferMock.mockResolvedValue({
      theme: brandTheme,
      extraction: { sourceFormat: 'pptx', colorMap: {}, warnings: [] },
      layouts: [],
      warnings: [],
    });
    const themes = openPanel(null);
    fireEvent.change(screen.getByLabelText('Import theme from file'), {
      target: { files: [new File([new Uint8Array([0x50, 0x4b, 3, 4])], 'brand.pptx')] },
    });
    await vi.waitFor(() => expect(last(themes)?.name).toBe('Brand'));

    rename('Brand 2');
    expect(last(themes)).toMatchObject({ name: 'Brand 2' });
    expect(last(themes)!.colorSchemes).toEqual(brandTheme.colorSchemes);
  });

  it('changes only what was edited in a saved theme', () => {
    const saved = compileTheme(
      {
        id: 'custom-brand',
        name: 'Brand',
        colorSchemes: brandTheme.colorSchemes,
        style: { borderRadius: 11 },
      },
      { base: resolveTheme('cinematic') },
    );
    const themes = openPanel(saved);
    rename('Brand 2');
    expect(last(themes)).toEqual({ ...saved, name: 'Brand 2' });
  });

  it('tells the host about each edit once', () => {
    const themes = openPanel(brandTheme);
    for (const name of ['A', 'Ab', 'Abc']) rename(name);
    expect(themes.map((theme) => theme.name)).toEqual(['A', 'Ab', 'Abc']);
  });

  it('contrast changes the colors of the theme', () => {
    const themes = openPanel(brandTheme);
    for (const value of ['high', 'subtle']) {
      fireEvent.change(screen.getByLabelText('Contrast'), { target: { value } });
    }
    const [high, subtle] = themes.map((theme) => theme.colors.highlight);
    expect(high).not.toBe(subtle);
  });

  it('keeps the first choice in the form when the host stores it', () => {
    openPanel(null);
    const contrast = screen.getByLabelText<HTMLSelectElement>('Contrast');
    fireEvent.change(contrast, { target: { value: 'high' } });
    expect(contrast.value).toBe('high');
  });

  it('says why a theme cannot be saved', () => {
    const onSave = vi.fn();
    openPanel(brandTheme, onSave);
    fireEvent.change(screen.getByLabelText('Primary hex value'), { target: { value: '#31' } });
    fireEvent.click(screen.getByText('Save'));
    expect(screen.getByRole('alert').textContent).toMatch(/Primary.*#31/);
    expect(onSave).not.toHaveBeenCalled();

    fireEvent.change(screen.getByLabelText('Primary hex value'), { target: { value: '#3182ce' } });
    expect(screen.queryByRole('alert')).toBeNull();
    fireEvent.click(screen.getByText('Save'));
    expect(onSave).toHaveBeenCalledTimes(1);
  });
});
