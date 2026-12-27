import { describe, expect, it } from 'vitest';
import { fieldWidth, type SquisqAnnotatedSchema } from '../jsonForm/index.js';

const root: SquisqAnnotatedSchema = { $defs: { zip: { squisq: { width: 'third' } } } };

describe('fieldWidth', () => {
  it.each<[SquisqAnnotatedSchema, string]>([
    [{}, 'full'],
    [{ squisq: { width: 'full' } }, 'full'],
    [{ squisq: { width: 'auto' } }, 'full'],
    [{ squisq: { width: 'half' } }, 'half'],
    [{ $ref: '#/$defs/zip' }, 'third'],
    [{ $ref: '#/$defs/zip', squisq: { width: 'half' } }, 'half'],
    [{ $ref: '#/$defs/missing' }, 'full'],
  ])('%j is %s', (schema, width) => {
    expect(fieldWidth(schema, root)).toBe(width);
  });
});
