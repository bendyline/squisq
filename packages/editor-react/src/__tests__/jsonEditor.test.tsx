import { describe, it, expect, vi } from 'vitest';
import { useState } from 'react';
import type { Editor } from '@tiptap/core';
import { act, fireEvent, render, screen, waitFor } from '@testing-library/react';
import type { JsonFormValidationError, SquisqAnnotatedSchema } from '@bendyline/squisq/jsonForm';
import { JsonEditor } from '../jsonEditor';

function Controlled<T>({
  schema,
  initial,
  onValueChange,
}: {
  schema: SquisqAnnotatedSchema;
  initial: T;
  onValueChange?: (next: T) => void;
}) {
  const [value, setValue] = useState<T>(initial);
  return (
    <JsonEditor
      schema={schema}
      value={value}
      onChange={(v) => {
        setValue(v as T);
        onValueChange?.(v as T);
      }}
    />
  );
}

describe('JsonEditor', () => {
  it('renders text input and propagates edits through onChange', () => {
    const schema: SquisqAnnotatedSchema = {
      type: 'object',
      properties: { title: { type: 'string', title: 'Title' } },
    };
    const onChange = vi.fn();
    render(<Controlled schema={schema} initial={{ title: 'Hi' }} onValueChange={onChange} />);
    const input = screen.getByDisplayValue('Hi') as HTMLInputElement;
    fireEvent.change(input, { target: { value: 'Hello' } });
    expect(onChange).toHaveBeenLastCalledWith({ title: 'Hello' });
  });

  it('does not take what every object inherits for a value', () => {
    const schema: SquisqAnnotatedSchema = {
      type: 'object',
      properties: { constructor: { $ref: '#', title: 'Built by' } },
    };
    render(<Controlled schema={schema} initial={{}} />);
    expect(screen.getByRole('button', { name: 'Add Built by' })).toBeTruthy();
  });

  it('toggles a boolean via the toggle control', () => {
    const schema: SquisqAnnotatedSchema = {
      type: 'object',
      properties: { active: { type: 'boolean', title: 'Active' } },
    };
    const onChange = vi.fn();
    render(<Controlled schema={schema} initial={{ active: false }} onValueChange={onChange} />);
    const button = screen.getByRole('button', { pressed: false });
    fireEvent.click(button);
    expect(onChange).toHaveBeenLastCalledWith({ active: true });
  });

  it('hides fields whose hidden rule matches', () => {
    const schema: SquisqAnnotatedSchema = {
      type: 'object',
      properties: {
        showAuthor: { type: 'boolean', title: 'Show author' },
        authorName: {
          type: 'string',
          title: 'Author name',
          squisq: { hidden: { field: 'showAuthor', truthy: false } },
        },
      },
    };
    render(<Controlled schema={schema} initial={{ showAuthor: false, authorName: 'Alex' }} />);
    expect(screen.queryByLabelText('Author name')).toBeNull();
    fireEvent.click(screen.getByRole('button', { pressed: false }));
    expect(screen.getByLabelText('Author name')).toBeTruthy();
  });

  it('selecting a different segmented option commits the new enum value', () => {
    const schema: SquisqAnnotatedSchema = {
      type: 'object',
      properties: {
        size: { type: 'string', title: 'Size', enum: ['s', 'm', 'l'] },
      },
    };
    const onChange = vi.fn();
    render(<Controlled schema={schema} initial={{ size: 's' }} onValueChange={onChange} />);
    const large = screen.getByRole('button', { name: 'l' });
    fireEvent.click(large);
    expect(onChange).toHaveBeenLastCalledWith({ size: 'l' });
    expect(large.getAttribute('aria-pressed')).toBe('true');
  });

  it('card-stack: + Add appends, × Remove removes, ↑↓ reorder', () => {
    const schema: SquisqAnnotatedSchema = {
      type: 'object',
      properties: {
        sections: {
          type: 'array',
          title: 'Sections',
          items: {
            type: 'object',
            properties: { heading: { type: 'string' } },
            squisq: { itemLabel: { fromField: 'heading' } },
          },
          squisq: { control: 'card-stack', addLabel: '+ Add section' },
        },
      },
    };
    const onChange = vi.fn();
    render(
      <Controlled
        schema={schema}
        initial={{ sections: [{ heading: 'A' }, { heading: 'B' }] }}
        onValueChange={onChange}
      />,
    );

    // + Add appends a new empty item.
    fireEvent.click(screen.getByText('+ Add section'));
    expect(onChange).toHaveBeenLastCalledWith({
      sections: [{ heading: 'A' }, { heading: 'B' }, { heading: '' }],
    });

    // × on the first card removes it.
    const removeButtons = screen.getAllByLabelText('Remove');
    fireEvent.click(removeButtons[0]);
    expect(onChange).toHaveBeenLastCalledWith({
      sections: [{ heading: 'B' }, { heading: '' }],
    });

    // ↓ on the first card reorders.
    const downs = screen.getAllByLabelText('Move down');
    fireEvent.click(downs[0]);
    expect(onChange).toHaveBeenLastCalledWith({
      sections: [{ heading: '' }, { heading: 'B' }],
    });
  });

  it('chip-bin: typing + Enter appends, × removes', () => {
    const schema: SquisqAnnotatedSchema = {
      type: 'object',
      properties: {
        tags: {
          type: 'array',
          items: { type: 'string' },
          squisq: { control: 'chip-bin', addLabel: '+ Add tag' },
        },
      },
    };
    const onChange = vi.fn();
    render(<Controlled schema={schema} initial={{ tags: ['one'] }} onValueChange={onChange} />);

    const addInput = screen.getByPlaceholderText('+ Add tag');
    fireEvent.change(addInput, { target: { value: 'two' } });
    fireEvent.keyDown(addInput, { key: 'Enter' });
    expect(onChange).toHaveBeenLastCalledWith({ tags: ['one', 'two'] });

    fireEvent.click(screen.getByLabelText('Remove one'));
    expect(onChange).toHaveBeenLastCalledWith({ tags: ['two'] });
  });

  it('chip-bin: refuses text that is not a number', () => {
    const schema: SquisqAnnotatedSchema = {
      type: 'array',
      items: { type: 'integer' },
      squisq: { control: 'chip-bin', addLabel: '+ Add' },
    };
    const onChange = vi.fn();
    render(<Controlled schema={schema} initial={[1]} onValueChange={onChange} />);
    const input = screen.getByPlaceholderText('+ Add') as HTMLInputElement;
    for (const typed of ['abc', '12px', '1.5']) {
      fireEvent.change(input, { target: { value: typed } });
      fireEvent.keyDown(input, { key: 'Enter' });
      fireEvent.blur(input);
      expect(onChange).not.toHaveBeenCalled();
      // Still there to correct.
      expect(input.value).toBe(typed);
    }
    fireEvent.change(input, { target: { value: '12' } });
    fireEvent.keyDown(input, { key: 'Enter' });
    expect(onChange).toHaveBeenLastCalledWith([1, 12]);
  });

  it('chip-bin: adds an enum option as the value the schema lists', () => {
    const schema: SquisqAnnotatedSchema = {
      type: 'array',
      items: { enum: [1, 2] },
      squisq: { control: 'chip-bin' },
    };
    const onChange = vi.fn();
    render(<Controlled schema={schema} initial={[]} onValueChange={onChange} />);
    fireEvent.change(screen.getByRole('combobox'), { target: { value: '1' } });
    expect(onChange).toHaveBeenLastCalledWith([1]);
    expect(screen.queryByRole('option', { name: '1' })).toBeNull();
  });

  it.each([
    ['2024-05-01T10:00:00Z', '2024-05-01T10:05', '2024-05-01T10:05:00Z'],
    ['2024-05-01T10:00:30.250+05:00', '2024-05-01T10:05', '2024-05-01T10:05:30.250+05:00'],
    ['2024-05-01T10:00:00-07:00', '2024-06-02T23:59', '2024-06-02T23:59:00-07:00'],
    ['2024-05-01T10:00', '2024-05-01T10:05', '2024-05-01T10:05'],
    ['2024-05-01T10:00:00Z', '', ''],
  ])('date-time: editing %s as %s keeps the seconds and time zone', (initial, typed, expected) => {
    const schema: SquisqAnnotatedSchema = {
      type: 'object',
      properties: { at: { type: 'string', format: 'date-time', title: 'At' } },
    };
    const onChange = vi.fn();
    render(<Controlled schema={schema} initial={{ at: initial }} onValueChange={onChange} />);
    const input = screen.getByLabelText('At') as HTMLInputElement;
    expect(input.value).toBe(initial.slice(0, 16));
    fireEvent.change(input, { target: { value: typed } });
    expect(onChange).toHaveBeenLastCalledWith({ at: expected });
  });

  it.each([
    ['10:00:30Z', '10:05:30', '10:05:30Z'],
    // A time input leaves out seconds that are zero.
    ['10:00:30+02:00', '10:00', '10:00:00+02:00'],
    ['10:00', '10:05', '10:05'],
  ])('time: editing %s as %s keeps the time zone', (initial, typed, expected) => {
    const schema: SquisqAnnotatedSchema = {
      type: 'object',
      properties: { at: { type: 'string', format: 'time', title: 'At' } },
    };
    const onChange = vi.fn();
    render(<Controlled schema={schema} initial={{ at: initial }} onValueChange={onChange} />);
    const input = screen.getByLabelText('At') as HTMLInputElement;
    expect(input.value).not.toBe('');
    fireEvent.change(input, { target: { value: typed } });
    expect(onChange).toHaveBeenLastCalledWith({ at: expected });
  });

  it('date-time: keeps the time zone while a part of the date is being retyped', () => {
    const schema: SquisqAnnotatedSchema = {
      type: 'object',
      properties: { at: { type: 'string', format: 'date-time', title: 'At' } },
    };
    const onChange = vi.fn();
    render(
      <Controlled
        schema={schema}
        initial={{ at: '2024-05-01T10:00:00Z' }}
        onValueChange={onChange}
      />,
    );
    const input = screen.getByLabelText('At');
    fireEvent.change(input, { target: { value: '' } });
    fireEvent.change(input, { target: { value: '2024-05-01T10:05' } });
    expect(onChange).toHaveBeenLastCalledWith({ at: '2024-05-01T10:05:00Z' });
  });

  it.each<[string, SquisqAnnotatedSchema, unknown]>([
    [
      'several kinds of object',
      {
        oneOf: [
          { type: 'object', properties: { kind: { const: 'note' }, text: { type: 'string' } } },
          { type: 'object', properties: { kind: { const: 'link' }, url: { type: 'string' } } },
        ],
      },
      { kind: 'note', text: '' },
    ],
    ['choices without a type', { enum: ['small', 'large'] }, 'small'],
    ['fields without a type', { properties: { name: { type: 'string' } } }, { name: '' }],
    ['anything', {}, ''],
  ])('card-stack: + Add gives a list of %s a first value', (_name, items, expected) => {
    const onChange = vi.fn();
    const schema: SquisqAnnotatedSchema = {
      type: 'array',
      items,
      squisq: { control: 'card-stack' },
    };
    render(<Controlled schema={schema} initial={[] as unknown[]} onValueChange={onChange} />);
    fireEvent.click(screen.getByText('+ Add'));
    expect(onChange).toHaveBeenLastCalledWith([expected]);
  });

  it('card-stack: a $ref item gets its defaults and its title', () => {
    const schema: SquisqAnnotatedSchema = {
      type: 'object',
      properties: {
        steps: {
          type: 'array',
          items: { $ref: '#/$defs/Step' },
          squisq: { control: 'card-stack', addLabel: '+ Add step' },
        },
      },
      $defs: {
        Step: {
          type: 'object',
          properties: {
            name: { type: 'string', default: 'New' },
            owner: { $ref: '#/$defs/Owner' },
            substeps: { type: 'array', items: { $ref: '#/$defs/Step' } },
          },
          squisq: { itemLabel: { fromField: 'name' } },
        },
        Owner: { type: 'object', properties: { email: { type: 'string', default: 'none' } } },
      },
    };
    const onChange = vi.fn();
    render(
      <Controlled schema={schema} initial={{ steps: [{ name: 'A' }] }} onValueChange={onChange} />,
    );
    expect(screen.getByRole('heading', { name: 'A' })).toBeTruthy();
    fireEvent.click(screen.getByText('+ Add step'));
    expect(onChange).toHaveBeenLastCalledWith({
      steps: [{ name: 'A' }, { name: 'New', owner: { email: 'none' }, substeps: [] }],
    });
  });

  it('card-stack: reads the item title hint from the array too', () => {
    const schema: SquisqAnnotatedSchema = {
      type: 'array',
      items: { type: 'object', properties: { name: { type: 'string' } } },
      squisq: { control: 'card-stack', itemLabel: { fromField: 'name' } },
    };
    render(<Controlled schema={schema} initial={[{ name: 'topic' }]} />);
    expect(screen.getByRole('heading', { name: 'topic' })).toBeTruthy();
  });

  it('omitting onChange disables every editor', () => {
    const schema: SquisqAnnotatedSchema = {
      type: 'object',
      properties: { title: { type: 'string', title: 'Title' } },
    };
    render(<JsonEditor schema={schema} value={{ title: 'Hi' }} />);
    const input = screen.getByDisplayValue('Hi') as HTMLInputElement;
    expect(input.disabled).toBe(true);
    fireEvent.change(input, { target: { value: 'changed' } });
    expect(input.value).toBe('Hi');
  });

  it('escapes object property names as RFC 6901 pointer segments', () => {
    const schema: SquisqAnnotatedSchema = {
      type: 'object',
      properties: { 'a/b~c': { type: 'string', title: 'Odd key' } },
    };
    const onChange = vi.fn();
    render(<Controlled schema={schema} initial={{ 'a/b~c': 'before' }} onValueChange={onChange} />);
    fireEvent.change(screen.getByLabelText('Odd key'), { target: { value: 'after' } });
    expect(onChange).toHaveBeenLastCalledWith({ 'a/b~c': 'after' });
  });

  it('associates labels/help/errors and reports validation after render', async () => {
    const schema: SquisqAnnotatedSchema = {
      type: 'object',
      properties: {
        title: { type: 'string', title: 'Title', description: 'A useful title' },
      },
    };
    const onValidate = vi.fn();
    render(
      <JsonEditor
        schema={schema}
        value={{ title: '' }}
        onChange={() => {}}
        validate={() => [{ path: '/title', message: 'Required' }]}
        onValidate={onValidate}
      />,
    );
    const input = screen.getByLabelText('Title');
    expect(input.getAttribute('aria-invalid')).toBe('true');
    const described = input.getAttribute('aria-describedby') ?? '';
    expect(described).toContain('-help');
    expect(described).toContain('-error');
    expect(screen.getByRole('alert').textContent).toBe('Required');
    await waitFor(() =>
      expect(onValidate).toHaveBeenCalledWith([{ path: '/title', message: 'Required' }]),
    );
  });

  it('adds ARIA state and keyboard navigation to tabs', () => {
    const schema: SquisqAnnotatedSchema = {
      oneOf: [
        { type: 'string', title: 'Text option' },
        { type: 'number', title: 'Number option' },
      ],
      squisq: { control: 'tabs', label: 'Value type' },
    };
    render(<JsonEditor schema={schema} value="hello" onChange={() => {}} />);
    const tabs = screen.getAllByRole('tab');
    expect(tabs[0].getAttribute('aria-selected')).toBe('true');
    fireEvent.keyDown(tabs[0], { key: 'ArrowRight' });
    expect(tabs[1].getAttribute('aria-selected')).toBe('true');
    expect(screen.getByRole('tabpanel')).toBeTruthy();
  });
});

