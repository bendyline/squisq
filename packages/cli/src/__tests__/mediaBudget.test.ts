import { describe, it } from 'mocha';
import { expect } from 'chai';

import {
  createMediaBudget,
  MAX_RENDER_MEDIA_FILES,
  MAX_RENDER_MEDIA_TOTAL_BYTES,
} from '../util/mediaBudget.js';

/** The CLI render path base64-embeds all media into a single page. */
describe('createMediaBudget', () => {
  /** A zero-filled buffer of `n` bytes — allocation only, never inspected. */
  const buf = (n: number): ArrayBuffer => new ArrayBuffer(n);
  const HALF = MAX_RENDER_MEDIA_TOTAL_BYTES / 2;

  it('admits one long recording up to the total cap', () => {
    const budget = createMediaBudget();
    expect(() => budget.admit('talk.mp4', buf(MAX_RENDER_MEDIA_TOTAL_BYTES))).to.not.throw();
  });

  it('rejects once the total would exceed the cap, naming the asset', () => {
    const budget = createMediaBudget();
    budget.admit('one.mp4', buf(HALF));
    // A rejected asset does not count toward the total.
    expect(() => budget.admit('huge.mp4', buf(HALF + 1))).to.throw(/huge\.mp4/);
    budget.admit('two.mp4', buf(HALF));
    const admit = () => budget.admit('one-too-many.mp4', buf(1));
    expect(admit).to.throw(/one-too-many\.mp4/);
    expect(admit).to.throw(/Total embedded media/);
  });

  it('rejects more than the file-count cap', () => {
    const budget = createMediaBudget();
    for (let i = 0; i < MAX_RENDER_MEDIA_FILES; i++) budget.admit(`f${i}.png`, buf(1));
    const admit = () => budget.admit('extra.png', buf(1));
    expect(admit).to.throw(/extra\.png/);
    expect(admit).to.throw(new RegExp(String(MAX_RENDER_MEDIA_FILES)));
  });

  it('keeps the documented caps', () => {
    // Only the file count is shared with the browser export (`MAX_EXPORT_MEDIA_FILES`).
    expect(MAX_RENDER_MEDIA_TOTAL_BYTES).to.equal(256 * 1024 * 1024);
    expect(MAX_RENDER_MEDIA_FILES).to.equal(256);
  });
});
