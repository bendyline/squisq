import { describe, expect, it } from 'vitest';
import {
  MARKDOWN_ALERT_KINDS,
  MARKDOWN_ALERT_LABELS,
  parseMarkdown,
  readAlert,
  stringifyMarkdown,
} from '../markdown/index.js';
import type { MarkdownBlockNode } from '../markdown/types.js';
import { extractPlainText } from '../markdown/utils.js';
import { renderMarkdownBlocksHtml } from '../doc/templateInputs.js';
import {
  ALERT_COLORS_LIGHT,
  ALERT_CSS,
  alertAccents,
  alertIconSvg,
} from '../schemas/alertStyle.js';
import { contrastRatio } from '../schemas/colorUtils.js';
import { THEMES } from '../schemas/themeLibrary.js';

const first = (markdown: string): MarkdownBlockNode => parseMarkdown(markdown).children[0]!;
const alertOf = (markdown: string) => readAlert(first(markdown));
const wordsOf = (markdown: string) =>
  alertOf(markdown)?.children.map((node) => extractPlainText(node));

describe('alerts in Markdown', () => {
  it.each(MARKDOWN_ALERT_KINDS)('reads and writes a %s', (kind) => {
    const markdown = `> [!${kind.toUpperCase()}]\n> Back up the **project** first.\n`;
    expect(alertOf(markdown)).toMatchObject({
      kind,
      title: MARKDOWN_ALERT_LABELS[kind],
      customTitle: false,
    });
    expect(wordsOf(markdown)).toEqual(['Back up the project first.']);
    expect(stringifyMarkdown(parseMarkdown(markdown))).toBe(markdown);
  });

  it('keeps a title written beside the marker, and everything beneath it', () => {
    const markdown =
      '> [!TIP] Shortcut\n> Press the key twice.\n>\n> - Once to open\n> - Once to close\n';
    expect(alertOf(markdown)).toMatchObject({ kind: 'tip', title: 'Shortcut', customTitle: true });
    expect(alertOf(markdown)?.children.map((node) => node.type)).toEqual(['paragraph', 'list']);
    expect(stringifyMarkdown(parseMarkdown(markdown))).toBe(markdown);
  });

  it('reads an alert written on one line, and the marker in any case', () => {
    expect(alertOf('> [!note] Needs version 24.')).toMatchObject({ kind: 'note', title: 'Note' });
    expect(wordsOf('> [!note] Needs version 24.')).toEqual(['Needs version 24.']);
  });

  it('reads container directives as the same alerts', () => {
    expect(alertOf(':::warning[Before you start]\nBack it up.\n:::')).toMatchObject({
      kind: 'warning',
      title: 'Before you start',
    });
    expect(alertOf(':::info\nIt is optional.\n:::')).toMatchObject({ kind: 'note', title: 'Note' });
    expect(alertOf(':::danger\nIt deletes files.\n:::')).toMatchObject({ kind: 'caution' });
    expect(alertOf(':::aside\nNot an alert.\n:::')).toBeNull();
    // Names every object has are not alert kinds.
    expect(alertOf(':::constructor\nNot an alert.\n:::')).toBeNull();
  });

  it('leaves other quotations alone', () => {
    for (const markdown of [
      '> A plain quotation.',
      '> [!FOO]\n> Not a kind.',
      '> See [!NOTE] below.',
    ])
      expect(alertOf(markdown), markdown).toBeNull();
    expect(stringifyMarkdown(parseMarkdown('> A plain quotation.\n'))).toBe(
      '> A plain quotation.\n',
    );
  });

  it('never prints the marker where the words are read out', () => {
    const doc = parseMarkdown('> [!CAUTION]\n> It cannot be undone.\n>\n> Ask first.\n');
    const text = extractPlainText(doc);
    expect(text).not.toContain('[!');
    expect(text).toBe('It cannot be undone.\nAsk first.');
  });
});

describe('how an alert looks', () => {
  it('writes slide markup that names its kind and title', () => {
    const html = renderMarkdownBlocksHtml([first('> [!IMPORTANT]\n> Save **now**.')]);
    expect(html).toContain('data-squisq-alert="important"');
    expect(html).toContain('Important');
    expect(html).toContain('<strong>now</strong>');
    expect(html).not.toContain('[!IMPORTANT]');
    expect(html).not.toContain('<blockquote');
  });

  it('escapes a title', () => {
    const html = renderMarkdownBlocksHtml([first(':::note[<img src=x onerror=y>]\nText.\n:::')]);
    expect(html).not.toContain('<img');
  });

  it.each(Object.entries(THEMES))(
    'is legible in %s, a colour of its own per kind',
    (_id, theme) => {
      const accents = alertAccents(theme);
      for (const kind of MARKDOWN_ALERT_KINDS)
        expect(contrastRatio(accents[kind], theme.colors.background), kind).toBeGreaterThanOrEqual(
          4.5,
        );
      // A caution never looks like a tip.
      expect(accents.caution).not.toBe(accents.tip);
    },
  );

  it.each(['#767676', '#777777', '#8a8a8a', '#999999', '#c08552', '#a0a0a0', '#3b82f6'])(
    'is legible on a mid-tone page, %s',
    (background) => {
      const { standard } = THEMES;
      const accents = alertAccents({ ...standard, colors: { ...standard.colors, background } });
      for (const kind of MARKDOWN_ALERT_KINDS)
        expect(contrastRatio(accents[kind], background), kind).toBeGreaterThanOrEqual(4.5);
    },
  );

  it('has an icon and a stylesheet rule for every kind', () => {
    for (const kind of MARKDOWN_ALERT_KINDS) {
      expect(alertIconSvg(kind)).toMatch(/^<svg [^>]*class="squisq-md-alert-icon"/);
      expect(ALERT_CSS).toContain(`--squisq-alert-color: ${ALERT_COLORS_LIGHT[kind]}`);
    }
  });
});