describe('JsonEditor rich text field', () => {
  function typeAtStart(initial: string): string {
    const onChange = vi.fn();
    const { container } = render(
      <Controlled
        schema={{ type: 'string', format: 'markdown' }}
        initial={initial}
        onValueChange={onChange}
      />,
    );
    const surface = container.querySelector('.ProseMirror') as HTMLElement & { editor: Editor };
    act(() => {
      surface.editor.commands.insertContentAt(1, 'X');
    });
    return onChange.mock.lastCall?.[0] as string;
  }

  it.each([
    ['a link and an image in a sentence', 'See [docs](https://x.test) ![a](a.png) end'],
    ['link and image titles', '[docs](media/a.pdf "Guide") ![a](a.png "Photo") end'],
    ['a linked image in a sentence', 'Status [![ok](ok.svg)](https://ci.test) now'],
    ['an image given as data', 'See ![dot](data:image/png;base64,iVBORw0KGgo=) here'],
    ['a sized image', 'See <img alt="a" src="a.png" width="240"> here'],
    ['formatting around inline code', 'See [`x`](https://x.test), **`b`**, *`i`* and ~~`s`~~ now'],
    ['the title of a link around an image', '[![a](a.png)](https://x.test "Guide")'],
    ['a row of linked images', '[![a](a.png)](https://a.test) [![b](b.png)](https://b.test)'],
    ['bare addresses', 'See https://x.test and <https://y.test> now'],
    ['a standalone image', 'Intro\n\n![a](a.png)\n\nEnd'],
    ['a standalone linked image', 'Intro\n\n[![a](a.png)](https://x.test)\n\nEnd'],
    [
      'blocks the field cannot show',
      'Intro\n\n## Sales {[sectionHeader]} {#sales}\n\n<video src="a.mp4" controls></video>\n\nEnd',
    ],
  ])('an edit keeps %s', (_name, markdown) => {
    expect(typeAtStart(markdown).trimEnd()).toBe(`X${markdown}`);
  });
});

