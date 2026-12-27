/**
 * CustomThemeDialog — the designer modal. Verifies live-preview `onChange`,
 * the two save targets, and that adding an accent yields `colorSchemes`.
 */

import { StrictMode, useState } from 'react';
import { afterEach, describe, it, expect, vi } from 'vitest';
import { cleanup, render, screen, fireEvent } from '@testing-library/react';
import type { Theme } from '@bendyline/squisq/schemas';
import { compileTheme, resolveTheme } from '@bendyline/squisq/schemas';
import { CustomThemeDialog } from '../CustomThemeDialog';
import { CustomThemeProvider } from '../CustomThemeContext';
import { useEscapeDismissal } from '../../useEscapeDismissal';

afterEach(cleanup);

function OpenMenu({ onDismiss }: { onDismiss: () => void }) {
  useEscapeDismissal(true, onDismiss);
  return null;
}

/** Open `value`, act on the pane, and return the theme "Save to document" hands over. */
function savedAfter(value: Theme | null, act: () => void = () => {}): Theme {
  const onSave = vi.fn();
  render(<CustomThemeDialog value={value} onSave={onSave} onClose={() => {}} />);
  act();
  fireEvent.click(screen.getByText('Save to document'));
  expect(onSave).toHaveBeenCalledTimes(1);
  return onSave.mock.calls[0][0] as Theme;
}

const brandScheme = { bg: '#000001', text: '#fffffe', accent: '#4472c4' };
const brandTheme = compileTheme({
  id: 'custom-brand',
  name: 'Brand',
  seedColors: { primary: '#4472c4' },
  colorSchemes: { accent1: brandScheme },
});

