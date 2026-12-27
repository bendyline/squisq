import { type CDPSession, type Page } from '@playwright/test';

/**
 * A finger driven through Chromium's own input pipeline (CDP) rather than as
 * synthetic DOM events, so the browser's touch-action decisions are tested too.
 */
export class Finger {
  private constructor(private readonly cdp: CDPSession) {}

  static async on(page: Page): Promise<Finger> {
    return new Finger(await page.context().newCDPSession(page));
  }

  async down(x: number, y: number): Promise<void> {
    await this.cdp.send('Input.dispatchTouchEvent', {
      type: 'touchStart',
      touchPoints: [{ x, y, id: 1 }],
    });
  }

  /** Glide in even steps, as a finger reports its way across the glass. */
  async move(from: { x: number; y: number }, to: { x: number; y: number }): Promise<void> {
    const STEPS = 10;
    for (let step = 1; step <= STEPS; step++) {
      const t = step / STEPS;
      await this.cdp.send('Input.dispatchTouchEvent', {
        type: 'touchMove',
        touchPoints: [{ x: from.x + (to.x - from.x) * t, y: from.y + (to.y - from.y) * t, id: 1 }],
      });
    }
  }

  async up(): Promise<void> {
    await this.cdp.send('Input.dispatchTouchEvent', { type: 'touchEnd', touchPoints: [] });
  }
}
