import { test, expect, type Locator, type Page } from '@playwright/test';
import { waitForAppReady } from './appReady';
import { activeView, openViewMenu, switchView, viewButton } from './view-tabs';

/**
 * E2E tests for the Squisq editor UI.
 *
 * Tests the editor shell: view switching, toolbar interactions,
 * WYSIWYG editing, template picker, and markdown ↔ editor sync.
 */

async function waitForWysiwyg(page: Page) {
  await page.locator('.tiptap.ProseMirror').waitFor({ state: 'visible', timeout: 5_000 });
}

/**
 * Focus editable prose instead of the heading template badge affordances.
 *
 * Only top-level paragraphs with no links qualify. A click on a link in the
 * Write view goes to the host's `onLinkClick`, and the demo site opens the URL
 * in a new tab. That tab takes the foreground, the editor page is throttled as
 * a background tab, and the keystrokes that follow stall until the test times
 * out. The sample ends in a list of links, so `p.last()` used to land on one.
 */
async function focusWysiwygParagraph(page: Page, position: 'first' | 'last' = 'last') {
  const editor = page.locator('.tiptap.ProseMirror');
  const prose = editor.locator(':scope > p').filter({ hasNot: page.locator('a[href]') });
  const paragraph = position === 'first' ? prose.first() : prose.last();
  await paragraph.click({ position: { x: 8, y: 8 } });
  await expect(page.locator('[data-squisq-template-gallery-portal]')).toHaveCount(0);
  return editor;
}

/**
 * Collapse the caret to the very end of `paragraph`.
 *
 * A raw DOM range is not authoritative in ProseMirror: it is adopted only when
 * PM observes the `selectionchange`, and a React re-render scheduled by the
 * click that focused the editor can write PM's previous selection back over it.
 * So set the range, let the frame settle, and confirm the caret actually landed
 * at the end before typing — otherwise a following Enter splits the paragraph
 * wherever the click happened to land.
 */
async function placeCaretAtEnd(paragraph: Locator) {
  const length = await paragraph.evaluate((el) => el.textContent?.length ?? 0);

  await expect
    .poll(async () => {
      await paragraph.evaluate((el) => {
        const range = document.createRange();
        range.selectNodeContents(el);
        range.collapse(false);
        const selection = window.getSelection();
        selection?.removeAllRanges();
        selection?.addRange(range);
        (el.parentElement as HTMLElement).focus();
      });

      // Two frames: one for PM to read the selection, one for any re-render it
      // schedules to flush (that flush is what would clobber the caret).
      return paragraph.evaluate(
        (el) =>
          new Promise<number>((resolve) => {
            requestAnimationFrame(() =>
              requestAnimationFrame(() => {
                const selection = window.getSelection();
                if (!selection?.isCollapsed || selection.rangeCount === 0) {
                  resolve(-1);
                  return;
                }
                const caret = selection.getRangeAt(0);
                if (!el.contains(caret.startContainer)) {
                  resolve(-1);
                  return;
                }
                const before = document.createRange();
                before.selectNodeContents(el);
                before.setEnd(caret.startContainer, caret.startOffset);
                resolve(before.toString().length);
              }),
            );
          }),
      );
    })
    .toBe(length);
}

test.describe('Editor view switching', () => {
  test.beforeEach(async ({ page }) => {
    await page.goto('/');
    await waitForAppReady(page);
  });

  test('starts in Editor (WYSIWYG) view by default', async ({ page }) => {
    await expect(viewButton(page)).toHaveAttribute('data-active-view', 'wysiwyg');
  });

  test('switching to Editor view shows WYSIWYG editor', async ({ page }) => {
    await switchView(page, 'Markdown');
    await switchView(page, 'Editor');
    await waitForWysiwyg(page);
    await expect(page.locator('.tiptap.ProseMirror')).toBeVisible();
  });

  test('switching to Play view shows preview panel', async ({ page }) => {
    await switchView(page, 'Play');
    await expect(page.locator('[data-testid="preview-panel"]')).toBeVisible();
  });

  test('the toolbar shows only the active view, and Source is under Edit in the View menu', async ({
    page,
  }) => {
    await expect(page.getByRole('tab')).toHaveCount(0);
    await expect(viewButton(page)).toHaveCount(1);
    await expect(activeView(page, 'Editor')).toHaveAccessibleName('View: Write');
    const items = (await openViewMenu(page))
      .getByRole('group', { name: 'Edit', exact: true })
      .getByRole('menuitemradio');
    await expect(items.nth(0)).toHaveAccessibleName('Write');
    await expect(items.nth(1)).toHaveAccessibleName('Source');
    await items.nth(1).click();
    await expect(activeView(page, 'Markdown')).toHaveAccessibleName('View: Source');
  });

  test('the view button is wide enough to read its view', async ({ page }) => {
    const box = await viewButton(page).boundingBox();
    expect(box).toBeTruthy();
    expect(box!.width).toBeGreaterThanOrEqual(60);
  });
});

