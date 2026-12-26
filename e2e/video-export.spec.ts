import { test, expect } from '@playwright/test';
import { inspectAnimatedImage } from '@bendyline/squisq/imageEdit';
import { waitForAppReady } from './appReady';
import { readFile } from 'node:fs/promises';

/**
 * E2E tests for browser-based video and animated-GIF export.
 *
 * These tests exercise the full export flow: open the download menu,
 * click "Video / Animated GIF", wait for the export modal, and verify
 * export configuration plus the browser MP4 pipeline.
 */

test.describe('Video export', () => {
  // 60 s leaves comfortable margin for the tiny fixture: 5 s of video
  // at 15 fps = 75 frames, dominated by html2canvas (~5–15 s on CI
  // hardware). The remaining headroom covers page load and modal setup.
  test.setTimeout(60_000);

  test('full export produces a downloadable MP4', async ({ page }) => {
    const consoleLogs: string[] = [];
    page.on('console', (msg) => consoleLogs.push(`[${msg.type()}] ${msg.text()}`));
    page.on('pageerror', (err) => consoleLogs.push(`[pageerror] ${err.message}`));

    await page.goto('/?sample=e2e-tiny');
    await waitForAppReady(page);

    // This test exercises the WebCodecs path end-to-end. Linux Chromium ships
    // without the proprietary H.264 encoder, so `VideoEncoder` exists but
    // `avc1.*` configs fail. Skip cleanly in that case rather than asserting
    // a happy-path success the browser physically can't produce.
    //
    // Keep this MP4 assertion focused on its primary WebCodecs path. The GIF
    // test below exercises the locally hosted ffmpeg.wasm core end to end.
    const h264Supported = await page.evaluate(async () => {
      if (typeof VideoEncoder !== 'function') return false;
      try {
        const support = await VideoEncoder.isConfigSupported({
          codec: 'avc1.640028',
          width: 1280,
          height: 720,
          bitrate: 2_000_000,
          framerate: 30,
        });
        return support.supported === true;
      } catch {
        return false;
      }
    });

    test.skip(
      !h264Supported,
      'WebCodecs H.264 encoder unavailable (typical on Linux Chromium without proprietary codecs)',
    );

    const downloadBtn = page.locator('button', { hasText: /Download/i });
    await downloadBtn.click();

    const videoOption = page.getByRole('button', { name: /Video \/ Animated GIF/i });
    await videoOption.waitFor({ state: 'visible', timeout: 3_000 });
    await videoOption.click();

    const modalHeading = page.getByRole('heading', { name: 'Export Video' });
    await expect(modalHeading).toBeVisible({ timeout: 5_000 });

    // Quality and frame rate live inside the collapsed Advanced options.
    // Open it before picking the fastest settings for the capture loop.
    const modal = page.getByRole('dialog', { name: 'Export Video', exact: true });
    await modal.getByText('Advanced options', { exact: true }).click();
    await modal.getByLabel('Quality', { exact: true }).selectOption('draft');
    await modal.getByLabel('Frame Rate', { exact: true }).selectOption('15');

    const exportBtn = page.getByRole('button', { name: 'Export Video' });
    await exportBtn.click();

    const SUCCESS_TIMEOUT = 45_000;
    const result = await Promise.race([
      page
        .locator('text=Export complete')
        .waitFor({ state: 'visible', timeout: SUCCESS_TIMEOUT })
        .then(() => 'success'),
      page
        .locator('text=Export failed')
        .waitFor({ state: 'visible', timeout: SUCCESS_TIMEOUT })
        .then(async () => {
          const errorEl = page.locator('text=Export failed').locator('..');
          const errorText = await errorEl.textContent();
          return `failed: ${errorText}`;
        }),
    ]);

    if (result !== 'success') {
      console.error('Console logs during export:', consoleLogs.join('\n'));
    }
    expect(result).toBe('success');

    const [download] = await Promise.all([
      page.waitForEvent('download'),
      page.getByRole('button', { name: 'Save MP4 to Downloads' }).click(),
    ]);
    expect(download.suggestedFilename()).toMatch(/\.mp4$/i);
    const bytes = await readFile(await download.path());
    expect(bytes.subarray(4, 8).toString('ascii')).toBe('ftyp');
  });

  test('export modal opens from download menu', async ({ page }) => {
    await page.goto('/');
    await waitForAppReady(page);

    const downloadBtn = page.locator('button', { hasText: /Download/i });
    await downloadBtn.click();

    const videoOption = page.getByRole('button', { name: /Video \/ Animated GIF/i });
    await expect(videoOption).toBeVisible({ timeout: 3_000 });
    await videoOption.click();

    await expect(page.getByRole('heading', { name: 'Export Video' })).toBeVisible({
      timeout: 5_000,
    });

    const modal = page.getByRole('dialog', { name: 'Export Video', exact: true });
    await expect(modal.getByLabel('Format', { exact: true })).toBeVisible();
    await expect(modal.getByRole('button', { name: 'Export Video', exact: true })).toBeVisible();

    // Cover advanced configuration even when H.264 support skips the MP4 test.
    const quality = modal.getByLabel('Quality', { exact: true });
    const frameRate = modal.getByLabel('Frame Rate', { exact: true });
    await expect(quality).toBeHidden();
    await expect(frameRate).toBeHidden();
    await modal.getByText('Advanced options', { exact: true }).click();
    await expect(quality).toBeVisible();
    await expect(frameRate).toBeVisible();
    await quality.selectOption('draft');
    await frameRate.selectOption('15');
    await expect(quality).toHaveValue('draft');
    await expect(frameRate).toHaveValue('15');
  });

  test('animated GIF selection applies compression-friendly defaults', async ({ page }) => {
    await page.goto('/?sample=e2e-tiny');
    await waitForAppReady(page);

    await page.locator('button', { hasText: /Download/i }).click();
    await page.getByRole('button', { name: /Video \/ Animated GIF/i }).click();

    const format = page.locator('select[aria-label="Format"]');
    const frameRate = page.locator('select[aria-label="Frame Rate"]');
    const animations = page.locator('select[aria-label="Animations and transitions"]');

    await expect(format).toHaveValue('mp4');
    await expect(frameRate).toHaveValue('30');
    await expect(animations).toHaveValue('enabled');

    await format.selectOption('gif');

    await expect(page.getByRole('heading', { name: 'Export Animated GIF' })).toBeVisible();
    await expect(frameRate).toHaveValue('10');
    await expect(animations).toHaveValue('disabled');
    await expect(page.getByRole('button', { name: 'Export GIF' })).toBeVisible();
  });

  test('full export produces a downloadable animated GIF', async ({ page }) => {
    test.setTimeout(120_000);
    const consoleLogs: string[] = [];
    page.on('console', (msg) => consoleLogs.push(`[${msg.type()}] ${msg.text()}`));
    page.on('pageerror', (err) => consoleLogs.push(`[pageerror] ${err.message}`));

    await page.goto('/?sample=e2e-gif');
    await waitForAppReady(page);
    const wasmAvailable = await page.evaluate(
      () => crossOriginIsolated && typeof SharedArrayBuffer !== 'undefined',
    );
    test.skip(!wasmAvailable, 'ffmpeg.wasm requires a cross-origin-isolated browser');

    await page.locator('button', { hasText: /Download/i }).click();
    await page.getByRole('button', { name: /Video \/ Animated GIF/i }).click();
    await page.locator('select[aria-label="Format"]').selectOption('gif');
    await page.getByRole('button', { name: 'Export GIF' }).click();

    const result = await Promise.race([
      page
        .locator('text=Export complete')
        .waitFor({ state: 'visible', timeout: 90_000 })
        .then(() => 'success'),
      page
        .locator('text=Export failed')
        .waitFor({ state: 'visible', timeout: 90_000 })
        .then(
          async () =>
            `failed: ${await page.locator('text=Export failed').locator('..').textContent()}`,
        ),
    ]);
    if (result !== 'success') console.error(consoleLogs.join('\n'));
    expect(result).toBe('success');

    const [download] = await Promise.all([
      page.waitForEvent('download'),
      page.getByRole('button', { name: 'Save GIF to Downloads' }).click(),
    ]);
    expect(download.suggestedFilename()).toMatch(/\.gif$/i);
    const path = await download.path();
    expect(path).not.toBeNull();
    const bytes = await readFile(path!);
    expect(bytes.subarray(0, 6).toString('ascii')).toMatch(/^GIF8[79]a$/);
    expect(inspectAnimatedImage(bytes)?.frameCount).toBeGreaterThan(1);
  });
});