describe('JsonEditor tabs', () => {
  const shapes: SquisqAnnotatedSchema = {
    oneOf: [
      { type: 'object', title: 'Circle', properties: { r: { type: 'string', title: 'R' } } },
      { type: 'object', title: 'Rect', properties: { w: { type: 'string', title: 'W' } } },
    ],
  };
  const activeTab = () => screen.getByRole('tab', { selected: true }).textContent;

  it('stays on the chosen tab while its fields are edited', () => {
    const onChange = vi.fn();
    render(<Controlled schema={shapes} initial={{ r: '1', x: '2' }} onValueChange={onChange} />);
    fireEvent.click(screen.getByRole('tab', { name: 'Rect' }));
    fireEvent.change(screen.getByLabelText('W'), { target: { value: 'a' } });
    expect(onChange).toHaveBeenLastCalledWith({ r: '1', x: '2', w: 'a' });
    expect(activeTab()).toBe('Rect');
  });

  it('follows a value the host replaces', () => {
    const { rerender } = render(
      <JsonEditor schema={shapes} value={{ r: '1' }} onChange={() => {}} />,
    );
    expect(activeTab()).toBe('Circle');
    rerender(<JsonEditor schema={shapes} value={{ w: '1' }} onChange={() => {}} />);
    expect(activeTab()).toBe('Rect');
  });

  it.each<[string, SquisqAnnotatedSchema, unknown, string]>([
    ['the fields it has', shapes, { w: '10' }, 'Rect'],
    [
      'a constant field, even when another branch has more of the fields',
      {
        oneOf: [
          {
            type: 'object',
            title: 'Text',
            properties: { type: { const: 'text' }, name: { type: 'string' }, min: {} },
          },
          { type: 'object', title: 'Number', properties: { type: { const: 'number' } } },
        ],
      },
      { type: 'number', name: 'n', min: 1 },
      'Number',
    ],
    [
      'a referenced schema',
      {
        oneOf: [{ $ref: '#/$defs/Words' }, { $ref: '#/$defs/Amount' }],
        $defs: {
          Words: { type: 'string', title: 'Words' },
          Amount: { type: 'number', title: 'Amount' },
        },
      },
      5,
      'Amount',
    ],
  ])('opens on the branch that matches %s', (_name, schema, initial, expected) => {
    render(<Controlled schema={schema} initial={initial} />);
    expect(activeTab()).toBe(expected);
  });
});

