import { describe, it, expect } from 'vitest';
import { validateMarkdownSource } from '../doc/validate.js';
import { writeCustomTemplatesToFrontmatter } from '../doc/customTemplatesFrontmatter';
import type { CustomTemplateDefinition } from '../schemas/CustomTemplates.js';

function codes(md: string, options?: Parameters<typeof validateMarkdownSource>[1]): string[] {
  return validateMarkdownSource(md, options).diagnostics.map((d) => d.code);
}

describe('validateMarkdownSource — templates', () => {
  it('passes a clean document', () => {
    const result = validateMarkdownSource('# Title\n\nBody.\n\n## Section {[quote]}\n\nA quote.\n');
    expect(result.diagnostics).toEqual([]);
    expect(result.errorCount).toBe(0);
    expect(result.warningCount).toBe(0);
    expect(result.infoCount).toBe(0);
  });

  it('flags unknown templates with a did-you-mean suggestion', () => {
    const result = validateMarkdownSource('## Gallery {[photGrid columns=3]}');
    expect(result.warningCount).toBe(1);
    const d = result.diagnostics[0];
    expect(d.code).toBe('unknown-template');
    expect(d.message).toContain('photGrid');
    expect(d.message).toContain('Did you mean "photoGrid"?');
    expect(d.line).toBe(1);
  });

  it('accepts legacy template aliases', () => {
    expect(codes('## X {[titleBlock]}')).toEqual([]);
  });

  it('accepts extra templates supplied by the host app', () => {
    expect(codes('## X {[hero]}', { extraTemplates: ['hero'] })).toEqual([]);
    expect(codes('## X {[hero]}')).toEqual(['unknown-template']);
  });
});

describe('validateMarkdownSource — tags wherever they are written', () => {
  it('accepts {[callout]}, a template that is also a shape name, and lints its inputs', () => {
    expect(codes('## Watch the tide {[callout]}\n\nIt turns at noon.\n')).toEqual([]);
    expect(codes('## Watch the tide {[callout colorSchem=blue]}\n\nNoon.\n')).toEqual([
      'unknown-input',
    ]);
  });

  it.each([
    ['on its own line', (tag: string) => `# H\n\nWords.\n\n${tag}\n\nMore.\n`],
    ['at the end of a body', (tag: string) => `# H\n\nWords ${tag}\n`],
  ])('lints the inputs and settings of a tag %s', (_where, source) => {
    expect(codes(source('{[quote qoute="x"]}'))).toEqual(['unknown-input']);
    expect(codes(source('{[map center="abc"]}'))).toContain('invalid-input-value');
    expect(codes(source('{[quote duration=abc]}'))).toEqual(['invalid-attribute']);
    expect(codes(source('{[quote duration=8]}'))).toEqual([]);
  });

  it('flags a malformed setting in a heading tag', () => {
    for (const tag of ['{[quote duration=abc]}', '{[quote startTime=99:99]}', '{[duration=abc]}']) {
      expect(codes(`## X ${tag}\n\nWords.\n`), tag).toEqual(['invalid-attribute']);
    }
  });
});

describe('validateMarkdownSource — words a tag ignores', () => {
  it('reports each word without an `=`, on a heading or on its own line', () => {
    const { diagnostics } = validateMarkdownSource(
      '## Img {[imageWithCaption imageSrc=a.jpg isTitle]}\n\nBody.\n\n{[audio intro.mp3 src=a.mp3]}\n',
    );
    expect(diagnostics.map((d) => [d.severity, d.code, d.line])).toEqual([
      ['warning', 'ignored-word', 1],
      ['warning', 'ignored-word', 5],
    ]);
    expect(diagnostics[0].message).toContain('write isTitle=true');
    expect(diagnostics[1].message).not.toContain('=true');
  });

  it('says nothing about a tag with only settings', () => {
    expect(codes('## Img {[imageWithCaption imageSrc=a.jpg isTitle=true]}')).toEqual([]);
  });
});

describe('validateMarkdownSource — unparsed annotations', () => {
  it('flags {[…]} text nested in a list', () => {
    const result = validateMarkdownSource('## X\n\n- {[imageWithCaption src=photo.jpg]}\n');
    const d = result.diagnostics.find((x) => x.code === 'unparsed-annotation');
    expect(d).toBeDefined();
    expect(d!.message).toContain('headings');
    expect(d!.message).toContain('standalone paragraphs');
    expect(d!.line).toBe(3);
  });

  it('flags non-trailing {[…]} text left in a heading', () => {
    const result = validateMarkdownSource('## The {[chart]} section\n');
    expect(result.diagnostics.map((d) => d.code)).toContain('unparsed-annotation');
  });

  it('does not flag inline code, in a heading or in the body', () => {
    expect(codes('## Using `{[cards]}` blocks\n\nBody `{[cards]}` here.\n')).toEqual([]);
  });

  it('does not flag resolved inline icons or code blocks', () => {
    const md = '## X\n\nUse {[github]} for code.\n\n```\nliteral {[notathing]}\n```\n';
    expect(codes(md)).toEqual([]);
  });
});

