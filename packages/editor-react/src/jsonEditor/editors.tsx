/**
 * Editable renderers for `<JsonEditor>`. Each editor is a small
 * controlled component that reads its slice from the
 * `JsonEditorContext` via JSON Pointer and writes back via
 * `setAtPath`. Composite renderers (group, card-stack, tabs) recurse
 * into `RenderNode`.
 */

import { useEffect, useId, useMemo, useRef, useState, type ChangeEvent } from 'react';
import {
  appendPointer,
  arrayItemKind,
  chooseControl,
  fieldWidth,
  getByPointer,
  primaryType,
  resolveRef,
  type ControlKind,
  type SquisqAnnotatedSchema,
} from '@bendyline/squisq/jsonForm';
import { colorInputValue } from '../utils/colorInputValue';
import { JsonEditorContext, useJsonEditor } from './JsonEditorContext';
import { RenderNode } from './RenderNode';
import { EmbeddedRichTextField } from './EmbeddedRichTextField';

export interface EditorProps {
  value: unknown;
  schema: SquisqAnnotatedSchema;
  pointer: string;
  disabled: boolean;
  /** The field's name. Groups and checkboxes draw it themselves. */
  label?: string;
  controlId?: string;
  labelledBy?: string;
  describedBy?: string;
  invalid?: boolean;
  required?: boolean;
}

function accessibilityProps(props: EditorProps) {
  return {
    id: props.controlId,
    'aria-labelledby': props.labelledBy,
    'aria-describedby': props.describedBy,
    'aria-invalid': props.invalid || undefined,
  };
}

/** For the roles that can be required: a switch, a slider and a plain group cannot. */
function inputAccessibilityProps(props: EditorProps) {
  return { ...accessibilityProps(props), 'aria-required': props.required || undefined };
}

// ── Helpers ───────────────────────────────────────────────────────

function asString(v: unknown): string {
  if (v === undefined || v === null) return '';
  return String(v);
}

function asNumber(v: unknown): number | '' {
  if (v === undefined || v === null || v === '') return '';
  const n = Number(v);
  return Number.isFinite(n) ? n : '';
}

/** The schema of an array's items as written, which can be a `$ref`. */
function itemsOf(
  schema: SquisqAnnotatedSchema,
  fallbackType: 'string' | 'object',
): SquisqAnnotatedSchema {
  const items = Array.isArray(schema.items) ? schema.items[0] : schema.items;
  return items ?? { type: fallbackType };
}

// ── Primitive editors ────────────────────────────────────────────

export function TextEditor(props: EditorProps) {
  const { value, schema, pointer, disabled } = props;
  const { setAtPath } = useJsonEditor();
  return (
    <input
      {...inputAccessibilityProps(props)}
      type="text"
      className="squisq-jf-input"
      value={asString(value)}
      placeholder={schema.squisq?.placeholder}
      disabled={disabled}
      onChange={(e) => setAtPath(pointer, e.target.value)}
    />
  );
}

export function MultilineEditor(props: EditorProps) {
  const { value, schema, pointer, disabled } = props;
  const { setAtPath } = useJsonEditor();
  const ref = useRef<HTMLTextAreaElement>(null);
  // Auto-grow vertically.
  useEffect(() => {
    const ta = ref.current;
    if (!ta) return;
    ta.style.height = 'auto';
    ta.style.height = `${ta.scrollHeight + 2}px`;
  }, [value]);
  return (
    <textarea
      {...inputAccessibilityProps(props)}
      ref={ref}
      className="squisq-jf-textarea"
      value={asString(value)}
      placeholder={schema.squisq?.placeholder}
      disabled={disabled}
      onChange={(e) => setAtPath(pointer, e.target.value)}
    />
  );
}

export function RichTextEditor(props: EditorProps) {
  const { value, schema, pointer, disabled } = props;
  const { setAtPath } = useJsonEditor();
  return (
    <EmbeddedRichTextField
      attributes={inputAccessibilityProps(props)}
      value={asString(value)}
      placeholder={schema.squisq?.placeholder}
      readOnly={disabled}
      onChange={(md) => setAtPath(pointer, md)}
    />
  );
}

