import { fireEvent, render, screen } from '@testing-library/react';
import { describe, expect, it, vi } from 'vitest';
import { RecorderModal } from '../recorder/RecorderModal';
import { RecorderPanel } from '../recorder/RecorderPanel';
import { fakeMediaProvider } from './fakeMediaRecorder';

const mediaProvider = fakeMediaProvider();

describe('recorder theme propagation', () => {
  it('creates a dark theme scope for the recorder dialog', () => {
    render(<RecorderModal mediaProvider={mediaProvider} colorScheme="dark" onClose={vi.fn()} />);

    const dialog = screen.getByRole('dialog', { name: 'Record media' });
    expect(dialog.getAttribute('data-theme')).toBe('dark');
    expect(dialog.classList.contains('squisq-editor-shell')).toBe(true);
    expect(dialog.style.colorScheme).toBe('dark');
    expect(dialog.style.getPropertyValue('--squisq-recorder-surface')).toBe('var(--squisq-bg)');
    expect(dialog.style.getPropertyValue('--squisq-recorder-text')).toBe('var(--squisq-text)');
  });

  it('passes the requested scheme through the portaled panel wrapper', async () => {
    render(<RecorderPanel mediaProvider={mediaProvider} colorScheme="dark" />);
    fireEvent.click(screen.getByRole('button', { name: 'Record media' }));

    // The panel loads the dialog on first open.
    const dialog = await screen.findByRole('dialog', { name: 'Record media' });
    expect(dialog.getAttribute('data-theme')).toBe('dark');
  });
});
