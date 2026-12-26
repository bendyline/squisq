/**
 * Recursive editor dispatcher: looks at a schema slice, evaluates
 * `hidden`/`disabled` rules, picks an editor component, and wraps it
 * with label + help + error chrome. A group draws its own title and
 * help, and a checkbox its own label.
 */

import {
  chooseControl,
  fieldWidth,
  resolveFlag,
  resolveRef,
  type SquisqAnnotatedSchema,
} from '@bendyline/squisq/jsonForm';
import { createContext, useContext, useId, useMemo } from 'react';
import { useJsonEditor } from './JsonEditorContext';
import { EDITORS, defaultForSchema, isCompositeControl } from './editors';

/** The `$ref`s around a node, so that a schema that refers to itself is not drawn without end. */
const OpenRefs = createContext<readonly string[]>([]);

const labelOf = (schema: SquisqAnnotatedSchema) => schema.squisq?.label ?? schema.title;
const helpOf = (schema: SquisqAnnotatedSchema) => schema.squisq?.help ?? schema.description;

export interface RenderNodeProps {
  value: unknown;
  schema: SquisqAnnotatedSchema;
  pointer: string;
  /** The property name, which names a field that has no label or title. */
  name?: string;
  parentDisabled?: boolean;
  /** The group around the field lists it as required; the field's own hint wins. */
  required?: boolean;
  suppressTopGroupTitle?: boolean;
}

export function RenderNode(props: RenderNodeProps): React.ReactElement | null {
  const generatedId = useId().replace(/:/g, '');
  const { rootSchema, rootData, errors, setAtPath } = useJsonEditor();
  const outerRefs = useContext(OpenRefs);
  const ref = props.schema.$ref;
  const openRefs = useMemo(() => (ref ? [...outerRefs, ref] : outerRefs), [outerRefs, ref]);
  const resolved = resolveRef(props.schema, rootSchema) ?? props.schema;

  if (resolveFlag(resolved.squisq?.hidden, rootData)) return null;

  const disabled =
    (props.parentDisabled ?? false) || resolveFlag(resolved.squisq?.disabled, rootData);
  const kind = chooseControl(resolved, rootSchema);
  const composite = isCompositeControl(kind, resolved, rootSchema);
  const Editor = EDITORS[kind];
  const label =
    composite && props.suppressTopGroupTitle
      ? undefined
      : (labelOf(props.schema) ?? labelOf(resolved) ?? props.name);
  const help = helpOf(props.schema) ?? helpOf(resolved);
  // The open tab is a node of its own at the same path, and shows the errors.
  const fieldErrors = kind === 'tabs' ? [] : (errors.get(props.pointer) ?? []);
  const controlId = `squisq-json-control-${generatedId}`;
  const labelId = label ? `${controlId}-label` : undefined;
  const helpId = help ? `${controlId}-help` : undefined;
  const errorId = fieldErrors.length > 0 ? `${controlId}-error` : undefined;
  const describedBy = [helpId, errorId].filter(Boolean).join(' ') || undefined;
  const isGroup = kind === 'group' || kind === 'card';
  const required = props.schema.squisq?.required ?? resolved.squisq?.required ?? props.required;
  const labelClass = `squisq-jf-field__label${required ? ' squisq-jf-required' : ''}`;
  const width = fieldWidth(props.schema, rootSchema);
  const fieldClass = `squisq-jf-field${width === 'full' ? '' : ` squisq-jf-cell--${width}`}`;

  if (ref && props.value === undefined && outerRefs.includes(ref)) {
    if (disabled) return null;
    return (
      <div className={fieldClass}>
        {label ? <span className={labelClass}>{label}</span> : null}
        <button
          type="button"
          className="squisq-jf-add-btn"
          aria-label={label ? `Add ${label}` : undefined}
          onClick={() => setAtPath(props.pointer, defaultForSchema(props.schema, rootSchema) ?? {})}
        >
          {resolved.squisq?.addLabel ?? '+ Add'}
        </button>
      </div>
    );
  }

  const editorEl = (
    <OpenRefs.Provider value={openRefs}>
      <Editor
        value={props.value}
        schema={resolved}
        pointer={props.pointer}
        disabled={disabled}
        label={label}
        controlId={controlId}
        labelledBy={labelId}
        describedBy={describedBy}
        invalid={fieldErrors.length > 0}
        required={required}
      />
    </OpenRefs.Provider>
  );
  const errorEl =
    fieldErrors.length > 0 ? (
      <p id={errorId} className="squisq-jf-field__error" role="alert">
        {fieldErrors[0].message}
      </p>
    ) : null;

  if (isGroup) {
    const group = (
      <>
        {editorEl}
        {errorEl}
      </>
    );
    return width === 'full' ? group : <div className={fieldClass}>{group}</div>;
  }

  return (
    <div className={`${fieldClass}${disabled && !composite ? ' squisq-jf-field--disabled' : ''}`}>
      {!label || kind === 'checkbox' ? null : composite ? (
        <span id={labelId} className={labelClass}>
          {label}
        </span>
      ) : (
        <label id={labelId} htmlFor={controlId} className={labelClass}>
          {label}
        </label>
      )}
      {editorEl}
      {help ? (
        <p id={helpId} className="squisq-jf-field__help">
          {help}
        </p>
      ) : null}
      {errorEl}
    </div>
  );
}