describe('validateMarkdownSource — attributes and structure', () => {
  it('surfaces malformed heading-attribute values', () => {
    const result = validateMarkdownSource('## X {#a x=abc}');
    const d = result.diagnostics.find((x) => x.code === 'invalid-attribute');
    expect(d).toBeDefined();
    expect(d!.message).toContain('x');
  });

  it('includes conversion diagnostics (duplicate ids, bad fences)', () => {
    const md = '## A {#dup}\n\n## B {#dup}\n\n```json data\nnot json\n```\n';
    const result = validateMarkdownSource(md);
    const found = result.diagnostics.map((d) => d.code);
    expect(found).toContain('duplicate-id');
    expect(found).toContain('data-fence-parse');
    expect(result.errorCount).toBe(2);
  });
});

describe('validateMarkdownSource — conflicting annotation keys', () => {
  it('flags a block-meta key set differently in both {[…]} and {…}', () => {
    const result = validateMarkdownSource('## X {[sectionHeader duration=8]} {#x duration=10}\n');
    const d = result.diagnostics.find((x) => x.code === 'conflicting-annotation-key');
    expect(d).toBeDefined();
    expect(d!.severity).toBe('info');
    expect(d!.message).toBe(
      '"duration" is set in both {[…]} (8) and {…} (10) — the {…} value wins.',
    );
    expect(d!.blockId).toBe('x');
    expect(d!.line).toBe(1);
    expect(result.infoCount).toBe(1);
    expect(result.errorCount).toBe(0);
    expect(result.warningCount).toBe(0);
    // Precedence itself is unchanged: the Pandoc value is in effect.
    expect(result.doc.blocks[0].duration).toBe(10);
  });

  it('stays silent when both forms agree', () => {
    expect(codes('## X {[sectionHeader duration=8]} {#x duration=8}\n')).toEqual([]);
  });

  it('ignores non-block-meta keys (they land in different channels)', () => {
    // `style` goes to templateOverrides ({[…]}) and metadata ({…}) — no conflict.
    expect(codes('## X {[factCard style=minimal]} {#x style=bold}\n')).toEqual([]);
  });

  it('reports each conflicting key separately', () => {
    const result = validateMarkdownSource(
      '## X {[sectionHeader duration=8 startTime=1]} {#x duration=10 startTime=2}\n',
    );
    const found = result.diagnostics.filter((d) => d.code === 'conflicting-annotation-key');
    expect(found).toHaveLength(2);
    expect(result.infoCount).toBe(2);
  });
});

describe('validateMarkdownSource — assets', () => {
  it('flags relative image references missing from the asset set', () => {
    const result = validateMarkdownSource('## X\n\n![hero](images/hero.jpg)\n', {
      assets: new Set<string>(),
    });
    const d = result.diagnostics.find((x) => x.code === 'missing-asset');
    expect(d).toBeDefined();
    expect(d!.message).toContain('images/hero.jpg');
  });

  it('reports a body image once at its authored line when template data derives the same URL', () => {
    const result = validateMarkdownSource(
      '## Same {#same}\n\n## Same {#same}\n\n![hero](images/missing.jpg)\n',
      { assets: new Set<string>() },
    );
    const missing = result.diagnostics.filter((item) => item.code === 'missing-asset');
    expect(missing).toEqual([
      {
        severity: 'warning',
        code: 'missing-asset',
        message: 'Referenced asset "images/missing.jpg" was not found in the bundle',
        line: 5,
      },
    ]);
  });

  it('passes when the asset exists, and skips absolute/external URLs', () => {
    const md =
      '## X\n\n![a](images/hero.jpg)\n\n![b](https://example.com/x.jpg)\n\n![c](data:image/png;base64,AA==)\n' +
      '\n![d](//cdn.example/x.png)\n\n![e](/\\cdn.example/x.png)\n';
    expect(codes(md, { assets: new Set(['images/hero.jpg']) })).toEqual([]);
  });

  it('checks media params from {[…]} annotations', () => {
    const result = validateMarkdownSource('## X {[imageWithCaption src=missing.png]}', {
      assets: new Set<string>(),
    });
    expect(result.diagnostics.map((d) => d.code)).toContain('missing-asset');
  });

  it('finds a file by its encoded name, or with a query or fragment', () => {
    const md = '## X\n\n![a](my%20image.png)\n\n![b](./photo.png?v=2)\n\n![c](100%.png#x)\n';
    const assets = new Set(['my image.png', 'photo.png', '100%.png']);
    expect(codes(md, { assets })).toEqual([]);
    expect(codes(md, { assets: (path) => assets.has(path) })).toEqual([]);
  });

  it.each([
    ['## Clip\n\nWords.\n\n<video src="gone.mp4" poster="gone.jpg"></video>\n', 5, 2],
    ['## Clip {[videoWithCaption]}\n\n<video src="gone.mp4"></video>\n', 3, 1],
    ['## Clip\n\nWords.\n\n<audio src="gone.mp3"></audio>\n', 5, 1],
    ['## Clip\n\nWords.\n\n{[audio src=gone.mp3]}\n', 5, 1],
    ['## Clip\n\nWords.\n\n{[video src=gone.mp4 anchor=document]}\n', 5, 1],
    ['## Clip {[videoWithCaption videoSrc=clip.mp4 posterSrc=gone.jpg]}\n', 1, 1],
  ])('reports a clip, recording or poster that is missing: %j', (md, line, count) => {
    const { diagnostics } = validateMarkdownSource(md, { assets: new Set(['clip.mp4']) });
    expect(diagnostics.map((d) => [d.code, d.line])).toEqual(
      Array.from({ length: count }, () => ['missing-asset', line]),
    );
  });

  it('skips asset checks entirely when no asset set is provided', () => {
    expect(codes('## X\n\n![hero](images/hero.jpg)\n')).toEqual([]);
  });
});

