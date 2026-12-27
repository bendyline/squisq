import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import { ALERT_CSS, TASK_LIST_CSS } from '@bendyline/squisq/schemas';

/** The stylesheet's rules without the comments and spacing a formatter adds. */
const squeezed = (css: string) =>
  css
    .replace(/\/\*[\s\S]*?\*\//gu, '')
    .replace(/\s+/gu, ' ')
    .replace(/\s*([{};])\s*/gu, '$1')
    .trim();

// The React package ships its CSS as a file, so it holds a copy of core's rules.
describe('the stylesheet matches the rules every other surface gets from core', () => {
  const sheet = squeezed(readFileSync(join(__dirname, '../styles/doc-animations.css'), 'utf8'));

  it.each([
    ['alerts', ALERT_CSS],
    ['task lists', TASK_LIST_CSS],
  ])('%s', (_name, rules) => {
    expect(sheet).toContain(squeezed(rules));
  });
});
