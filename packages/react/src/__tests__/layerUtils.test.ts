import { describe, expect, it } from 'vitest';
import { resolveValue } from '../utils/layerUtils';

describe('resolveValue', () => {
  it('reads a percentage whatever whitespace is around it', () => {
    for (const value of ['50%', '50% ', ' 50%', '50 %']) {
      expect(resolveValue(value, 1920), JSON.stringify(value)).toBe(960);
    }
    expect(resolveValue('.5%', 1920)).toBeCloseTo(9.6);
    expect(resolveValue('120 ', 1920)).toBe(120);
  });
});