describe('CustomThemeDialog', () => {
  it('edits the name, previews live, and saves a compiled theme to the document', () => {
    const onSave = vi.fn();
    const onChange = vi.fn();
    render(
      <CustomThemeDialog value={null} onChange={onChange} onSave={onSave} onClose={() => {}} />,
    );

    fireEvent.change(screen.getByLabelText('Theme name'), { target: { value: 'Brandy' } });
    expect(onChange).toHaveBeenCalled(); // live preview fired

    fireEvent.click(screen.getByText('Save to document'));
    expect(onSave).toHaveBeenCalledTimes(1);
    const [theme, target] = onSave.mock.calls[0];
    expect(target).toBe('doc');
    expect(theme.name).toBe('Brandy');
    expect(theme.schemaVersion).toBe('1');
    expect(theme.id).toMatch(/^custom-/);
  });

  it('saves to the library via the library button', () => {
    const onSave = vi.fn();
    render(<CustomThemeDialog value={null} onSave={onSave} onClose={() => {}} />);
    fireEvent.click(screen.getByText('Save to library'));
    expect(onSave.mock.calls[0][1]).toBe('library');
  });

  it('adding an accent produces colorSchemes in the compiled theme', () => {
    const onSave = vi.fn();
    render(<CustomThemeDialog value={null} onSave={onSave} onClose={() => {}} />);
    fireEvent.click(screen.getByText('+ Add accent'));
    fireEvent.click(screen.getByText('Save to document'));
    const theme = onSave.mock.calls[0][0];
    expect(Object.keys(theme.colorSchemes)).toEqual(['accent1']);
  });

  it('gives an accent added after a removal its own key', () => {
    const theme = savedAfter(brandTheme, () => {
      fireEvent.click(screen.getByText('+ Add accent'));
      fireEvent.change(screen.getByLabelText('Accent 2 hex value'), {
        target: { value: '#00ff00' },
      });
      fireEvent.click(screen.getByLabelText('Remove accent 1'));
      fireEvent.click(screen.getByText('+ Add accent'));
    });
    const accents = Object.values(theme.colorSchemes).map((s) => s.accent);
    expect(accents).toEqual(['#00ff00', '#63b3ed']);
  });

  it('saves no color schemes after every accent is removed', () => {
    const theme = savedAfter(brandTheme, () =>
      fireEvent.click(screen.getByLabelText('Remove accent 1')),
    );
    expect(theme.colorSchemes).toEqual({});
  });

  it('keeps the background and text of a scheme whose accent was not recolored', () => {
    const theme = savedAfter(brandTheme, () => {
      fireEvent.click(screen.getByText('+ Add accent'));
      fireEvent.change(screen.getByLabelText('Theme name'), { target: { value: 'Brand 2' } });
    });
    expect(theme.colorSchemes.accent1).toEqual(brandScheme);
  });

  it('keeps what the pane does not show of a theme written by hand', () => {
    const theme: Theme = {
      ...resolveTheme('cinematic'),
      id: 'custom-cinema',
      name: 'Cinema',
      basedOn: 'cinematic',
      persistentLayers: undefined,
      style: { ...resolveTheme('cinematic').style, borderRadius: 11, overlayOpacity: 0.33 },
      colors: { ...resolveTheme('cinematic').colors, warning: '#123456', textMuted: '#abcdef' },
    };
    expect(savedAfter(theme)).toEqual(theme);
    cleanup();

    const edited = savedAfter(theme, () =>
      fireEvent.change(screen.getByLabelText('Primary hex value'), {
        target: { value: '#00aa88' },
      }),
    );
    expect(edited.colors).toEqual({ ...theme.colors, primary: '#00aa88' });
    expect(edited.seedColors?.primary).toBe('#00aa88');
    expect(edited.style).toEqual(theme.style);
  });

  it('gives a new theme an id no other custom theme uses', () => {
    const existing = compileTheme({ id: 'custom-my-theme', name: 'My Theme' });
    const onSave = vi.fn();
    const pane = (value: Theme | null) => (
      <CustomThemeProvider docThemes={[existing]} onDocThemesChange={() => {}}>
        <CustomThemeDialog value={value} onSave={onSave} onClose={() => {}} />
      </CustomThemeProvider>
    );
    const { unmount } = render(pane(null));
    fireEvent.click(screen.getByText('Save to document'));
    expect(onSave.mock.lastCall![0]).toMatchObject({ id: 'custom-my-theme-2', name: 'My Theme' });
    unmount();

    render(pane(existing));
    fireEvent.click(screen.getByText('Save to document'));
    expect(onSave.mock.lastCall![0].id).toBe('custom-my-theme');
  });

  it('leaves Escape to an open menu, and to whatever has focus outside the pane', () => {
    const onClose = vi.fn();
    const onDismiss = vi.fn();
    const pane = <CustomThemeDialog value={null} onSave={() => {}} onClose={onClose} />;
    const { rerender } = render(
      <>
        {pane}
        <OpenMenu onDismiss={onDismiss} />
      </>,
    );
    fireEvent.keyDown(screen.getByLabelText('Theme name'), { key: 'Escape' });
    expect(onDismiss).toHaveBeenCalledTimes(1);
    expect(onClose).not.toHaveBeenCalled();

    rerender(<>{pane}</>);
    fireEvent.keyDown(document.body, { key: 'Escape' });
    expect(onClose).not.toHaveBeenCalled();
    fireEvent.keyDown(screen.getByLabelText('Theme name'), { key: 'Escape' });
    expect(onClose).toHaveBeenCalledTimes(1);
  });

  it('does not take Escape away from a menu that was open before the pane', () => {
    const onClose = vi.fn();
    const onDismiss = vi.fn();
    render(
      <>
        <OpenMenu onDismiss={onDismiss} />
        <CustomThemeDialog value={null} onSave={() => {}} onClose={onClose} />
      </>,
    );
    fireEvent.keyDown(document.body, { key: 'Escape' });
    expect(onDismiss).toHaveBeenCalledTimes(1);
    expect(onClose).not.toHaveBeenCalled();
  });

  it('says why a theme cannot be saved', () => {
    const onSave = vi.fn();
    render(<CustomThemeDialog value={brandTheme} onSave={onSave} onClose={() => {}} />);
    const name = screen.getByLabelText('Theme name');
    fireEvent.change(name, { target: { value: '' } });
    expect(screen.queryByRole('alert')).toBeNull();
    fireEvent.click(screen.getByText('Save to document'));
    expect(screen.getByRole('alert').textContent).toMatch(/name/);

    fireEvent.change(name, { target: { value: 'Brand' } });
    expect(screen.queryByRole('alert')).toBeNull();
    fireEvent.change(screen.getByLabelText('Accent 1 hex value'), { target: { value: '#44' } });
    fireEvent.click(screen.getByText('Save to library'));
    expect(screen.getByRole('alert').textContent).toMatch(/Accent 1.*#44/);
    expect(onSave).not.toHaveBeenCalled();
  });

  it('tells the host about an edit once, outside rendering', () => {
    const consoleError = vi.spyOn(console, 'error').mockImplementation(() => {});
    const names: string[] = [];
    function Host() {
      const [preview, setPreview] = useState<Theme | null>(null);
      return (
        <>
          <output>{preview?.name}</output>
          <CustomThemeDialog
            value={null}
            onChange={(theme) => {
              names.push(theme.name);
              setPreview(theme);
            }}
            onSave={() => {}}
            onClose={() => {}}
          />
        </>
      );
    }
    render(
      <StrictMode>
        <Host />
      </StrictMode>,
    );
    for (const value of ['A', 'Ab', 'Abc']) {
      fireEvent.change(screen.getByLabelText('Theme name'), { target: { value } });
    }
    expect(names).toEqual(['A', 'Ab', 'Abc']);
    expect(screen.getByRole('status').textContent).toBe('Abc');
    expect(consoleError).not.toHaveBeenCalled();
    consoleError.mockRestore();
  });

  it('does not hide an error the host throws for an edit', () => {
    const onChange = () => {
      throw new Error('host failed');
    };
    render(
      <CustomThemeDialog value={null} onChange={onChange} onSave={() => {}} onClose={() => {}} />,
    );
    const caught = vi.fn((event: ErrorEvent) => event.preventDefault());
    window.addEventListener('error', caught);
    fireEvent.change(screen.getByLabelText('Theme name'), { target: { value: 'A' } });
    window.removeEventListener('error', caught);
    expect(caught).toHaveBeenCalled();
  });

  const set = (label: string, value: string) =>
    fireEvent.change(screen.getByLabelText(label), { target: { value } });

  it.each([
    ['a new theme', null],
    ['a theme with its own accent', brandTheme],
    ['a built-in theme', resolveTheme('documentary')],
  ])('contrast changes the colors of %s and is shown again', (_name, value) => {
    const saved = ['subtle', 'balanced', 'high'].map((contrast) => {
      const theme = savedAfter(value, () => set('Contrast', contrast));
      cleanup();
      savedAfter(theme, () =>
        expect(screen.getByLabelText<HTMLSelectElement>('Contrast').value).toBe(contrast),
      );
      cleanup();
      return theme.colors.highlight;
    });
    expect(new Set(saved).size).toBe(3);
  });

  it('keeps a tertiary color that was picked by hand', () => {
    const theme = savedAfter(null, () => {
      set('Contrast', 'high');
      set('Tertiary hex value', '#123456');
    });
    expect(theme.colors.highlight).toBe('#123456');
  });

  const basedOn = (id: string) =>
    compileTheme({ id: 'custom-based', name: 'Based' }, { base: resolveTheme(id) });

  it.each(['cinematic', 'documentary', 'gezellig', 'tech-dark'])(
    'image grade: %s keeps its own strength until it is set to none',
    (id) => {
      const own = resolveTheme(id).style.imageTreatment;
      expect(savedAfter(basedOn(id)).style.imageTreatment).toEqual(own);
      cleanup();
      const plain = savedAfter(basedOn(id), () => set('Image grade', 'none'));
      expect(plain.style.imageTreatment?.type).toBe('none');
    },
  );

  it('image grade: follows the base theme until one is chosen', () => {
    const grade = () => screen.getByLabelText<HTMLSelectElement>('Image grade').value;
    const pickBase = (name: string) => {
      fireEvent.click(screen.getByRole('button', { name: /^Base theme/ }));
      fireEvent.click(screen.getByRole('option', { name }));
    };
    const theme = savedAfter(null, () => {
      pickBase('Documentary');
      expect(grade()).toBe('mono');
      set('Image grade', 'warm');
      pickBase('Tech Dark');
      expect(grade()).toBe('warm');
    });
    expect(theme.style.imageTreatment).toMatchObject({ type: 'warm', strength: 0.5 });
  });

  it('shows a three-digit color in its swatch', () => {
    const { container } = render(
      <CustomThemeDialog value={brandTheme} onSave={() => {}} onClose={() => {}} />,
    );
    set('Background hex value', '#fff');
    set('Accent 1 hex value', '#e53');
    const swatches = [...container.querySelectorAll('input[type=color]')];
    // Read as written: the browser here corrects a short value that others show as black.
    expect(swatches.map((el) => el.getAttribute('value'))).toEqual(
      expect.arrayContaining(['#ffffff', '#ee5533']),
    );
  });
});
