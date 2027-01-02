import { expect, test, type Page } from '@playwright/test';
import { waitForAppReady } from './appReady';
import { selectUseMode, switchView } from './view-tabs';

/**
 * Use › Document shows a document with page setup on its real pages, set in
 * the typefaces the PDF embeds, and prints one sheet for each.
 */

async function openPages(page: Page): Promise<void> {
  await page.goto('/');
  await waitForAppReady(page);
  await page.locator('select').first().selectOption('paged-document');
  await page.locator('.tiptap.ProseMirror').waitFor({ state: 'visible', timeout: 5_000 });
  await switchView(page, 'Play');
  await selectUseMode(page, 'Document');
  await page.locator('.squisq-paper-sheet').first().waitFor({ state: 'visible', timeout: 15_000 });
}

test.describe('Real pages', () => {
  test.beforeEach(async ({ page }) => {
    await page.setViewportSize({ width: 1200, height: 900 });
    await openPages(page);
  });

  test('numbers each section and follows a contents entry to its page', async ({ page }) => {
    const sheets = page.locator('.squisq-paper-sheet');
    await expect(sheets.first()).toHaveAccessibleName('Page i');
    await expect(sheets.nth(1)).toHaveAccessibleName('Page 1');
    await expect(page.getByTestId('page-count')).toHaveText(`${await sheets.count()} pages`);

    const reporting = page.getByRole('heading', { name: /Reporting/ });
    await expect(reporting).not.toBeInViewport();
    await sheets.first().getByRole('link', { name: 'Reporting' }).first().click();
    await expect(reporting).toBeInViewport({ timeout: 5_000 });
  });

  test('draws letters in the embedded face at the widths the layout gave them', async ({
    page,
  }) => {
    await page.evaluate(() => document.fonts.ready);
    const off = await page.evaluate(() => {
      const faces = [...document.fonts].filter((font) => font.family.includes('squisq-paper'));
      if (faces.length === 0 || faces.some((font) => font.status !== 'loaded')) return null;
      const texts = [
        ...document.querySelectorAll<SVGTextElement>('.squisq-paper-sheet text[textLength]'),
      ].filter((text) => text.style.fontFamily.includes('squisq-paper'));
      return texts.slice(0, 200).map((text) => {
        const wanted = Number(text.getAttribute('textLength'));
        // Without the attribute the browser sets the text in the font's own widths.
        text.removeAttribute('textLength');
        const own = text.getComputedTextLength();
        text.setAttribute('textLength', String(wanted));
        return Math.abs(own - wanted);
      });
    });
    expect(off).not.toBeNull();
    expect(Math.max(...off!)).toBeLessThan(0.5);
  });

  test('prints one sheet for each page', async ({ page }) => {
    const count = await page.locator('.squisq-paper-sheet').count();
    await page.getByRole('button', { name: 'Print', exact: true }).click();
    await expect(page.locator('.squisq-print-preview--pages .squisq-paper-sheet')).toHaveCount(
      count,
    );
    await page.evaluate(() => document.fonts.ready);
    const pdf = await page.pdf({ preferCSSPageSize: true });
    const sheets = pdf.toString('latin1').match(/\/Type\s*\/Page\b/g) ?? [];
    expect(sheets).toHaveLength(count);
    expect(pdf.toString('latin1')).toMatch(/\/MediaBox\s*\[0 0 612 792\]/);
  });
});