/** How many decimals `n` is written with. */
function decimalsOf(n: number): number {
  const [digits, exponent = '0'] = String(n).split('e');
  return Math.max(0, (digits.split('.')[1] ?? '').length - Number(exponent));
}

/** `a + b` without the noise of binary fractions: 0.2 + 0.1 is 0.3. */
function addDecimals(a: number, b: number): number {
  return Number((a + b).toFixed(Math.min(100, Math.max(decimalsOf(a), decimalsOf(b)))));
}

/** The step of a number field and the range it offers; `fraction` steps a decimal field that sets none. */
function numberRules(schema: SquisqAnnotatedSchema, fraction = 0.1) {
  const isInt = primaryType(schema) === 'integer';
  const step = schema.squisq?.step ?? schema.multipleOf ?? (isInt ? 1 : fraction);
  const above = schema.exclusiveMinimum ?? -Infinity;
  const below = schema.exclusiveMaximum ?? Infinity;
  // The range starts one step inside a limit that is itself excluded.
  const min = Math.max(
    schema.minimum ?? -Infinity,
    above === -Infinity ? above : addDecimals(isInt ? Math.floor(above) : above, step),
  );
  const max = Math.min(
    schema.maximum ?? Infinity,
    below === Infinity ? below : addDecimals(isInt ? Math.ceil(below) : below, -step),
  );
  /** The nearest number the schema allows. */
  const fit = (typed: number): number => {
    const n = isInt ? Math.round(typed) : typed;
    if (n <= above || n < (schema.minimum ?? -Infinity)) return isInt ? Math.ceil(min) : min;
    if (n >= below || n > (schema.maximum ?? Infinity)) return isInt ? Math.floor(max) : max;
    return n;
  };
  return { step, min, max, fit };
}

export function NumberStepperEditor(props: EditorProps) {
  const { value, schema, pointer, disabled } = props;
  const { setAtPath } = useJsonEditor();
  const { step, fit } = numberRules(schema);
  const num = asNumber(value);
  // The text being typed. Its first digits are often outside the limits, so
  // only a number that fits is written, and the limits apply on leaving.
  // It counts only while the field still has the value it was typed over.
  const [draft, setDraft] = useState<{ text: string; over: number | '' } | null>(null);
  const text = draft && draft.over === num ? draft.text : null;
  const stepBy = (delta: number) => {
    setDraft(null);
    const next = fit(addDecimals(num || 0, delta));
    if (num === '' || (next - num) * delta > 0) setAtPath(pointer, next);
  };
  const leave = () => {
    const typed = asNumber(text);
    if (typed !== '' && fit(typed) !== num) setAtPath(pointer, fit(typed));
    setDraft(null);
  };
  return (
    <span className="squisq-jf-stepper">
      <button
        type="button"
        className="squisq-jf-stepper__btn"
        disabled={disabled}
        onClick={() => stepBy(-step)}
        aria-label="Decrease"
      >
        −
      </button>
      <input
        {...inputAccessibilityProps(props)}
        className="squisq-jf-stepper__input"
        type="number"
        value={text ?? num}
        step={step}
        disabled={disabled}
        onChange={(e: ChangeEvent<HTMLInputElement>) => {
          const typed = asNumber(e.target.value);
          const fits = typed === '' || fit(typed) === typed;
          setDraft({ text: e.target.value, over: fits ? typed : num });
          if (fits) setAtPath(pointer, typed === '' ? undefined : typed);
        }}
        onBlur={leave}
        onKeyDown={(e) => {
          if (e.key === 'Enter') leave();
        }}
      />
      <button
        type="button"
        className="squisq-jf-stepper__btn"
        disabled={disabled}
        onClick={() => stepBy(step)}
        aria-label="Increase"
      >
        +
      </button>
    </span>
  );
}