describe('JsonEditor numbers', () => {
  const mountNumber = (schema: SquisqAnnotatedSchema, initial: unknown) => {
    const onChange = vi.fn();
    render(<Controlled schema={schema} initial={initial} onValueChange={onChange} />);
    return { onChange, input: screen.getByRole<HTMLInputElement>('spinbutton') };
  };

  it.each<[SquisqAnnotatedSchema, number, 'Increase' | 'Decrease', number]>([
    [{ type: ['integer', 'null'] }, 5, 'Increase', 6],
    [{ type: 'number' }, 0.2, 'Increase', 0.3],
    [{ type: 'number', squisq: { step: 0.25 } }, 1.001, 'Decrease', 0.751],
    [{ type: 'number', multipleOf: 1e-7 }, 3e-7, 'Decrease', 2e-7],
    [{ type: 'integer', exclusiveMinimum: 0 }, 2, 'Decrease', 1],
    [{ type: 'integer', minimum: 3 }, 12, 'Decrease', 11],
  ])('steps %j from %d', (schema, initial, button, expected) => {
    const { onChange } = mountNumber(schema, initial);
    fireEvent.click(screen.getByRole('button', { name: button }));
    expect(onChange).toHaveBeenLastCalledWith(expected);
  });

  it('does not step onto or past an excluded limit', () => {
    const { onChange } = mountNumber({ type: 'number', exclusiveMinimum: 0 }, 0.05);
    fireEvent.click(screen.getByRole('button', { name: 'Decrease' }));
    expect(onChange).not.toHaveBeenCalled();
  });

  it('takes a number whose first digits are below the minimum', () => {
    const { onChange, input } = mountNumber({ type: 'integer', minimum: 10 }, 12);
    fireEvent.change(input, { target: { value: '2' } });
    expect(input.value).toBe('2');
    fireEvent.change(input, { target: { value: '25' } });
    fireEvent.blur(input);
    expect(onChange.mock.calls).toEqual([[25]]);
    expect(input.value).toBe('25');
  });

  it('brings a number into range when the field is left', () => {
    const { onChange, input } = mountNumber({ type: 'integer', exclusiveMinimum: 10 }, 12);
    fireEvent.change(input, { target: { value: '2' } });
    fireEvent.blur(input);
    expect(onChange).toHaveBeenLastCalledWith(11);
    expect(input.value).toBe('11');
  });

  it('gives way to a value the host sets while the field has the focus', () => {
    const onChange = vi.fn();
    const form = (value: number) => (
      <JsonEditor schema={{ type: 'integer', minimum: 10 }} value={value} onChange={onChange} />
    );
    const { rerender } = render(form(12));
    const input = screen.getByRole<HTMLInputElement>('spinbutton');
    fireEvent.change(input, { target: { value: '25' } });
    rerender(form(25));
    expect(input.value).toBe('25');
    rerender(form(12));
    expect(input.value).toBe('12');
    fireEvent.blur(input);
    expect(onChange.mock.calls).toEqual([[25]]);
  });

  it.each<[SquisqAnnotatedSchema, string, string, string]>([
    [{ type: 'number', minimum: 0, maximum: 1 }, '0.01', '0', '1'],
    [{ type: 'number', minimum: 0, maximum: 500 }, '0.1', '0', '500'],
    [{ type: ['integer', 'null'], minimum: 0, maximum: 10 }, '1', '0', '10'],
    [{ type: 'integer', exclusiveMinimum: 0, exclusiveMaximum: 10 }, '1', '1', '9'],
    [{ type: 'number', minimum: 0, maximum: 1, multipleOf: 0.25 }, '0.25', '0', '1'],
  ])('gives the slider of %j a step it can use', (schema, step, min, max) => {
    render(<Controlled schema={schema} initial={null} />);
    const slider = screen.getByRole<HTMLInputElement>('slider');
    expect([slider.step, slider.min, slider.max]).toEqual([step, min, max]);
  });

  it('chip-bin: adds a number to a list of nullable integers', () => {
    const onChange = vi.fn();
    render(
      <Controlled
        schema={{ type: 'array', items: { type: ['integer', 'null'] } }}
        initial={[1]}
        onValueChange={onChange}
      />,
    );
    const input = screen.getByPlaceholderText('+ Add');
    fireEvent.change(input, { target: { value: '7' } });
    fireEvent.keyDown(input, { key: 'Enter' });
    expect(onChange).toHaveBeenLastCalledWith([1, 7]);
  });
});

