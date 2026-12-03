import { expect, test } from '@playwright/test';
import { waitForAppReady } from './appReady';

test('recovers an interrupted legacy slot save and keeps the draft after reload', async ({
  page,
}) => {
  await page.goto('/');
  await waitForAppReady(page);
  const slots = page.getByRole('combobox', { name: 'Storage:' });
  await expect(slots.locator('option[value="0"]')).toHaveText('Slot 1 — empty');

  // Recreate the on-disk state left by an interrupted two-key save.
  const draft = 'Field notes from the interrupted save.';
  await page.evaluate(
    (markdown) =>
      new Promise<void>((resolve, reject) => {
        const open = indexedDB.open('squisq-site');
        open.onerror = () => reject(open.error);
        open.onsuccess = () => {
          const db = open.result;
          const tx = db.transaction('slots', 'readwrite');
          tx.oncomplete = () => {
            db.close();
            resolve();
          };
          tx.onabort = () => {
            db.close();
            reject(tx.error);
          };
          tx.objectStore('slots').put(markdown, 'slot:0:doc');
        };
      }),
    draft,
  );

  const load = page.getByRole('button', { name: 'Load', exact: true });
  const editor = page.locator('.tiptap.ProseMirror');
  await page.reload();
  await expect(slots.locator('option[value="1"]')).toHaveText('Slot 2 — empty');
  await expect(slots.locator('option[value="0"]')).toHaveText('Slot 1');
  await slots.selectOption('0');
  await load.click();
  await expect(editor).toContainText(draft);
  await page.getByRole('button', { name: 'Save', exact: true }).click();
  await expect(page.getByText('Saved to Slot 1', { exact: true })).toBeVisible();

  await page.reload();
  await expect(slots.locator('option[value="0"]')).toHaveText(/^Slot 1 \(.+\)$/);
  await slots.selectOption('0');
  await load.click();
  await expect(editor).toContainText(draft);
});
