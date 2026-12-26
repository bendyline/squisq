import { cleanup, fireEvent, render, screen, within } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { DEFAULT_THEME, markdownToDoc } from '@bendyline/squisq/doc';
import { parseMarkdown } from '@bendyline/squisq/markdown';
import { VIEWPORT_PRESETS, type CustomTemplateDefinition } from '@bendyline/squisq/schemas';
import {
  TEMPLATE_GALLERY_PORTAL_SELECTOR,
  TemplateBadgePopover,
  TemplatePicker,
  templateLabel,
} from '../TemplatePicker';
import type { TemplatePreviewSource } from '../templateContentPreviewResolver';

const originalElementsFromPoint = document.elementsFromPoint;

beforeEach(() => {
  Object.defineProperty(document, 'elementsFromPoint', {
    configurable: true,
    value: () => [],
  });
});

afterEach(() => {
  cleanup();
  Object.defineProperty(document, 'elementsFromPoint', {
    configurable: true,
    value: originalElementsFromPoint,
  });
});

describe('TemplatePicker outside a custom template provider', () => {
  const hero: CustomTemplateDefinition = {
    name: 'hero-card',
    label: 'Hero Card',
    viewport: { width: 1920, height: 1080 },
    layers: [
      {
        id: 'title',
        type: 'text',
        position: { x: '0%', y: '0%', width: '100%' },
        content: { text: '{title}', style: { fontSize: 24, color: '#000' } },
      },
    ],
  };
  const previewSource: TemplatePreviewSource = {
    block: markdownToDoc(parseMarkdown('## Opening\n\nWelcome.')).blocks[0]!,
    theme: DEFAULT_THEME,
    viewport: VIEWPORT_PRESETS.landscape,
    customTemplates: [hero],
  };

  it('lists the custom types of the document, and finds them by label', () => {
    const onChange = vi.fn();
    render(<TemplatePicker value="" onChange={onChange} previewSource={previewSource} />);
    fireEvent.click(screen.getByRole('button', { name: /^Block:/ }));
    const section = screen.getByRole('heading', { name: 'Custom' }).parentElement!;
    expect(within(section).getAllByRole('button')).toHaveLength(1);
    fireEvent.change(screen.getByRole('searchbox'), { target: { value: 'hero card' } });
    fireEvent.click(screen.getByRole('button', { name: /^Hero Card/ }));
    expect(onChange.mock.calls[0]![0]).toBe('hero-card');
  });

  it.each([
    ['hero-card', 'Hero Card', 'svg.squisq-template-thumbnail'],
    ['titleBlock', 'Title', 'svg'],
  ])('names, pictures and marks the chosen type %s', (value, label, picture) => {
    render(<TemplatePicker value={value} onChange={vi.fn()} previewSource={previewSource} />);
    const trigger = screen.getByRole('button', { name: new RegExp(`^Block: ?${label}$`) });
    const thumb = trigger.querySelector('.squisq-template-picker-trigger-thumb')!;
    expect(thumb.querySelector(picture)).not.toBeNull();
    fireEvent.click(trigger);
    const chosen = within(screen.getByRole('dialog'))
      .getAllByRole('button', { pressed: true })
      .map((card) => card.querySelector('.squisq-template-gallery-card-name')?.textContent);
    expect(chosen).toEqual([label]);
  });

  it('names a tag after the word written, even one every object has', () => {
    expect(templateLabel('constructor')).toBe('Constructor');
    expect(templateLabel('toString')).toBe('To String');
  });
});

describe('template gallery portal selector', () => {
  it('matches an open heading-badge gallery', () => {
    render(
      <TemplateBadgePopover
        anchorRect={new DOMRect(20, 20, 80, 24)}
        value=""
        onChange={vi.fn()}
        onClose={vi.fn()}
      />,
    );

    expect(document.querySelector(TEMPLATE_GALLERY_PORTAL_SELECTOR)).not.toBeNull();
  });
});