describe('JsonEditor controls', () => {
  it.each([
    [{}, 'Choose…'],
    [{ color: 'mauve' }, 'mauve'],
    [{ color: 'red' }, 'red'],
  ])('combobox: shows what %j holds', (initial, shown) => {
    const onChange = vi.fn();
    render(
      <Controlled
        schema={{
          type: 'object',
          properties: { color: { enum: ['red', 'blue', 'green', 'pink', 'gray'] } },
        }}
        initial={initial}
        onValueChange={onChange}
      />,
    );
    const select = screen.getByRole<HTMLSelectElement>('combobox');
    expect(select.selectedOptions[0].textContent).toBe(shown);
    fireEvent.change(select, { target: { value: 'red' } });
    expect(onChange).toHaveBeenLastCalledWith({ color: 'red' });
  });

  it.each<[SquisqAnnotatedSchema, string, string, string, string, string]>([
    [
      { type: 'string', squisq: { control: 'date' } },
      'date',
      '2024-05-01',
      '2024-05-01',
      '2024-05-02',
      '2024-05-02',
    ],
    [{ type: 'string', squisq: { control: 'time' } }, 'time', '10:30', '10:30', '10:45', '10:45'],
    [
      { type: 'string', format: 'date-time', squisq: { control: 'date' } },
      'date',
      '2024-05-01T10:30:05Z',
      '2024-05-01',
      '2024-05-02',
      '2024-05-02T10:30:05Z',
    ],
    [
      { type: 'string', format: 'date-time', squisq: { control: 'time' } },
      'time',
      '2024-05-01T10:30Z',
      '10:30',
      '10:45',
      '2024-05-01T10:45Z',
    ],
  ])('date: %j is a %s input', (schema, type, initial, shown, typed, expected) => {
    const onChange = vi.fn();
    render(
      <Controlled
        schema={{ type: 'object', properties: { at: schema } }}
        initial={{ at: initial }}
        onValueChange={onChange}
      />,
    );
    const input = screen.getByLabelText<HTMLInputElement>('at');
    expect(input.type).toBe(type);
    expect(input.value).toBe(shown);
    fireEvent.change(input, { target: { value: typed } });
    expect(onChange).toHaveBeenLastCalledWith({ at: expected });
  });

  it('color: the swatch shows a three-digit colour', () => {
    const { container } = render(
      <Controlled schema={{ type: 'string', format: 'color' }} initial="#f80" />,
    );
    expect(container.querySelector<HTMLInputElement>('input[type=color]')?.value).toBe('#ff8800');
  });

  it.each(['checkbox', 'toggle'] as const)('%s: prints its label once', (control) => {
    const { container } = render(
      <Controlled
        schema={{ type: 'boolean', squisq: { control, label: 'Published' } }}
        initial={true}
      />,
    );
    expect(container.textContent?.match(/Published/g)).toHaveLength(1);
    expect(screen.getByLabelText('Published')).toBeTruthy();
  });
});

