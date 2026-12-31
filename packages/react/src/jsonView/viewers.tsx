/**
 * Read-only viewer renderers for `<JsonView>`. Each viewer is a small
 * pure function that takes a value + schema slice and renders inline.
 * Group / card-stack viewers recurse into `RenderNode`.
 */

import { useMemo } from 'react';
import {
  appendPointer,
  chooseControl,
  fieldWidth,
  getByPointer,
  resolveFlag,
  resolveRef,
  type ControlKind,
  type SquisqAnnotatedSchema,
} from '@bendyline/squisq/jsonForm';
import { parseMarkdown } from '@bendyline/squisq/markdown';
import { MarkdownRenderer } from '../MarkdownRenderer';
import { RenderNode } from './RenderNode';

export interface ViewerProps {
  value: unknown;
  schema: SquisqAnnotatedSchema;
  rootSchema: SquisqAnnotatedSchema;
  rootData: unknown;
}

// ── Primitive viewers ──────────────────────────────────────────────

export function TextViewer({ value }: ViewerProps) {
  if (value === undefined || value === null || value === '') {
    return <span className="squisq-jv-empty">—</span>;
  }
  return <span className="squisq-jv-value">{String(value)}</span>;
}

export function MultilineViewer({ value }: ViewerProps) {
  if (value === undefined || value === null || value === '') {
    return <span className="squisq-jv-empty">—</span>;
  }
  return <span className="squisq-jv-value squisq-jv-value--multiline">{String(value)}</span>;
}

export function RichTextViewer(props: ViewerProps) {
  const { value } = props;
  const nodes = useMemo(() => {
    if (typeof value !== 'string' || value === '') return null;
    try {
      const doc = parseMarkdown(value);
      return doc.children;
    } catch {
      return null;
    }
  }, [value]);
  // Markdown beyond the parser's limits is shown as written.
  if (!nodes) return <MultilineViewer {...props} />;
  return (
    <div className="squisq-jv-richtext">
      <MarkdownRenderer nodes={nodes} />
    </div>
  );
}

export function NumberViewer({ value }: ViewerProps) {
  if (value === undefined || value === null) {
    return <span className="squisq-jv-empty">—</span>;
  }
  return <span className="squisq-jv-value">{String(value)}</span>;
}

export function BooleanViewer({ value }: ViewerProps) {
  const on = Boolean(value);
  return (
    <span className={`squisq-jv-toggle squisq-jv-toggle--${on ? 'on' : 'off'}`}>
      {on ? 'On' : 'Off'}
    </span>
  );
}

export function EnumViewer({ value, schema }: ViewerProps) {
  if (value === undefined || value === null || value === '') {
    return <span className="squisq-jv-empty">—</span>;
  }
  const labels = schema.squisq?.enumLabels;
  const display = labels && typeof value === 'string' ? (labels[value] ?? value) : String(value);
  return <span className="squisq-jv-value">{display}</span>;
}

export function ColorViewer({ value }: ViewerProps) {
  if (typeof value !== 'string' || value === '') {
    return <span className="squisq-jv-empty">—</span>;
  }
  return (
    <span className="squisq-jv-color">
      <span className="squisq-jv-color__swatch" style={{ background: value }} aria-hidden />
      <span className="squisq-jv-color__hex">{value}</span>
    </span>
  );
}

const DATE_ONLY = /^\d{4}-\d{2}-\d{2}$/;

export function DateViewer({ value, schema }: ViewerProps) {
  if (typeof value !== 'string' || value === '') {
    return <span className="squisq-jv-empty">—</span>;
  }
  const fmt = schema.format;
  let display = value;
  try {
    const date = new Date(value);
    if (!Number.isNaN(date.getTime())) {
      if (DATE_ONLY.test(value)) {
        // Parsed as midnight UTC, which is the day before in the Americas.
        display = date.toLocaleDateString(undefined, { timeZone: 'UTC' });
      } else if (fmt === 'time') {
        display = date.toLocaleTimeString();
      } else if (fmt === 'date') {
        display = date.toLocaleDateString();
      } else {
        display = date.toLocaleString();
      }
    }
  } catch {
    /* fall through to raw value */
  }
  return <span className="squisq-jv-value">{display}</span>;
}

