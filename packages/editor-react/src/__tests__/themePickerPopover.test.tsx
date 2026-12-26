/** The theme list hangs off `document.body`, outside the shell whose theme it must wear. */
import { cleanup, fireEvent, render, screen } from '@testing-library/react';
import { afterEach, expect, it, vi } from 'vitest';
import { resolveTheme } from '@bendyline/squisq/schemas';
import { ThemePicker } from '../ThemePicker';

afterEach(cleanup);

it('closes before it opens the designer for a custom theme', () => {
  const onEditCustom = vi.fn();
  const mine = { ...resolveTheme('standard'), id: 'mine', name: 'Mine' };
  render(
    <ThemePicker
      value="standard"
      onChange={vi.fn()}
      customThemes={[mine]}
      onEditCustom={onEditCustom}
    />,
  );
  fireEvent.click(screen.getByRole('button'));
  fireEvent.click(screen.getByRole('button', { name: 'Edit Mine' }));
  expect(onEditCustom).toHaveBeenCalledWith('mine');
  expect(screen.queryByRole('listbox')).toBeNull();
});

it.each(['light', 'dark'])('opens in the editor theme: %s', (theme) => {
  render(
    <div data-theme={theme}>
      <ThemePicker value="standard" onChange={vi.fn()} />
    </div>,
  );
  fireEvent.click(screen.getByRole('button'));
  expect(screen.getByRole('listbox').dataset.theme).toBe(theme);
});