describe('JsonEditor field names, help and errors', () => {
  it('names a referenced field with the words beside its $ref, then with its own', () => {
    render(
      <JsonEditor
        value={{ home: 'Oslo', work: 'Bergen' }}
        schema={{
          type: 'object',
          properties: {
            home: { $ref: '#/$defs/place', title: 'Home town', description: 'Where you sleep.' },
            work: { $ref: '#/$defs/place' },
          },
          $defs: { place: { type: 'string', title: 'Place', description: 'Any town.' } },
        }}
        onChange={() => {}}
      />,
    );
    expect(screen.getByRole<HTMLInputElement>('textbox', { name: 'Home town' }).value).toBe('Oslo');
    expect(screen.getByRole<HTMLInputElement>('textbox', { name: 'Place' }).value).toBe('Bergen');
    expect(screen.getByText('Where you sleep.')).toBeTruthy();
    expect(screen.getAllByText('Any town.')).toHaveLength(1);
  });

  it('names a field without a title after its property', () => {
    render(
      <Controlled
        schema={{
          type: 'object',
          properties: {
            name: { type: 'string' },
            owner: { type: 'object', properties: { email: { type: 'string' } } },
          },
        }}
        initial={{ name: 'x', owner: { email: 'y' } }}
      />,
    );
    expect(screen.getByLabelText<HTMLInputElement>('name').value).toBe('x');
    expect(screen.getByLabelText<HTMLInputElement>('email').value).toBe('y');
    expect(screen.getByRole('heading', { name: 'owner' })).toBeTruthy();
  });

  it.each<[string, SquisqAnnotatedSchema, unknown, string]>([
    ['rich text', { type: 'string', format: 'markdown' }, 'x', 'textbox'],
    ['card stack', { type: 'array', items: { type: 'object' } }, [], 'group'],
    ['tabs', { oneOf: [{ type: 'object' }] }, {}, 'group'],
    ['chip list', { type: 'array', items: { type: 'string' } }, [], 'textbox'],
    ['chip list of choices', { type: 'array', items: { enum: ['a'] } }, [], 'combobox'],
  ])('shows the label, help and error of a %s field', (_name, schema, initial, role) => {
    render(
      <JsonEditor
        schema={{
          type: 'object',
          properties: { body: { ...schema, title: 'Body', description: 'What it says' } },
        }}
        value={{ body: initial }}
        onChange={() => {}}
        validate={() => [{ path: '/body', message: 'Required' }]}
      />,
    );
    const field = screen.getByRole(role, { name: 'Body' });
    expect(screen.getAllByText('Body')).toHaveLength(1);
    expect(screen.getByRole('alert').textContent).toBe('Required');
    const describedBy = (field.getAttribute('aria-describedby') ?? '')
      .split(' ')
      .map((id) => document.getElementById(id)?.textContent);
    expect(describedBy).toContain('What it says');
  });

  it('shows the error of a group and of a tab once each', () => {
    render(
      <JsonEditor
        schema={{
          type: 'object',
          properties: {
            owner: { type: 'object', properties: {} },
            size: { oneOf: [{ type: 'string' }, { type: 'number' }] },
          },
        }}
        value={{ owner: {}, size: 'big' }}
        onChange={() => {}}
        validate={() => [
          { path: '/owner', message: 'No owner' },
          { path: '/size', message: 'Too big' },
        ]}
      />,
    );
    expect(screen.getAllByRole('alert').map((el) => el.textContent)).toEqual([
      'No owner',
      'Too big',
    ]);
  });

  it('chip-bin: the label focuses the add box', () => {
    render(
      <Controlled
        schema={{ type: 'array', title: 'Tags', items: { type: 'string' } }}
        initial={[]}
      />,
    );
    const label = screen.getByText<HTMLLabelElement>('Tags');
    expect(label.control).toBe(screen.getByPlaceholderText('+ Add'));
  });

  it('settles when the validator and its listener are written inline', () => {
    let renders = 0;
    const reported: string[] = [];
    function Host() {
      const [errors, setErrors] = useState<readonly JsonFormValidationError[]>([]);
      const [value, setValue] = useState<unknown>({ title: '' });
      renders += 1;
      if (renders > 20) throw new Error('renders without end');
      return (
        <>
          <output>{errors.length}</output>
          <JsonEditor
            schema={{ type: 'object', properties: { title: { type: 'string', title: 'Title' } } }}
            value={value}
            onChange={setValue}
            validate={(v) =>
              (v as { title: string }).title === '' ? [{ path: '/title', message: 'Required' }] : []
            }
            onValidate={(next) => {
              reported.push(next.map((e) => e.message).join());
              setErrors(next);
            }}
          />
        </>
      );
    }
    render(<Host />);
    expect(screen.getByRole('status').textContent).toBe('1');
    fireEvent.change(screen.getByLabelText('Title'), { target: { value: 'x' } });
    expect(screen.getByRole('status').textContent).toBe('0');
    expect(reported).toEqual(['Required', '']);
  });
});