export function SliderEditor(props: EditorProps) {
  const { value, schema, pointer, disabled } = props;
  const { setAtPath } = useJsonEditor();
  const span =
    (schema.maximum ?? schema.exclusiveMaximum ?? 100) -
    (schema.minimum ?? schema.exclusiveMinimum ?? 0);
  // At least a hundred positions, however short the range is.
  const fraction = Math.min(0.1, 10 ** Math.floor(Math.log10(span / 100)));
  const rules = numberRules(schema, fraction || 0.1);
  const step = rules.step;
  const min = Number.isFinite(rules.min) ? rules.min : 0;
  const max = Number.isFinite(rules.max) ? rules.max : 100;
  const num = asNumber(value);
  const display = typeof num === 'number' ? num : min;
  return (
    <span className="squisq-jf-slider-row">
      <input
        {...accessibilityProps(props)}
        type="range"
        className="squisq-jf-slider"
        min={min}
        max={max}
        step={step}
        value={display}
        disabled={disabled}
        onChange={(e) => setAtPath(pointer, Number(e.target.value))}
      />
      <span className="squisq-jf-slider-readout">{display}</span>
    </span>
  );
}

export function ToggleEditor(props: EditorProps) {
  const { value, pointer, disabled } = props;
  const { setAtPath } = useJsonEditor();
  const on = Boolean(value);
  return (
    <button
      {...accessibilityProps(props)}
      type="button"
      className={`squisq-jf-toggle${on ? ' squisq-jf-toggle--on' : ''}`}
      disabled={disabled}
      onClick={() => setAtPath(pointer, !on)}
      aria-pressed={on}
    >
      <span className="squisq-jf-toggle__track">
        <span className="squisq-jf-toggle__thumb" />
      </span>
      <span className="squisq-jf-toggle__label">{on ? 'On' : 'Off'}</span>
    </button>
  );
}

export function CheckboxEditor(props: EditorProps) {
  const { value, pointer, disabled } = props;
  const { setAtPath } = useJsonEditor();
  const generatedId = useId();
  const id = props.controlId ?? generatedId;
  return (
    <label htmlFor={id} className="squisq-jf-toggle">
      <input
        aria-labelledby={props.labelledBy}
        aria-describedby={props.describedBy}
        aria-invalid={props.invalid || undefined}
        aria-required={props.required || undefined}
        id={id}
        type="checkbox"
        checked={Boolean(value)}
        disabled={disabled}
        onChange={(e) => setAtPath(pointer, e.target.checked)}
      />
      <span id={props.labelledBy} className={props.required ? 'squisq-jf-required' : undefined}>
        {props.label}
      </span>
    </label>
  );
}

function enumOptions(schema: SquisqAnnotatedSchema): { value: unknown; label: string }[] {
  const labels = schema.squisq?.enumLabels;
  return (schema.enum ?? []).map((v) => ({
    value: v,
    label: labels && typeof v === 'string' ? (labels[v] ?? String(v)) : String(v),
  }));
}

export function SegmentedEditor(props: EditorProps) {
  const { value, schema, pointer, disabled } = props;
  const { setAtPath } = useJsonEditor();
  const options = enumOptions(schema);
  return (
    <span {...accessibilityProps(props)} className="squisq-jf-segmented" role="group">
      {options.map((opt, i) => {
        const active = value === opt.value;
        return (
          <button
            key={i}
            type="button"
            className={`squisq-jf-segmented__btn${active ? ' squisq-jf-segmented__btn--active' : ''}`}
            disabled={disabled}
            onClick={() => setAtPath(pointer, opt.value)}
            aria-pressed={active}
          >
            {opt.label}
          </button>
        );
      })}
    </span>
  );
}

export function RadioEditor(props: EditorProps) {
  const { value, schema, pointer, disabled } = props;
  const { setAtPath } = useJsonEditor();
  const options = enumOptions(schema);
  const name = useId();
  return (
    <div {...inputAccessibilityProps(props)} className="squisq-jf-radio" role="radiogroup">
      {options.map((opt, i) => {
        const active = value === opt.value;
        return (
          <label key={i} className="squisq-jf-radio__option">
            <input
              type="radio"
              name={name}
              checked={active}
              disabled={disabled}
              onChange={() => setAtPath(pointer, opt.value)}
            />
            {opt.label}
          </label>
        );
      })}
    </div>
  );
}