test.describe('Editor toolbar', () => {
  test.beforeEach(async ({ page }) => {
    await page.goto('/');
    await waitForAppReady(page);
    await switchView(page, 'Editor');
    await waitForWysiwyg(page);
  });

  test('formatting buttons are visible (bold, italic)', async ({ page }) => {
    const toolbar = page.locator('.squisq-toolbar-actions');
    // Buttons have aria-label like "Bold (Ctrl+B)"
    await expect(toolbar.locator('button[aria-label*="Bold"]')).toBeVisible();
    await expect(toolbar.locator('button[aria-label*="Italic"]')).toBeVisible();
  });

  test('heading buttons are visible (H1, H2, H3)', async ({ page }) => {
    const toolbar = page.locator('.squisq-toolbar-actions');
    await expect(toolbar.locator('button[aria-label*="Heading 1"]')).toBeVisible();
    await expect(toolbar.locator('button[aria-label*="Heading 2"]')).toBeVisible();
    await expect(toolbar.locator('button[aria-label*="Heading 3"]')).toBeVisible();
  });

  test('toolbar is hidden in Play view', async ({ page }) => {
    await switchView(page, 'Play');
    const actions = page.locator('.squisq-toolbar-actions');
    await expect(actions).not.toBeVisible();
  });

  test('toolbar background is darker than the view button area', async ({ page }) => {
    const tabs = page.locator('.squisq-toolbar-view-tabs');
    const toolbar = page.locator('.squisq-toolbar');

    const tabsBg = await tabs.evaluate((el) => getComputedStyle(el).backgroundColor);
    const toolbarBg = await toolbar.evaluate((el) => getComputedStyle(el).backgroundColor);

    // The view button sits on opaque white; the toolbar is a translucent black tint.
    expect(tabsBg).toBe('rgb(255, 255, 255)');
    expect(toolbarBg).toMatch(/^rgba\(0, 0, 0, 0\.\d+\)$/);
  });

  test('the view button names the view with its icon and opens the View menu', async ({ page }) => {
    const button = viewButton(page);
    await expect(button).toContainText('Write');
    await expect(button.locator('.squisq-toolbar-view-button-icon')).toBeVisible();
    await expect(button).toHaveAttribute('aria-haspopup', 'menu');
    await button.click();
    await expect(button).toHaveAttribute('aria-expanded', 'true');
    await expect(page.getByRole('menu', { name: 'View', exact: true })).toBeVisible();
  });

  test('the view button has a visible keyboard focus ring', async ({ page }) => {
    const button = viewButton(page);
    await button.focus();
    await page.keyboard.press('Shift+Tab');
    await page.keyboard.press('Tab');
    await expect(button).toBeFocused();
    expect(
      await button.evaluate((el) => {
        const style = getComputedStyle(el);
        return { outlineStyle: style.outlineStyle, outlineWidth: style.outlineWidth };
      }),
    ).toEqual({ outlineStyle: 'solid', outlineWidth: '2px' });
  });
});

test.describe('WYSIWYG editing', () => {
  test.beforeEach(async ({ page }) => {
    await page.goto('/');
    await waitForAppReady(page);
    await switchView(page, 'Editor');
    await waitForWysiwyg(page);
  });

  test('keeps block controls on the empty heading line after a Markdown shortcut', async ({
    page,
  }) => {
    // Start from top-level prose. The sample may end in a list (where `# `
    // correctly creates another list item instead of a Markdown heading).
    const editor = await focusWysiwygParagraph(page, 'first');
    await placeCaretAtEnd(editor.locator(':scope > p').first());
    await page.keyboard.press('Enter');
    await page.keyboard.type('# ');

    const heading = editor.locator('h1').last();
    const content = heading.locator('.squisq-heading-content');
    const badge = heading.locator('.squisq-template-badge');
    await expect(heading).toHaveClass(/squisq-block-tags--selected/);
    await expect(content.locator('br.ProseMirror-trailingBreak')).toHaveCount(1);
    await expect(badge).toBeVisible();

    const [contentBox, badgeBox] = await Promise.all([content.boundingBox(), badge.boundingBox()]);
    expect(contentBox).toBeTruthy();
    expect(badgeBox).toBeTruthy();
    expect(badgeBox!.y).toBeLessThan(contentBox!.y + contentBox!.height);
    expect(badgeBox!.y + badgeBox!.height).toBeGreaterThan(contentBox!.y);
  });

  test('Ctrl+B applies bold formatting to new text', async ({ page }) => {
    const editor = await focusWysiwygParagraph(page);
    const modifier = process.platform === 'darwin' ? 'Meta' : 'Control';

    // Type new bold text from a prose caret, not a template badge/search field.
    await page.keyboard.press('End');
    await page.keyboard.press('Enter');
    await page.keyboard.press(`${modifier}+b`);
    await page.keyboard.type('uniqueboldtext');
    await page.keyboard.press(`${modifier}+b`);

    // The typed text should appear inside a <strong> element
    const boldEl = editor.locator('strong', { hasText: 'uniqueboldtext' });
    await expect(boldEl).toBeVisible();
  });
});

test.describe('Markdown sync between views', () => {
  test.beforeEach(async ({ page }) => {
    await page.goto('/');
    await waitForAppReady(page);
  });

  test('switching from Editor to Markdown preserves content', async ({ page }) => {
    await switchView(page, 'Editor');
    await waitForWysiwyg(page);

    await expect(page.locator('.tiptap.ProseMirror')).toContainText('About SquigglySquare');

    await switchView(page, 'Markdown');
    await expect(page.locator('.monaco-editor')).toContainText('About SquigglySquare');
  });
});

test.describe('Template picker', () => {
  test.beforeEach(async ({ page }) => {
    await page.goto('/');
    await waitForAppReady(page);
    await switchView(page, 'Editor');
    await waitForWysiwyg(page);
  });

  test('template picker is hidden when cursor is in body text', async ({ page }) => {
    const editor = page.locator('.tiptap.ProseMirror');
    const picker = page.locator('.squisq-template-picker');
    // Wide enough that the toolbar does not move the picker into its overflow menu.
    await page.setViewportSize({ width: 1800, height: 900 });
    await editor
      .locator('h1, h2')
      .first()
      .click({ position: { x: 8, y: 8 } });
    await expect(picker).toBeVisible();

    await editor.locator('p').first().click();
    await expect(picker).toBeHidden();
  });
});