describe('JsonEditor schemas that refer to themselves', () => {
  const tree: SquisqAnnotatedSchema = {
    $ref: '#/$defs/Node',
    $defs: {
      Node: {
        type: 'object',
        properties: {
          name: { type: 'string', default: 'New' },
          next: { $ref: '#/$defs/Node' },
          children: { type: 'array', items: { $ref: '#/$defs/Node' } },
        },
      },
    },
  };

  it('offers to add the next level instead of drawing it without end', () => {
    const onChange = vi.fn();
    render(<Controlled schema={tree} initial={{ name: 'A' }} onValueChange={onChange} />);
    fireEvent.click(screen.getByRole('button', { name: 'Add next' }));
    expect(onChange).toHaveBeenLastCalledWith({ name: 'A', next: { name: 'New', children: [] } });
    expect(screen.getAllByLabelText('name')).toHaveLength(2);
    expect(screen.getByRole('button', { name: 'Add next' })).toBeTruthy();
  });

  it('draws a list of referenced objects as cards and adds one with its defaults', () => {
    const onChange = vi.fn();
    render(<Controlled schema={tree} initial={{ name: 'A' }} onValueChange={onChange} />);
    fireEvent.click(screen.getByRole('button', { name: '+ Add' }));
    expect(onChange).toHaveBeenLastCalledWith({
      name: 'A',
      children: [{ name: 'New', children: [] }],
    });
    expect(screen.getByRole('heading', { name: 'Item 1' })).toBeTruthy();
  });
});