export function ComboboxEditor(props: EditorProps) {
  const { value, schema, pointer, disabled } = props;
  const { setAtPath } = useJsonEditor();
  const options = enumOptions(schema);
  const shown = asString(value);
  const chosen = options.find((opt) => asString(opt.value) === shown);
  return (
    <select
      {...inputAccessibilityProps(props)}
      className="squisq-jf-select"
      value={chosen ? String(chosen.value) : ''}
      disabled={disabled}
      onChange={(e) => {
        const raw = e.target.value;
        const matched = options.find((opt) => String(opt.value) === raw);
        setAtPath(pointer, matched ? matched.value : raw);
      }}
    >
      {chosen ? null : (
        <option value="" disabled>
          {shown || (schema.squisq?.placeholder ?? 'Choose…')}
        </option>
      )}
      {options.map((opt, i) => (
        <option key={i} value={String(opt.value)}>
          {opt.label}
        </option>
      ))}
    </select>
  );
}

export function ColorEditor(props: EditorProps) {
  const { value, pointer, disabled } = props;
  const { setAtPath } = useJsonEditor();
  return (
    <span className="squisq-jf-color">
      <input
        {...accessibilityProps(props)}
        type="color"
        className="squisq-jf-color__input"
        value={colorInputValue(value)}
        disabled={disabled}
        onChange={(e) => setAtPath(pointer, e.target.value)}
      />
      <input
        type="text"
        className="squisq-jf-input squisq-jf-color__hex"
        value={asString(value)}
        disabled={disabled}
        onChange={(e) => setAtPath(pointer, e.target.value)}
      />
    </span>
  );
}

/** A clock time, after a date or alone: the date, the minutes, the seconds, the time zone. */
const CLOCK_VALUE_RE = /^(.*?)(\d{2}:\d{2})(:\d{2}(?:\.\d+)?)?(Z|[+-]\d{2}:?\d{2})?$/i;

const NOTHING_HIDDEN = { date: '', time: '', seconds: '', zone: '' };

export function DateEditor(props: EditorProps) {
  const { value, schema, pointer, disabled } = props;
  const { setAtPath } = useJsonEditor();
  const kind = chooseControl(schema);
  const inputType = kind === 'date' || kind === 'time' ? kind : 'datetime-local';
  // The browser's inputs have no time zone, `datetime-local` shows minutes only,
  // and a hint can ask for one half of a date-time. What an input cannot show is
  // written back as it was. It is held in a ref because the input reads '' while
  // one of its parts is being retyped.
  const hiddenRef = useRef(NOTHING_HIDDEN);
  let display = asString(value);
  const clock = CLOCK_VALUE_RE.exec(display);
  if (clock) {
    const [, date, minutes, seconds = '', zone = ''] = clock;
    hiddenRef.current = { date, time: display.slice(10), seconds, zone };
    if (inputType === 'date') display = date.slice(0, 10);
    else display = inputType === 'time' ? minutes + seconds : date + minutes;
  } else if (display !== '') {
    hiddenRef.current = NOTHING_HIDDEN;
  }
  const withHiddenParts = (typed: string): string => {
    if (typed === '') return typed;
    const { date, time, seconds, zone } = hiddenRef.current;
    if (inputType === 'date') return typed + time;
    const start = inputType === 'time' ? date : '';
    if (/:\d{2}:\d{2}/.test(typed)) return start + typed + zone;
    // A time input shows its seconds, and leaves them out when they are zero.
    return start + typed + (inputType === 'time' && seconds ? ':00' : seconds) + zone;
  };
  return (
    <input
      {...inputAccessibilityProps(props)}
      type={inputType}
      className="squisq-jf-input"
      value={display}
      disabled={disabled}
      onChange={(e) => setAtPath(pointer, withHiddenParts(e.target.value))}
    />
  );
}