describe('validateMarkdownSource — template inputs', () => {
  it('flags an unknown input with a did-you-mean suggestion', () => {
    const result = validateMarkdownSource('## Where {[map centre="47.6,-122.3"]}');
    const d = result.diagnostics.find((x) => x.code === 'unknown-input');
    expect(d).toBeDefined();
    expect(d!.severity).toBe('warning');
    expect(d!.message).toContain('centre');
    expect(d!.message).toContain('Did you mean "center"?');
    expect(d!.line).toBe(1);
  });

  it('flags a value outside a closed enum', () => {
    const result = validateMarkdownSource('## Where {[map center="1,2" mapStyle="nope"]}');
    const d = result.diagnostics.find((x) => x.code === 'invalid-input-value');
    expect(d).toBeDefined();
    expect(d!.message).toContain('mapStyle');
    expect(d!.message).toContain('terrain');
  });

  it('flags a missing required input', () => {
    const codesFor = codes('## Compare {[twoColumn]}');
    expect(codesFor.filter((c) => c === 'missing-input')).toEqual([
      'missing-input',
      'missing-input',
    ]);
  });

  it('does not fire missing-input when the value is derivable from the body', () => {
    const md = '## Caption {[imageWithCaption]}\n\n![a beach](beach.jpg)\n';
    // imageSrc is required, but derivable from the body image → no warning.
    expect(codes(md)).not.toContain('missing-input');
  });

  it('does fire missing-input when the value is not derivable and absent', () => {
    // No body image → imageSrc is neither present nor derivable.
    expect(codes('## Caption {[imageWithCaption]}')).toContain('missing-input');
  });

  it('does not lint blocks that resolve to a doc-declared custom template', () => {
    // A custom template that shadows the built-in "map" name carries its own
    // arbitrary inputs — the built-in descriptors must not be applied to it.
    const custom: CustomTemplateDefinition = {
      name: 'map',
      label: 'My Map',
      description: 'custom',
      viewport: { width: 1920, height: 1080 },
      layers: [
        {
          id: 't',
          type: 'text',
          position: { x: '5%', y: '10%' },
          content: { text: '{title}', style: { fontSize: 40, color: '#000' } },
        },
      ],
    };
    const encoded = writeCustomTemplatesToFrontmatter([custom])!;
    const md = `---\nsquisq-custom-templates: ${encoded}\n---\n\n## Hi {[map foo="bar"]}\n`;
    const codesFor = validateMarkdownSource(md).diagnostics.map((d) => d.code);
    expect(codesFor).not.toContain('unknown-input');
    expect(codesFor).not.toContain('missing-input');
  });

  it('flags chart columns that the table does not have', () => {
    const table =
      '\n\n| Region | Q1 | Q2 |\n| --- | --- | --- |\n| North | 4 | 5 |\n| South | 6 | 7 |\n';
    const { diagnostics } = validateMarkdownSource(
      `## A {[columnChart labelColumn=Regoin valueColumns="q1,2,Q9"]}${table}`,
    );
    expect(diagnostics.map((d) => [d.code, d.severity, d.line])).toEqual([
      ['data-view-unknown-column', 'warning', 1],
      ['data-view-unknown-column', 'warning', 1],
    ]);
    expect(diagnostics[0].message).toContain('labelColumn names "Regoin"');
    expect(diagnostics[0].message).toContain('Did you mean "Region"?');
    expect(diagnostics[1].message).toContain('valueColumns names "Q9"');
  });

  it('checks chart columns of a table taken from another section', () => {
    const table = '## Data\n\n| Region | Sales |\n| --- | --- |\n| North | 4 |\n| North | 5 |\n\n';
    const chart = (params: string) => codes(`${table}## A {[barChart data=#data ${params}]}\n`);
    expect(chart('valueColumns=Sales')).toEqual([]);
    expect(chart('valueColumns=Costs')).toEqual(['data-view-unknown-column']);
    expect(chart('groupBy=Region aggregate=count valueColumns=Sales')).toEqual([]);
  });

  it('does not lint templates without descriptors', () => {
    // factCard derives inputs from heading/body and has no override descriptors.
    expect(codes('## Fact {[factCard whatever=5]}')).toEqual([]);
  });

  it('leaves a clean, fully-specified block with no findings', () => {
    const md = '## Where {[map center="47.6,-122.3" zoom=9 mapStyle="terrain"]}';
    expect(codes(md)).toEqual([]);
  });
});