describe('JsonEditor field widths and required marks', () => {
  const field = (label: string) => screen.getByText(label).closest('.squisq-jf-field')?.className;

  it('lays the fields of a group side by side where they ask for it', () => {
    const schema: SquisqAnnotatedSchema = {
      type: 'object',
      properties: {
        first: { type: 'string', squisq: { width: 'half' } },
        size: { type: 'object', title: 'Size', properties: {}, squisq: { width: 'third' } },
        notes: { type: 'string' },
      },
    };
    const { container } = render(<Controlled schema={schema} initial={{}} />);
    expect(container.querySelector('.squisq-jf-group--grid')).toBeTruthy();
    expect(field('first')).toBe('squisq-jf-field squisq-jf-cell--half');
    expect(field('Size')).toBe('squisq-jf-field squisq-jf-cell--third');
    expect(field('notes')).toBe('squisq-jf-field');
  });

  it('stacks the fields of a group that asks for no width', () => {
    const schema: SquisqAnnotatedSchema = {
      type: 'object',
      properties: { name: { type: 'string', squisq: { width: 'full' } } },
    };
    const { container } = render(<Controlled schema={schema} initial={{}} />);
    expect(container.querySelector('.squisq-jf-group')?.className).toBe('squisq-jf-group');
    expect(field('name')).toBe('squisq-jf-field');
  });

  it('marks the fields a group requires, unless their hint says otherwise', () => {
    const schema: SquisqAnnotatedSchema = {
      type: 'object',
      required: ['name', 'size', 'agree', 'draft', 'address'],
      properties: {
        name: { type: 'string' },
        size: { type: 'string', enum: ['s', 'm'], squisq: { control: 'radio' } },
        agree: { type: 'boolean', squisq: { control: 'checkbox' } },
        draft: { type: 'string', squisq: { required: false } },
        address: { type: 'object', properties: { zip: { type: 'string' } } },
        nick: { type: 'string', squisq: { required: true } },
        age: { type: 'integer' },
      },
    };
    const { container } = render(<Controlled schema={schema} initial={{}} />);
    const marked = [...container.querySelectorAll('.squisq-jf-required')];
    expect(marked.map((el) => el.textContent)).toEqual([
      'name',
      'size',
      'agree',
      'address',
      'nick',
    ]);
    const required = (role: string, name: string) =>
      screen.getByRole(role, { name }).getAttribute('aria-required');
    expect(required('textbox', 'name')).toBe('true');
    expect(required('radiogroup', 'size')).toBe('true');
    expect(required('checkbox', 'agree')).toBe('true');
    expect(required('textbox', 'draft')).toBeNull();
    expect(required('spinbutton', 'age')).toBeNull();
  });
});