// ── Composite editors ────────────────────────────────────────────

export function GroupEditor(props: EditorProps) {
  const { value, schema, pointer, disabled, label, required } = props;
  const { rootSchema } = useJsonEditor();
  const help = schema.squisq?.help ?? schema.description;
  const obj = (value && typeof value === 'object' ? (value as Record<string, unknown>) : {}) ?? {};
  const propEntries = Object.entries(schema.properties ?? {});
  const grid = propEntries.some(([, field]) => fieldWidth(field, rootSchema) !== 'full');

  return (
    <section className={`squisq-jf-group${grid ? ' squisq-jf-group--grid' : ''}`}>
      {label ? (
        <h3 className={`squisq-jf-group__title${required ? ' squisq-jf-required' : ''}`}>
          {label}
        </h3>
      ) : null}
      {help ? <p className="squisq-jf-group__help">{help}</p> : null}
      {propEntries.map(([key, propSchema]) => (
        <RenderNode
          key={key}
          // The data's own member: `obj[key]` also finds what every object inherits.
          value={getByPointer(obj, appendPointer('', key))}
          schema={propSchema}
          pointer={appendPointer(pointer, key)}
          name={key}
          parentDisabled={disabled}
          required={schema.required?.includes(key)}
        />
      ))}
    </section>
  );
}

export function ChipBinEditor(props: EditorProps) {
  const { value, schema, pointer, disabled } = props;
  const { rootSchema, setAtPath } = useJsonEditor();
  const items: unknown[] = Array.isArray(value) ? value : [];
  const itemsSchema = itemsOf(schema, 'string');
  const itemSchema = resolveRef(itemsSchema, rootSchema) ?? itemsSchema;
  const labels = itemSchema.squisq?.enumLabels;
  const enumOpts = itemSchema.enum;
  const [draft, setDraft] = useState('');

  const remove = (index: number) => {
    const next = items.slice();
    next.splice(index, 1);
    setAtPath(pointer, next);
  };
  const parsedDraft = draft.trim() === '' ? null : coerceToSchema(draft.trim(), itemSchema);
  const addDraft = () => {
    // Text the item type cannot hold stays in the box to be corrected.
    if (parsedDraft === null || parsedDraft === undefined) return;
    setAtPath(pointer, [...items, parsedDraft]);
    setDraft('');
  };

  return (
    <div className="squisq-jf-chip-bin" role="group" aria-labelledby={props.labelledBy}>
      {items.map((item, i) => {
        const display =
          labels && typeof item === 'string' ? (labels[item] ?? String(item)) : String(item);
        return (
          <span key={i} className="squisq-jf-chip">
            {display}
            <button
              type="button"
              className="squisq-jf-chip__remove"
              disabled={disabled}
              onClick={() => remove(i)}
              aria-label={`Remove ${display}`}
            >
              ×
            </button>
          </span>
        );
      })}
      {!disabled && enumOpts && enumOpts.length > 0 ? (
        <select
          {...accessibilityProps(props)}
          className="squisq-jf-select"
          value=""
          onChange={(e) => {
            const option = enumOpts.find((v) => String(v) === e.target.value && !items.includes(v));
            if (option !== undefined) setAtPath(pointer, [...items, option]);
          }}
          style={{ width: 'auto' }}
        >
          <option value="" disabled>
            {schema.squisq?.addLabel ?? '+ Add'}
          </option>
          {enumOpts
            .filter((v: unknown) => !items.includes(v))
            .map((v: unknown, i: number) => (
              <option key={i} value={String(v)}>
                {labels && typeof v === 'string' ? (labels[v] ?? String(v)) : String(v)}
              </option>
            ))}
        </select>
      ) : !disabled ? (
        <input
          {...accessibilityProps(props)}
          type="text"
          className="squisq-jf-chip-bin__add-input"
          placeholder={schema.squisq?.addLabel ?? '+ Add'}
          value={draft}
          aria-invalid={parsedDraft === undefined || props.invalid || undefined}
          onChange={(e) => setDraft(e.target.value)}
          onKeyDown={(e) => {
            if (e.key === 'Enter' || e.key === ',') {
              e.preventDefault();
              addDraft();
            }
          }}
          onBlur={addDraft}
        />
      ) : null}
    </div>
  );
}

