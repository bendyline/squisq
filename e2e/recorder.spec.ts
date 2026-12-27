import { test, expect, type Page } from '@playwright/test';
import { loadSample } from './appReady';

/**
 * E2E for the Record-media dialog's source selector: capture pills grouped
 * [Microphone / Camera] and [System audio / Screen]. The microphone composes
 * with either video source or stands alone (narration); Camera and Screen can
 * be armed together for a dual (screen + camera picture-in-picture) recording.
 * System audio is offered only where it can be captured (desktop Chromium). It
 * needs one other source, and without Screen it mixes into the mic/camera file.
 */

async function openRecorder(page: Page) {
  await loadSample(page, 'hello-world');
  await page.getByRole('button', { name: 'Insert' }).click();
  await page.getByRole('menuitem', { name: 'Record media' }).click();
  const dialog = page.getByRole('dialog', { name: 'Record media' });
  await expect(dialog).toBeVisible();
  return dialog;
}

test('the recorder source selector is three toggles, with only Microphone on', async ({ page }) => {
  const dialog = await openRecorder(page);

  const mic = dialog.getByRole('button', { name: 'Microphone', exact: true });
  const camera = dialog.getByRole('button', { name: 'Camera', exact: true });
  const screen = dialog.getByRole('button', { name: 'Screen', exact: true });
  await expect(mic).toBeVisible();
  await expect(camera).toBeVisible();
  await expect(screen).toBeVisible();

  // Default is narration: Microphone on, no video.
  await expect(mic).toHaveAttribute('aria-pressed', 'true');
  await expect(camera).toHaveAttribute('aria-pressed', 'false');
  await expect(screen).toHaveAttribute('aria-pressed', 'false');
});

test('Microphone toggles independently; Camera and Screen compose for dual capture', async ({
  page,
}) => {
  const dialog = await openRecorder(page);
  const mic = dialog.getByRole('button', { name: 'Microphone', exact: true });
  const camera = dialog.getByRole('button', { name: 'Camera', exact: true });
  const screen = dialog.getByRole('button', { name: 'Screen', exact: true });
  const systemAudio = dialog.getByRole('button', { name: 'System audio', exact: true });

  // Microphone is independent.
  await mic.click();
  await expect(mic).toHaveAttribute('aria-pressed', 'false');
  await mic.click();
  await expect(mic).toHaveAttribute('aria-pressed', 'true');

  await camera.click();
  await expect(camera).toHaveAttribute('aria-pressed', 'true');
  await screen.click();
  await expect(screen).toHaveAttribute('aria-pressed', 'true');
  await expect(camera).toHaveAttribute('aria-pressed', 'true');

  // Chromium runs this spec, so the System audio pill is offered.
  await expect(systemAudio).toBeVisible();
  await expect(systemAudio).toBeEnabled();
  // Turn every source off → system audio has nothing to attach to.
  await mic.click();
  await camera.click();
  await screen.click();
  await expect(systemAudio).toBeDisabled();
  // Arming any single source re-enables it.
  await camera.click();
  await expect(systemAudio).toBeEnabled();
});
