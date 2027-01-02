/** Paged documents in formats that have no pages, and what conversion says about Word files. */
import { describe, expect, it } from 'vitest';
import JSZip from 'jszip';
import { parseMarkdown } from '@bendyline/squisq/markdown';
import { convert, prepareConversion } from '../index';
import { markdownDocToDocx } from '../docx';
import { markdownDocToEpub } from '../epub';
import { markdownDocToPlainHtml } from '../html';
import { buildDocx, paragraph, run } from './docxChecks';

const SOURCE = `# Contents

::toc

::::section{pages=decimal start=1}

# Scope

What :cite[*Field Guide*, 2001]{#guide kind=book} says. See :ref{to=terms show=page}.

::page-break

# Terms

:::signature{name="Dana Lee" title=Editor}
:::
::::

# Sources

::citations{group=kind}
`;

const partOf = async (bytes: ArrayBuffer | Uint8Array, path: string | RegExp): Promise<string> => {
  const zip = await JSZip.loadAsync(bytes);
  const names = Object.keys(zip.files).filter((name) =>
    typeof path === 'string' ? name === path : path.test(name),
  );
  return (await Promise.all(names.sort().map((name) => zip.file(name)!.async('string')))).join(
    '\n',
  );
};

describe('a paged document where there are no pages', () => {
  it('has links for its contents in plain HTML', () => {
    const html = markdownDocToPlainHtml(parseMarkdown(SOURCE));
    expect(html).toContain('<a href="#scope">Scope</a>');
    expect(html).toMatch(/<h1 id="scope"[^>]*>Scope<\/h1>/);
    expect(html).toContain('See <a href="#terms">Terms</a>');
    expect(html).toContain('<strong>Book</strong>');
    expect(html).toContain('Dana Lee');
    expect(html).not.toMatch(/::|page-break/);
  });

  it('has working links in a book', async () => {
    const pages = await partOf(await markdownDocToEpub(parseMarkdown(SOURCE)), /chapter.*\.xhtml$/);
    expect(pages).toContain('Dana Lee');
    const target = /<a href="([^"]*#[^"]+)">Scope<\/a>/.exec(pages)?.[1];
    expect(target).toBeTruthy();
    expect(pages).toContain(`id="${target!.split('#')[1]}"`);
  });

  it('has its contents in a Word file without paper settings', async () => {
    const xml = await partOf(await markdownDocToDocx(parseMarkdown(SOURCE)), 'word/document.xml');
    expect(xml).toContain('Dana Lee');
    const anchor = /<w:hyperlink w:anchor="([^"]+)"/.exec(xml)?.[1];
    expect(anchor).toBeTruthy();
    expect(xml).toContain(`w:name="${anchor}"/><w:r><w:t xml:space="preserve">Scope`);
  });

  it('makes slides of the headings inside a section, and warns of nothing', async () => {
    const result = await convert({ kind: 'markdown', markdown: SOURCE }, 'pptx');
    expect(result.warnings).toEqual([]);
    const titles = await partOf(result.bytes, /^ppt\/slides\/slide\d+\.xml$/);
    expect(titles).toContain('Scope');
    expect(titles).toContain('Terms');
    expect(titles).toContain('Dana Lee');
  });

  it('is exported with its pages to one format and without to another', async () => {
    const prepared = await prepareConversion({
      kind: 'markdown',
      markdown: `---\nsquisq-page-setup: { size: a5 }\n---\n\n${SOURCE}`,
    });
    const [docx, pptx, md] = await Promise.all([
      prepared.convert('docx'),
      prepared.convert('pptx'),
      prepared.convert('md'),
    ]);
    expect(await partOf(docx.bytes, 'word/document.xml')).toContain('TOC \\o');
    expect(await partOf(pptx.bytes, /slide\d+\.xml$/)).toContain('Terms');
    expect(new TextDecoder().decode(md.bytes)).toContain('::toc');
    expect([...docx.warnings, ...pptx.warnings, ...md.warnings]).toEqual([]);
  });
});

describe('what a conversion says about a Word file', () => {
  const source = async () => ({
    kind: 'bytes' as const,
    filename: 'draft.docx',
    data: await buildDocx(
      paragraph(
        run('Kept') +
          '<w:ins w:id="1" w:author="A" w:date="2026-01-02T03:04:05Z"><w:r><w:t> added</w:t></w:r></w:ins>',
      ),
    ),
  });

  it('puts what was settled or lost into the warnings of every target', async () => {
    const heard: string[] = [];
    const prepared = await prepareConversion(await source(), {
      onWarning: (message) => heard.push(message),
    });
    const { warnings } = await prepared.convert('md');
    expect(warnings).toHaveLength(1);
    expect(warnings[0]).toMatch(/tracked change/);
    expect(heard).toEqual(warnings);
    expect((await prepared.convert('csv')).warnings[0]).toBe(warnings[0]);
  });

  it('takes the choice of what to do with them', async () => {
    const { bytes } = await convert(await source(), 'md', {
      formatOptions: { docx: { trackedChanges: 'reject' } },
    });
    expect(new TextDecoder().decode(bytes)).toBe('Kept\n');
  });
});