describe('validateMarkdownSource — standalone annotations', () => {
  it('does not flag a valid standalone template annotation as unparsed', () => {
    const result = validateMarkdownSource('# H\n\n{[quote]}\n\nquoted\n');
    expect(result.diagnostics.find((d) => d.code === 'unparsed-annotation')).toBeUndefined();
    expect(result.diagnostics.find((d) => d.code === 'unknown-template')).toBeUndefined();
  });

  it('reports unknown-template for a standalone annotation with a bad name', () => {
    const result = validateMarkdownSource('# H\n\n{[quotte]}\n\nquoted\n');
    const d = result.diagnostics.find((x) => x.code === 'unknown-template');
    expect(d).toBeDefined();
    expect(d!.message).toContain('quotte');
    // Not double-reported as an unparsed annotation.
    expect(result.diagnostics.find((x) => x.code === 'unparsed-annotation')).toBeUndefined();
  });
});

describe('validateMarkdownSource — possible-data-fence', () => {
  const info = (md: string) =>
    validateMarkdownSource(md).diagnostics.filter((d) => d.code === 'possible-data-fence');

  it('nudges an unmarked json fence inside a template-annotated block', () => {
    const md = '## Numbers {[dataTable]}\n\n```json\n{ "headers": ["A"], "rows": [] }\n```\n';
    const d = info(md);
    expect(d).toHaveLength(1);
    expect(d[0].severity).toBe('info');
    expect(d[0].message).toContain('```json data');
  });

  it('does not fire for a code sample in a non-templated prose section', () => {
    const md = '## Notes\n\n```json\n{ "a": 1 }\n```\n';
    expect(info(md)).toHaveLength(0);
  });

  it('does not fire when the fence already has the data marker', () => {
    const md = '## Numbers {[dataTable]}\n\n```json data\n{ "headers": ["A"], "rows": [] }\n```\n';
    expect(info(md)).toHaveLength(0);
  });
});

describe('validateMarkdownSource — layout layers', () => {
  const layout = (children: string) => `## Layout {[layout]}\n\n${children}`;

  it('accepts text, image and shape layers without flagging them as stray shapes', () => {
    const md = layout(
      '### {#t1} {[text x=360 y=380 width=1200 height=320 fontSize=64 align=center]}\n\nHello\n\n' +
        '### {#i1} {[image src=pic.png x=0 y=0 width=320 height=240]}\n\n' +
        '### {#r1} {[rectangle x=10 y=10 width=100 height=50]}\n\n' +
        '### {#l1} {[line x=0 y=540 width=1920 height=0]}\n',
    );
    expect(codes(md)).toEqual([]);
  });

  it('flags a child that is not a layer, with a did-you-mean', () => {
    const result = validateMarkdownSource(layout('### {#x} {[txt x=0 y=0]}\n\nHi\n'));
    expect(result.diagnostics.map((d) => d.code)).toEqual(['unknown-layer']);
    expect(result.diagnostics[0]?.message).toContain('Did you mean "text"?');
  });

  it('flags an image layer with no src', () => {
    expect(codes(layout('### {#i} {[image x=0 y=0]}\n'))).toEqual(['layout-image-missing-src']);
  });

  it('checks layer geometry and text metrics are numbers', () => {
    expect(codes(layout('### {#t} {[text x=0 y=0 fontSize=big]}\n\nHi\n'))).toEqual([
      'invalid-attribute',
    ]);
  });

  it('still flags a shape outside any drawing or layout', () => {
    expect(codes('## Box {[rectangle]}\n')).toEqual(['shape-outside-drawing']);
  });
});
