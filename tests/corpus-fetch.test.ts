import { describe, expect, it } from 'vitest';
import { ckanResources, emptyFormats, looksLikeFormat } from '../scripts/corpus-fetch.mjs';

describe('corpus seeding', () => {
  it('stops when the catalogue answers with an error, before the manifest is written', async () => {
    const unavailable = async () => new Response('busy', { status: 503 });
    await expect(ckanResources('XLSX', 5, unavailable)).rejects.toThrow('HTTP 503');
  });

  it.each([
    ['csv', 'PK,Name\n1,Ada\n', true],
    ['csv', '\uFEFFName,Note\nAda,a < b\n', true],
    ['csv', '', false],
    ['csv', '\uFEFF\n<!doctype html><html></html>', false],
    ['csv', 'PK\x03\x04\x14\0\x06\0', false],
    ['xlsx', 'PK\x03\x04\x14\0\x06\0', true],
    ['xlsx', 'PK,Name\n1,Ada\n', false],
  ])('checks that a %s download is one: %j', (format, content, expected) => {
    expect(looksLikeFormat(Buffer.from(content), format)).toBe(expected);
  });

  it('names a wanted format that got no file', () => {
    expect(emptyFormats({ xlsx: 0, csv: 0 }, { xlsx: 120, csv: 40 })).toEqual(['xlsx', 'csv']);
    expect(emptyFormats({ xlsx: 3, csv: 0 }, { xlsx: 120, csv: 0 })).toEqual([]);
  });
});
