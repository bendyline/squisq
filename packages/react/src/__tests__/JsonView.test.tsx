import { afterEach, beforeEach, describe, it, expect } from 'vitest';
import { render } from '@testing-library/react';
import { JsonView } from '../jsonView';
import type { SquisqAnnotatedSchema } from '@bendyline/squisq/jsonForm';

describe('JsonView', () => {
  it('renders an object schema as labeled rows', () => {
    const schema: SquisqAnnotatedSchema = {
      type: 'object',
      properties: {
        title: { type: 'string', title: 'Page Title' },
        active: { type: 'boolean' },
      },
    };
    const { container } = render(
      <JsonView schema={schema} value={{ title: 'Hello', active: true }} />,
    );
    expect(container.textContent).toContain('Page Title');
    expect(container.textContent).toContain('Hello');
    expect(container.textContent).toContain('On');
  });

  it('renders an array of primitives as chips', () => {
    const schema: SquisqAnnotatedSchema = {
      type: 'array',
      items: { type: 'string' },
    };
    const { container } = render(<JsonView schema={schema} value={['a', 'b', 'c']} />);
    expect(container.querySelectorAll('.squisq-jv-chip')).toHaveLength(3);
  });

  it('renders an array of objects as cards with itemLabel.fromField', () => {
    const schema: SquisqAnnotatedSchema = {
      type: 'array',
      items: {
        type: 'object',
        properties: {
          heading: { type: 'string' },
          body: { type: 'string' },
        },
        squisq: { itemLabel: { fromField: 'heading' } },
      },
    };
    const { container } = render(
      <JsonView
        schema={schema}
        value={[
          { heading: 'Section A', body: 'Body A' },
          { heading: 'Section B', body: 'Body B' },
        ]}
      />,
    );
    const cards = container.querySelectorAll('.squisq-jv-card');
    expect(cards).toHaveLength(2);
    expect(cards[0].textContent).toContain('Section A');
    expect(cards[1].textContent).toContain('Section B');
  });

  it.each([
    ['the item type a $ref names', { $ref: '#/$defs/Step' }, undefined],
    ['the array', { type: 'object', properties: { name: { type: 'string' } } }, 'name'],
  ])('titles cards from a hint on %s', (_where, items, fromField) => {
    const schema: SquisqAnnotatedSchema = {
      type: 'array',
      items,
      squisq: { control: 'card-stack', ...(fromField ? { itemLabel: { fromField } } : {}) },
      $defs: {
        Step: {
          type: 'object',
          properties: { name: { type: 'string' } },
          squisq: { itemLabel: { fromField: 'name' } },
        },
      },
    };
    const { container } = render(<JsonView schema={schema} value={[{ name: 'topic' }]} />);
    expect(container.querySelector('.squisq-jv-card__title')?.textContent).toBe('topic');
  });

  it('renders a color value as a swatch + hex', () => {
    const schema: SquisqAnnotatedSchema = {
      type: 'string',
      format: 'color',
    };
    const { container } = render(<JsonView schema={schema} value="#ff0080" />);
    const swatch = container.querySelector('.squisq-jv-color__swatch') as HTMLElement | null;
    expect(swatch).not.toBeNull();
    expect(swatch?.style.background).toContain('rgb(255, 0, 128)');
    expect(container.textContent).toContain('#ff0080');
  });

  it('hides fields whose squisq.hidden rule matches', () => {
    const schema: SquisqAnnotatedSchema = {
      type: 'object',
      properties: {
        showAuthor: { type: 'boolean' },
        authorName: {
          type: 'string',
          squisq: { hidden: { field: 'showAuthor', truthy: false } },
        },
      },
    };
    const visible = render(
      <JsonView schema={schema} value={{ showAuthor: true, authorName: 'Alex' }} />,
    );
    expect(visible.container.textContent).toContain('Alex');

    const hidden = render(
      <JsonView schema={schema} value={{ showAuthor: false, authorName: 'Alex' }} />,
    );
    expect(hidden.container.textContent).not.toContain('Alex');
  });

  it('renders empty values as the em-dash placeholder', () => {
    const schema: SquisqAnnotatedSchema = {
      type: 'object',
      properties: { title: { type: 'string' } },
    };
    const { container } = render(<JsonView schema={schema} value={{}} />);
    expect(container.textContent).toContain('—');
  });

  it('respects squisq.enumLabels when displaying enum values', () => {
    const schema: SquisqAnnotatedSchema = {
      type: 'string',
      enum: ['s', 'm', 'l'],
      squisq: { enumLabels: { s: 'Small', m: 'Medium', l: 'Large' } },
    };
    const { container } = render(<JsonView schema={schema} value="m" />);
    expect(container.textContent).toContain('Medium');
  });

  it('leaves no label behind for a hidden field', () => {
    const schema: SquisqAnnotatedSchema = {
      type: 'object',
      properties: {
        authorName: { type: 'string', title: 'Author name', squisq: { hidden: true } },
        editor: { $ref: '#/$defs/Editor' },
      },
      $defs: { Editor: { type: 'string', title: 'Editor', squisq: { hidden: true } } },
    };
    const { container } = render(
      <JsonView schema={schema} value={{ authorName: 'Alex', editor: 'Sam' }} />,
    );
    expect(container.textContent).toBe('');
  });

  it('labels every kind of field, including those drawn below their label', () => {
    const schema: SquisqAnnotatedSchema = {
      type: 'object',
      properties: {
        address: { type: 'object', title: 'Address', properties: { city: { type: 'string' } } },
        sections: {
          type: 'array',
          title: 'Sections',
          items: { type: 'object', properties: { h: { type: 'string' } } },
        },
        steps: { type: 'array', items: { $ref: '#/$defs/Step' } },
        bio: { type: 'string', format: 'markdown', title: 'Bio' },
        note: {
          type: 'string',
          format: 'markdown',
          title: 'Note',
          squisq: { control: 'text' },
        },
        size: { $ref: '#/$defs/Size' },
      },
      $defs: {
        Step: { type: 'object', properties: { name: { type: 'string' } } },
        Size: { type: 'string', title: 'Size' },
      },
    };
    const { container } = render(
      <JsonView
        schema={schema}
        value={{
          address: { city: 'Oslo' },
          sections: [{ h: 'x' }],
          steps: [{ name: 'Mix' }],
          bio: '**hi**',
          note: 'plain',
          size: 'L',
        }}
      />,
    );
    const labels = [...container.querySelectorAll('.squisq-jv-label')].map((el) => el.textContent);
    expect(labels).toEqual([
      'Address',
      'city',
      'Sections',
      'h',
      'steps',
      'name',
      'Bio',
      'Note',
      'Size',
    ]);
    // The label is the title, so the nested group does not repeat it.
    expect(container.querySelectorAll('.squisq-jv-group__title')).toHaveLength(0);
    // A list of referenced objects is drawn as cards.
    expect(container.querySelectorAll('.squisq-jv-card')).toHaveLength(2);
  });

  describe('oneOf', () => {
    const kinds: SquisqAnnotatedSchema[] = [
      {
        type: 'object',
        title: 'Card',
        properties: { kind: { const: 'card' }, number: { type: 'string' } },
      },
      {
        type: 'object',
        title: 'Bank',
        properties: { kind: { const: 'bank' }, iban: { type: 'string' } },
      },
    ];
    const shapes: SquisqAnnotatedSchema[] = [
      { type: 'object', title: 'Circle', properties: { r: { type: 'number' } }, required: ['r'] },
      { type: 'object', title: 'Rect', properties: { w: { type: 'number' } }, required: ['w'] },
    ];
    it.each([
      ['a constant field', kinds, { kind: 'bank', iban: 'NO93' }, 'Bank'],
      ['the fields it holds', shapes, { w: 10 }, 'Rect'],
      ['a required field', [shapes[0], { type: 'object', title: 'Blank' }], {}, 'Blank'],
      [
        'the type of a field',
        [
          { type: 'object', title: 'Named', properties: { v: { type: 'string' } } },
          { type: 'object', title: 'Counted', properties: { v: { type: 'number' } } },
        ],
        { v: 5 },
        'Counted',
      ],
      [
        'an empty field that may be empty',
        [
          { type: 'object', title: 'Blank' },
          { type: 'object', title: 'Named', properties: { v: { type: ['string', 'null'] } } },
        ],
        { v: null },
        'Named',
      ],
      ['a referenced branch', [{ $ref: '#/$defs/Name' }, { $ref: '#/$defs/Count' }], 7, 'Count'],
      [
        'a type',
        [
          { type: 'null', title: 'None' },
          { type: 'string', title: 'Text' },
        ],
        'x',
        'Text',
      ],
    ])('shows the branch that fits by %s', (_by, oneOf, value, title) => {
      const schema: SquisqAnnotatedSchema = {
        oneOf,
        $defs: {
          Name: { type: 'string', title: 'Name' },
          Count: { type: 'number', title: 'Count' },
        },
      };
      const { container } = render(<JsonView schema={schema} value={value} />);
      expect(container.querySelector('.squisq-jv-tabs__discriminator')?.textContent).toBe(title);
      for (const member of typeof value === 'object' ? Object.values(value) : [value]) {
        expect(container.textContent).toContain(String(member ?? '—'));
      }
    });
  });

  it('shows Markdown it cannot parse as written', () => {
    const text = `${'>'.repeat(130)} deep`;
    const { container } = render(
      <JsonView schema={{ type: 'string', format: 'markdown' }} value={text} />,
    );
    expect(container.textContent).toBe(text);
  });

  it('does not take what every object inherits for a value', () => {
    // `constructor.constructor` never ends, so this schema recursed without end.
    const schema: SquisqAnnotatedSchema = {
      type: 'object',
      properties: { constructor: { $ref: '#', title: 'Built by' } },
    };
    const { container } = render(<JsonView schema={schema} value={{}} />);
    expect(container.textContent).toContain('Built by');
    const nested = render(
      <JsonView schema={schema} value={{ constructor: { constructor: {} } }} />,
    );
    expect(nested.container.querySelectorAll('.squisq-jv-group')).toHaveLength(3);
  });

  it('stops at an absent value of a schema that refers to itself', () => {
    const schema: SquisqAnnotatedSchema = {
      type: 'object',
      properties: { name: { type: 'string' }, parent: { $ref: '#' } },
    };
    const { container } = render(
      <JsonView schema={schema} value={{ name: 'leaf', parent: { name: 'root', parent: null } }} />,
    );
    const labels = [...container.querySelectorAll('.squisq-jv-label')].map((el) => el.textContent);
    expect(labels).toEqual(['name', 'parent', 'name', 'parent']);
  });

  it('lays the fields of a group side by side where they ask for it', () => {
    const schema: SquisqAnnotatedSchema = {
      type: 'object',
      properties: {
        first: { type: 'string', squisq: { width: 'half' } },
        size: { type: 'object', properties: {}, squisq: { width: 'third' } },
        notes: { type: 'string' },
      },
    };
    const { container } = render(<JsonView schema={schema} value={{}} />);
    const classes = [...(container.querySelector('.squisq-jv-group--grid')?.children ?? [])];
    expect(classes.map((el) => el.className)).toEqual([
      'squisq-jv-row squisq-jv-cell--half',
      'squisq-jv-section squisq-jv-cell--third',
      'squisq-jv-row',
    ]);
  });

  describe('west of UTC', () => {
    const zone = process.env.TZ;
    beforeEach(() => {
      process.env.TZ = 'America/Los_Angeles';
    });
    afterEach(() => {
      if (zone === undefined) delete process.env.TZ;
      else process.env.TZ = zone;
    });

    it.each<SquisqAnnotatedSchema>([
      { type: 'string', format: 'date' },
      { type: 'string', squisq: { control: 'date' } },
    ])('shows the day of a date as written: %j', (schema) => {
      const { container } = render(<JsonView schema={schema} value="2024-01-15" />);
      expect(container.textContent).toBe(new Date(2024, 0, 15).toLocaleDateString());
    });
  });
});
