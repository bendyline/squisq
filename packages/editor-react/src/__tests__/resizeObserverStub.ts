/**
 * Import for its effect: jsdom has no ResizeObserver, and some components construct one
 * unguarded. Not in `vitest.setup.ts`, because other tests cover the case without one.
 */
globalThis.ResizeObserver ??= class implements ResizeObserver {
  observe(): void {}
  unobserve(): void {}
  disconnect(): void {}
};

export {};
