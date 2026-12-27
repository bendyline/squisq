/**
 * Shared state for `<JsonEditor>`. Each editor renderer reads its
 * slice via JSON Pointer and calls `setAtPath` to commit edits — the
 * top-level component owns the canonical value and propagates changes
 * to the host's `onChange`.
 */

import { createContext, useContext, useEffect, useMemo, type ReactNode } from 'react';
import type {
  JsonFormValidationError,
  JsonFormValidator,
  SquisqAnnotatedSchema,
} from '@bendyline/squisq/jsonForm';
import { setByPointer } from '@bendyline/squisq/jsonForm';

export interface JsonEditorContextValue {
  rootSchema: SquisqAnnotatedSchema;
  rootData: unknown;
  /** Commit a new value at `pointer`, computing & emitting a new root. */
  setAtPath: (pointer: string, value: unknown) => void;
  errors: ReadonlyMap<string, JsonFormValidationError[]>;
}

// eslint-disable-next-line react-refresh/only-export-components
export const JsonEditorContext = createContext<JsonEditorContextValue | null>(null);

export interface JsonEditorProviderProps {
  rootSchema: SquisqAnnotatedSchema;
  rootData: unknown;
  onRootChange: (next: unknown) => void;
  validate?: JsonFormValidator;
  onValidate?: (errors: readonly JsonFormValidationError[]) => void;
  children: ReactNode;
}

export function JsonEditorProvider(props: JsonEditorProviderProps) {
  const { rootSchema, rootData, onRootChange, validate, onValidate, children } = props;

  const validationErrors = useMemo(
    () => (validate ? validate(rootData, rootSchema) : []),
    [validate, rootData, rootSchema],
  );
  const errors = useMemo(() => {
    const grouped = new Map<string, JsonFormValidationError[]>();
    for (const e of validationErrors) {
      const arr = grouped.get(e.path) ?? [];
      arr.push(e);
      grouped.set(e.path, arr);
    }
    return grouped;
  }, [validationErrors]);

  // Reported by content: a validator written inline returns a new list on every
  // render, and a listener that stores the list in state renders again.
  const report = JSON.stringify(validationErrors.map((e) => [e.path, e.message, e.keyword]));
  useEffect(() => {
    onValidate?.(validationErrors);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [report]);

  const setAtPath = useMemo(
    () => (pointer: string, value: unknown) => {
      const next = setByPointer(rootData, pointer, value);
      onRootChange(next);
    },
    [rootData, onRootChange],
  );

  const value: JsonEditorContextValue = useMemo(
    () => ({ rootSchema, rootData, setAtPath, errors }),
    [rootSchema, rootData, setAtPath, errors],
  );

  return <JsonEditorContext.Provider value={value}>{children}</JsonEditorContext.Provider>;
}

// eslint-disable-next-line react-refresh/only-export-components
export function useJsonEditor(): JsonEditorContextValue {
  const ctx = useContext(JsonEditorContext);
  if (!ctx) throw new Error('useJsonEditor must be used inside <JsonEditor>');
  return ctx;
}