/** The value `raw` stands for, or undefined when the item type cannot hold it. */
function coerceToSchema(raw: string, schema: SquisqAnnotatedSchema): unknown {
  switch (primaryType(schema)) {
    case 'integer':
      return Number.isInteger(Number(raw)) ? Number(raw) : undefined;
    case 'number':
      return Number.isFinite(Number(raw)) ? Number(raw) : undefined;
    case 'boolean':
      return raw === 'true' || raw === '1';
    default:
      return raw;
  }
}

export function CardStackEditor(props: EditorProps) {
  const { value, schema, pointer, disabled } = props;
  const { rootSchema, setAtPath } = useJsonEditor();
  const items: unknown[] = Array.isArray(value) ? value : [];
  const itemSchema = itemsOf(schema, 'object');
  const itemLabel =
    (resolveRef(itemSchema, rootSchema) ?? itemSchema).squisq?.itemLabel ??
    schema.squisq?.itemLabel;
  const addLabel = schema.squisq?.addLabel ?? '+ Add';

  const updateItems = (next: unknown[]) => setAtPath(pointer, next);
  const addItem = () => {
    const item = defaultForSchema(itemSchema, rootSchema);
    // A schema that says nothing is shown as a text field.
    updateItems([...items, item === undefined ? '' : item]);
  };
  const removeItem = (i: number) => {
    const next = items.slice();
    next.splice(i, 1);
    updateItems(next);
  };
  const moveItem = (i: number, delta: number) => {
    const j = i + delta;
    if (j < 0 || j >= items.length) return;
    const next = items.slice();
    [next[i], next[j]] = [next[j], next[i]];
    updateItems(next);
  };

  return (
    <div {...accessibilityProps(props)} role="group">
      <div className="squisq-jf-card-stack">
        {items.map((item, i) => {
          const title = resolveItemTitle(itemLabel, item, i);
          return (
            <div key={i} className="squisq-jf-card">
              <div className="squisq-jf-card__header">
                <h4 className="squisq-jf-card__title">{title}</h4>
                {!disabled ? (
                  <span className="squisq-jf-card__actions">
                    <button
                      type="button"
                      className="squisq-jf-icon-btn"
                      onClick={() => moveItem(i, -1)}
                      disabled={i === 0}
                      aria-label="Move up"
                      title="Move up"
                    >
                      ↑
                    </button>
                    <button
                      type="button"
                      className="squisq-jf-icon-btn"
                      onClick={() => moveItem(i, +1)}
                      disabled={i === items.length - 1}
                      aria-label="Move down"
                      title="Move down"
                    >
                      ↓
                    </button>
                    <button
                      type="button"
                      className="squisq-jf-icon-btn squisq-jf-icon-btn--danger"
                      onClick={() => removeItem(i)}
                      aria-label={schema.squisq?.removeLabel ?? 'Remove'}
                      title={schema.squisq?.removeLabel ?? 'Remove'}
                    >
                      ×
                    </button>
                  </span>
                ) : null}
              </div>
              <RenderNode
                value={item}
                schema={itemSchema}
                pointer={`${pointer}/${i}`}
                parentDisabled={disabled}
                suppressTopGroupTitle
              />
            </div>
          );
        })}
      </div>
      {!disabled ? (
        <button
          type="button"
          className="squisq-jf-add-btn"
          onClick={addItem}
          style={{ marginTop: 8 }}
        >
          {addLabel}
        </button>
      ) : null}
    </div>
  );
}

function resolveItemTitle(
  spec: string | { fromField: string } | undefined,
  item: unknown,
  index: number,
): string {
  if (!spec) return `Item ${index + 1}`;
  if (typeof spec === 'string') return spec;
  if (item && typeof item === 'object') {
    const v = (item as Record<string, unknown>)[spec.fromField];
    if (typeof v === 'string' && v !== '') return v;
    if (typeof v === 'number') return String(v);
  }
  return `Item ${index + 1}`;
}

