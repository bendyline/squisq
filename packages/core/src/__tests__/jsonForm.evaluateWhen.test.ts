import { describe, it, expect } from 'vitest';
import { evaluateWhen, isSafeConditionRegex, resolveFlag } from '../jsonForm/index.js';

const data = {
  user: { role: 'admin', name: 'Alex' },
  count: 3,
  active: true,
  tags: ['a', 'b'],
};

describe('evaluateWhen', () => {
  it('equals — primitives', () => {
    expect(evaluateWhen({ field: 'user.role', equals: 'admin' }, data)).toBe(true);
    expect(evaluateWhen({ field: 'user.role', equals: 'guest' }, data)).toBe(false);
  });

  it('equals — arrays via deep equality', () => {
    expect(evaluateWhen({ field: 'tags', equals: ['a', 'b'] }, data)).toBe(true);
    expect(evaluateWhen({ field: 'tags', equals: ['a'] }, data)).toBe(false);
  });

  it('oneOf', () => {
    expect(evaluateWhen({ field: 'count', oneOf: [1, 2, 3] }, data)).toBe(true);
    expect(evaluateWhen({ field: 'count', oneOf: [10, 20] }, data)).toBe(false);
  });

  it('matches regex', () => {
    expect(evaluateWhen({ field: 'user.name', matches: '^Al' }, data)).toBe(true);
    expect(evaluateWhen({ field: 'user.name', matches: '^Bo' }, data)).toBe(false);
  });

  it('rejects catastrophic and advanced backtracking patterns', () => {
    expect(isSafeConditionRegex('^(a+)+$')).toBe(false);
    expect(isSafeConditionRegex('^(a|aa)+$')).toBe(false);
    expect(isSafeConditionRegex('(a)\\1')).toBe(false);
    expect(isSafeConditionRegex('^Al')).toBe(true);
    expect(isSafeConditionRegex('^(?:abc)+$')).toBe(true);
    expect(isSafeConditionRegex('^(?:ab?)+$')).toBe(false);
    expect(isSafeConditionRegex('^(?:(?:a){2})+$')).toBe(false);
    expect(
      evaluateWhen(
        { field: 'user.name', matches: '^(a+)+$' },
        { user: { name: 'a'.repeat(40) + '!' } },
      ),
    ).toBe(false);
  });

  it('rejects a varying group that is repeated through another group', () => {
    expect(isSafeConditionRegex('^((a|a))+$')).toBe(false);
    expect(isSafeConditionRegex('^((a{1,9}))+$')).toBe(false);
    expect(isSafeConditionRegex('^(?:x(?:a|b)y)*$')).toBe(false);
  });

  it('rejects bounded quantifiers and alternations that multiply into too many steps', () => {
    expect(isSafeConditionRegex('a{1,1000}a{1,1000}a{1,1000}b')).toBe(false);
    expect(isSafeConditionRegex(`^${'(a|a)'.repeat(30)}$`)).toBe(false);
    expect(isSafeConditionRegex(`^${'a?'.repeat(30)}b`)).toBe(false);
    // The same pattern is cheap on a short text and slow on a long one.
    expect(isSafeConditionRegex('a{1,1000}a{1,1000}b', 100)).toBe(true);
    expect(isSafeConditionRegex('a{1,1000}a{1,1000}b', 2_000)).toBe(false);
    expect(isSafeConditionRegex('a+b', 100)).toBe(true);
    expect(isSafeConditionRegex('a+b', 100_000)).toBe(false);

    const started = performance.now();
    expect(
      evaluateWhen(
        { field: 'text', matches: 'a{1,1000}a{1,1000}a{1,1000}b' },
        { text: 'a'.repeat(300) },
      ),
    ).toBe(false);
    expect(performance.now() - started).toBeLessThan(1_000);
  });

  it('keeps ordinary validation patterns', () => {
    const holds = (matches: string, text: string) =>
      evaluateWhen({ field: 'text', matches }, { text });
    expect(holds('^[^@\\s]{1,64}@[^@\\s]{1,253}$', 'someone@example.com')).toBe(true);
    expect(holds('^(?:red|green|blue)$', 'green')).toBe(true);
    expect(holds('https?://\\S+', 'see https://example.com/a')).toBe(true);
    expect(holds('^[A-Z]{2}\\d{4}$', 'AB1234')).toBe(true);
    expect(holds('^a.*?b$', 'a to b')).toBe(true);
    expect(holds('^[+*?{(|)]$', '|')).toBe(true);
    expect(holds('^.{0,500}$', 'x'.repeat(500))).toBe(true);
    expect(holds('^.{0,500}$', 'x'.repeat(501))).toBe(false);
    expect(holds('^\\w', 'x'.repeat(100_000))).toBe(true);
  });

  it('matches: returns false for non-string targets', () => {
    expect(evaluateWhen({ field: 'count', matches: '\\d' }, data)).toBe(false);
  });

  it('truthy', () => {
    expect(evaluateWhen({ field: 'active', truthy: true }, data)).toBe(true);
    expect(evaluateWhen({ field: 'active', truthy: false }, data)).toBe(false);
    expect(evaluateWhen({ field: 'missing', truthy: false }, data)).toBe(true);
  });

  it('default behavior with no operator: field is defined', () => {
    expect(evaluateWhen({ field: 'count' }, data)).toBe(true);
    expect(evaluateWhen({ field: 'missing' }, data)).toBe(false);
  });
});

describe('resolveFlag', () => {
  it('passes through literal booleans', () => {
    expect(resolveFlag(true, data)).toBe(true);
    expect(resolveFlag(false, data)).toBe(false);
  });
  it('returns false for undefined', () => {
    expect(resolveFlag(undefined, data)).toBe(false);
  });
  it('evaluates SquisqWhen', () => {
    expect(resolveFlag({ field: 'user.role', equals: 'admin' }, data)).toBe(true);
  });
});
