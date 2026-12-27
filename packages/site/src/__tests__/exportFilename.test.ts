import { describe, expect, it } from 'vitest';
import { slugifyTitle } from '../exportFilename';

describe('slugifyTitle', () => {
  it('keeps words apart at line breaks and tabs', () => {
    expect(slugifyTitle('Quarterly report\n2026\tresults')).toBe('quarterly-report-2026-results');
  });

  it('keeps titles in any script and drops only Latin accents', () => {
    expect(slugifyTitle('Café résumé')).toBe('cafe-resume');
    expect(slugifyTitle('2026 年度報告')).toBe('2026-年度報告');
    expect(slugifyTitle('Отчёт за май')).toBe('отчёт-за-май');
    expect(slugifyTitle('연간 보고서')).toBe('연간-보고서');
    expect(slugifyTitle('वार्षिक ガイド')).toBe('वार्षिक-ガイド');
  });

  it('strips what a file system rejects and caps the length', () => {
    expect(slugifyTitle('a/b: "c" <d>? …')).toBe('ab-c-d');
    expect(slugifyTitle('<<>>')).toBe('document');
    expect(slugifyTitle(`${'𠮷'.repeat(59)} tail`)).toBe('𠮷'.repeat(59));
  });
});