// eslint-disable-next-line react-refresh/only-export-components
export function defaultForSchema(
  schemaOrRef: SquisqAnnotatedSchema,
  rootSchema: SquisqAnnotatedSchema,
  openRefs: readonly string[] = [],
): unknown {
  const ref = schemaOrRef.$ref;
  // A schema that refers to itself has no end; its next level is left out.
  if (ref && openRefs.includes(ref)) return undefined;
  const refs = ref ? [...openRefs, ref] : openRefs;
  const schema = resolveRef(schemaOrRef, rootSchema) ?? schemaOrRef;
  if (schema.default !== undefined) return schema.default;
  if (schema.const !== undefined) return schema.const;
  const t = primaryType(schema) ?? (schema.properties && 'object');
  if (t === undefined) {
    // What its control shows first: the first choice, or the first tab.
    if (schema.enum?.length) return schema.enum[0];
    const [branch] = schema.oneOf ?? schema.anyOf ?? [];
    return branch && defaultForSchema(branch, rootSchema, refs);
  }
  switch (t) {
    case 'object': {
      const out: Record<string, unknown> = {};
      for (const [k, v] of Object.entries(schema.properties ?? {})) {
        out[k] = defaultForSchema(v, rootSchema, refs);
      }
      return out;
    }
    case 'array':
      return [];
    case 'string':
      return '';
    case 'number':
    case 'integer':
      return (schema.minimum ?? 0) as number;
    case 'boolean':
      return false;
    default:
      return undefined;
  }
}

