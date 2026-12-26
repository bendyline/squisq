import { expect } from 'chai';
import { describe, it } from 'mocha';
import { CapturedFrameBudgetError, CapturedFrameCollector } from '../util/capturedFrameBudget.js';

/** Nothing is retained: no frames, and the whole eight-byte budget is free again. */
function expectEmpty(collector: CapturedFrameCollector): void {
  const full = new Uint8Array(8);
  expect(() => collector.append(full)).to.not.throw();
  expect(collector.release()).to.deep.equal([full]);
}

describe('captured-frame memory budget', () => {
  it('rejects before retaining an over-budget frame and releases earlier frames', () => {
    const collector = new CapturedFrameCollector(8);
    collector.append(new Uint8Array(5));

    let caught: unknown;
    try {
      collector.append(new Uint8Array(4));
    } catch (error: unknown) {
      caught = error;
    }

    expect(caught).to.be.instanceOf(CapturedFrameBudgetError);
    expect(caught).to.include({
      code: 'captured-frame-budget-exceeded',
      capturedBytes: 5,
      attemptedFrameBytes: 4,
      maximumBytes: 8,
    });
    expectEmpty(collector);
  });

  it('releases captured frames before preserving the caller cancellation reason', () => {
    const collector = new CapturedFrameCollector(8);
    collector.append(new Uint8Array(5));
    const controller = new AbortController();
    const reason = new Error('cancel frame capture');
    controller.abort(reason);

    let caught: unknown;
    try {
      collector.throwIfAborted(controller.signal);
    } catch (error: unknown) {
      caught = error;
    }

    expect(caught).to.equal(reason);
    expectEmpty(collector);
  });

  it('counts one retained cover image even when pre-roll repeats its frame reference', () => {
    const collector = new CapturedFrameCollector(8);
    const cover = new Uint8Array(5);
    const last = new Uint8Array(3);
    collector.append(cover, 3);
    collector.append(last);

    expect(collector.release()).to.deep.equal([cover, cover, cover, last]);
    expectEmpty(collector);
  });
});