// ── Composite viewers ─────────────────────────────────────────────

/** The schema of an array's items, following a `$ref` as `RenderNode` does. */
function itemSchemaOf(
  schema: SquisqAnnotatedSchema,
  rootSchema: SquisqAnnotatedSchema,
): SquisqAnnotatedSchema {
  const items = (Array.isArray(schema.items) ? schema.items[0] : schema.items) ?? {};
  return resolveRef(items, rootSchema) ?? items;
}

export function ChipBinViewer({ value, schema, rootSchema }: ViewerProps) {
  if (!Array.isArray(value) || value.length === 0) {
    return <span className="squisq-jv-empty">—</span>;
  }
  const labels = itemSchemaOf(schema, rootSchema).squisq?.enumLabels;
  return (
    <div className="squisq-jv-chip-bin">
      {value.map((item, i) => {
        const label =
          labels && typeof item === 'string' ? (labels[item] ?? String(item)) : String(item);
        return (
          <span key={i} className="squisq-jv-chip">
            {label}
          </span>
        );
      })}
    </div>
  );
}

export function CardStackViewer(props: ViewerProps) {
  const { value, schema, rootSchema, rootData } = props;
  if (!Array.isArray(value) || value.length === 0) {
    return <span className="squisq-jv-empty">No items</span>;
  }
  const itemSchema = itemSchemaOf(schema, rootSchema);
  const itemLabel = itemSchema.squisq?.itemLabel ?? schema.squisq?.itemLabel;
  return (
    <div className="squisq-jv-card-stack">
      {value.map((item, i) => {
        const title = resolveItemTitle(itemLabel, item, i);
        return (
          <div key={i} className="squisq-jv-card">
            {title ? <h4 className="squisq-jv-card__title">{title}</h4> : null}
            <RenderNode
              value={item}
              schema={itemSchema}
              rootSchema={rootSchema}
              rootData={rootData}
              suppressTopGroupTitle
            />
          </div>
        );
      })}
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

export function GroupViewer(props: ViewerProps & { suppressTitle?: boolean }) {
  const { value, schema, rootSchema, rootData, suppressTitle } = props;
  const title = !suppressTitle ? (schema.squisq?.label ?? schema.title) : undefined;
  const help = schema.squisq?.help ?? schema.description;
  const obj = (value && typeof value === 'object' ? (value as Record<string, unknown>) : {}) ?? {};
  const propEntries = Object.entries(schema.properties ?? {});
  const grid = propEntries.some(([, field]) => fieldWidth(field, rootSchema) !== 'full');

  return (
    <section className={`squisq-jv-group${grid ? ' squisq-jv-group--grid' : ''}`}>
      {title ? <h3 className="squisq-jv-group__title">{title}</h3> : null}
      {help ? <p className="squisq-jv-group__help">{help}</p> : null}
      {propEntries.map(([key, propSchema]) => {
        const resolved = resolveRef(propSchema, rootSchema) ?? propSchema;
        if (resolveFlag(resolved.squisq?.hidden, rootData)) return null;
        const label = labelOf(propSchema) ?? labelOf(resolved) ?? key;
        const stacked = STACKED_KINDS.has(chooseControl(resolved, rootSchema));
        const width = fieldWidth(propSchema, rootSchema);
        const cell = width === 'full' ? '' : ` squisq-jv-cell--${width}`;
        return (
          <div key={key} className={(stacked ? 'squisq-jv-section' : 'squisq-jv-row') + cell}>
            <div
              className="squisq-jv-label"
              title={propSchema.squisq?.help ?? propSchema.description}
            >
              {label}
            </div>
            <div>
              <RenderNode
                value={ownMember(obj, key)}
                schema={propSchema}
                rootSchema={rootSchema}
                rootData={rootData}
                suppressTopGroupTitle
              />
            </div>
          </div>
        );
      })}
    </section>
  );
}

/**
 * A member of the data itself. `obj[key]` also finds what every object inherits:
 * in a schema that refers to itself, a property named `constructor` never ends.
 */
function ownMember(obj: Record<string, unknown>, key: string): unknown {
  return getByPointer(obj, appendPointer('', key));
}

function labelOf(schema: SquisqAnnotatedSchema): string | undefined {
  return schema.squisq?.label ?? schema.title;
}

/** Kinds too tall for the value column: they go below their label. */
const STACKED_KINDS: ReadonlySet<ControlKind> = new Set([
  'group',
  'card',
  'card-stack',
  'tabs',
  'richtext',
]);

export function TabsViewer(props: ViewerProps) {
  const { value, schema, rootSchema, rootData } = props;
  const branches = (schema.oneOf ?? schema.anyOf ?? []).map(
    (branch) => resolveRef(branch, rootSchema) ?? branch,
  );
  const fits = branches.map((branch) => branchFit(branch, value, rootSchema));
  const matchedIndex = fits.indexOf(Math.max(...fits));
  const branch = branches[matchedIndex];
  if (!branch) {
    return <TextViewer {...props} />;
  }
  return (
    <div className="squisq-jv-tabs">
      <span className="squisq-jv-tabs__discriminator">
        {labelOf(branch) ?? `Option ${matchedIndex + 1}`}
      </span>
      <RenderNode
        value={value}
        schema={branch}
        rootSchema={rootSchema}
        rootData={rootData}
        suppressTopGroupTitle
      />
    </div>
  );
}

/**
 * How well `value` fits one branch: -1 for another type, 0 for a `const` or
 * `enum` it contradicts, else more for each of its members the branch declares
 * with that type and for having all the required ones.
 */
function branchFit(
  branch: SquisqAnnotatedSchema,
  value: unknown,
  rootSchema: SquisqAnnotatedSchema,
): number {
  if (!matchesShape(branch, value)) return -1;
  if (!allowsValue(branch, value)) return 0;
  if (value === null || typeof value !== 'object' || Array.isArray(value)) return 1;
  const members = Object.entries(value).flatMap(([key, member]) => {
    const declared = branch.properties?.[key];
    return declared ? [{ member, schema: resolveRef(declared, rootSchema) ?? declared }] : [];
  });
  if (!members.every(({ member, schema }) => allowsValue(schema, member))) return 0;
  const fitting = members.filter(({ member, schema }) => matchesShape(schema, member));
  const complete = (branch.required ?? []).every((key) => key in value);
  return 1 + 2 * fitting.length + (complete ? 1 : 0);
}

function allowsValue(schema: SquisqAnnotatedSchema, value: unknown): boolean {
  const allowed = schema.const === undefined ? schema.enum : [schema.const];
  return !allowed || allowed.includes(value);
}

function matchesShape({ type }: SquisqAnnotatedSchema, value: unknown): boolean {
  if (type === undefined) return true;
  const actual = value === null ? 'null' : Array.isArray(value) ? 'array' : typeof value;
  const types = typeof type === 'string' ? [type] : type;
  return types.includes(actual) || (types.includes('integer') && Number.isInteger(value));
}

// ── Registry ──────────────────────────────────────────────────────

// eslint-disable-next-line react-refresh/only-export-components
export const VIEWERS: Record<ControlKind, React.ComponentType<ViewerProps>> = {
  text: TextViewer,
  multiline: MultilineViewer,
  richtext: RichTextViewer,
  color: ColorViewer,
  date: DateViewer,
  time: DateViewer,
  datetime: DateViewer,
  slider: NumberViewer,
  stepper: NumberViewer,
  segmented: EnumViewer,
  radio: EnumViewer,
  combobox: EnumViewer,
  toggle: BooleanViewer,
  checkbox: BooleanViewer,
  card: GroupViewer,
  group: GroupViewer,
  'card-stack': CardStackViewer,
  'chip-bin': ChipBinViewer,
  tabs: TabsViewer,
};