export function TabsEditor(props: EditorProps) {
  const { value, schema, pointer, disabled } = props;
  const form = useJsonEditor();
  const { rootSchema } = form;
  const tabsId = useId().replace(/:/g, '');
  const branches = (schema.oneOf ?? schema.anyOf ?? []) as readonly SquisqAnnotatedSchema[];
  const [active, setActive] = useState(() => pickMatchingBranch(branches, value, rootSchema));
  // A half-filled value fits several branches, so an edit made in the open tab
  // must not choose another one; only a value from elsewhere does.
  const editedHere = useRef(false);
  const branchForm = useMemo(
    () => ({
      ...form,
      setAtPath: (path: string, next: unknown) => {
        editedHere.current = true;
        form.setAtPath(path, next);
      },
    }),
    [form],
  );
  useEffect(() => {
    if (!editedHere.current) {
      setActive((current) => pickMatchingBranch(branches, value, rootSchema, current));
    }
    editedHere.current = false;
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [value]);

  const branch = branches[active];
  if (!branch) return null;
  const activateTab = (index: number) => {
    const next = (index + branches.length) % branches.length;
    setActive(next);
    requestAnimationFrame(() => document.getElementById(`${tabsId}-tab-${next}`)?.focus());
  };
  return (
    <div {...accessibilityProps(props)} role="group">
      <div className="squisq-jf-tabs__strip" role="tablist">
        {branches.map((b, i) => (
          <button
            key={i}
            type="button"
            className={`squisq-jf-tabs__tab${i === active ? ' squisq-jf-tabs__tab--active' : ''}`}
            disabled={disabled}
            onClick={() => setActive(i)}
            onKeyDown={(event) => {
              if (event.key === 'ArrowRight' || event.key === 'ArrowDown') {
                event.preventDefault();
                activateTab(i + 1);
              } else if (event.key === 'ArrowLeft' || event.key === 'ArrowUp') {
                event.preventDefault();
                activateTab(i - 1);
              } else if (event.key === 'Home') {
                event.preventDefault();
                activateTab(0);
              } else if (event.key === 'End') {
                event.preventDefault();
                activateTab(branches.length - 1);
              }
            }}
            role="tab"
            id={`${tabsId}-tab-${i}`}
            aria-selected={i === active}
            aria-controls={`${tabsId}-panel`}
            tabIndex={i === active ? 0 : -1}
          >
            {branchLabel(resolveRef(b, rootSchema) ?? b) ?? `Option ${i + 1}`}
          </button>
        ))}
      </div>
      <div id={`${tabsId}-panel`} role="tabpanel" aria-labelledby={`${tabsId}-tab-${active}`}>
        <JsonEditorContext.Provider value={branchForm}>
          <RenderNode value={value} schema={branch} pointer={pointer} parentDisabled={disabled} />
        </JsonEditorContext.Provider>
      </div>
    </div>
  );
}

function branchLabel(branch: SquisqAnnotatedSchema): string | undefined {
  return branch.squisq?.label ?? branch.title;
}

/** The branch `value` fits best; `current` wins a tie. */
function pickMatchingBranch(
  branches: readonly SquisqAnnotatedSchema[],
  value: unknown,
  root: SquisqAnnotatedSchema,
  current = 0,
): number {
  const fits = branches.map((branch) => branchFit(branch, value, root));
  const best = Math.max(...fits);
  return fits[current] === best ? current : Math.max(0, fits.indexOf(best));
}

/**
 * How well a branch describes a value: the number of its fields that the value
 * has, less a little for each required one that is missing. A constant that
 * differs outweighs any number of fields.
 */
function branchFit(
  branch: SquisqAnnotatedSchema,
  value: unknown,
  root: SquisqAnnotatedSchema,
): number {
  const schema = resolveRef(branch, root) ?? branch;
  if (!hasSchemaType(schema, value)) return -Infinity;
  let fit = hasOtherConstant(schema, value) ? -1000 : 0;
  if (value === null || typeof value !== 'object') return fit;
  const fields = value as Record<string, unknown>;
  for (const [key, field] of Object.entries(schema.properties ?? {})) {
    const fieldSchema = resolveRef(field, root) ?? field;
    if (fields[key] === undefined) fit -= schema.required?.includes(key) ? 0.001 : 0;
    else if (hasOtherConstant(fieldSchema, fields[key])) fit -= 1000;
    else if (hasSchemaType(fieldSchema, fields[key])) fit += 1;
  }
  return fit;
}

function hasOtherConstant({ const: constant, enum: allowed }: SquisqAnnotatedSchema, v: unknown) {
  return constant !== undefined ? constant !== v : allowed !== undefined && !allowed.includes(v);
}

function hasSchemaType({ type }: SquisqAnnotatedSchema, value: unknown): boolean {
  if (type === undefined) return true;
  const actual = value === null ? 'null' : Array.isArray(value) ? 'array' : typeof value;
  const types = typeof type === 'string' ? [type] : type;
  return types.includes(actual) || (types.includes('integer') && Number.isInteger(value));
}

// ── Registry ──────────────────────────────────────────────────────

// eslint-disable-next-line react-refresh/only-export-components
export const EDITORS: Record<ControlKind, React.ComponentType<EditorProps>> = {
  text: TextEditor,
  multiline: MultilineEditor,
  richtext: RichTextEditor,
  color: ColorEditor,
  date: DateEditor,
  time: DateEditor,
  datetime: DateEditor,
  slider: SliderEditor,
  stepper: NumberStepperEditor,
  segmented: SegmentedEditor,
  radio: RadioEditor,
  combobox: ComboboxEditor,
  toggle: ToggleEditor,
  checkbox: CheckboxEditor,
  card: GroupEditor,
  group: GroupEditor,
  'card-stack': CardStackEditor,
  'chip-bin': ChipBinEditor,
  tabs: TabsEditor,
};

/** True when the control is not one form element that a `<label>` can point at. */
// eslint-disable-next-line react-refresh/only-export-components
export function isCompositeControl(
  kind: ControlKind,
  schema: SquisqAnnotatedSchema,
  rootSchema: SquisqAnnotatedSchema,
): boolean {
  if (kind === 'group' || kind === 'card' || kind === 'tabs' || kind === 'card-stack') return true;
  if (kind === 'richtext') return true;
  if (kind === 'chip-bin') return arrayItemKind(schema, rootSchema) === 'object';
  return false;
}
