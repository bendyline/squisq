# JSON Form System

Agent guidance, not a published page.

Squisq ships a friendly editor + viewer for arbitrary JSON values bound to a JSON Schema. The schema author drops a `squisq` key on any node to add UI hints; without hints, sensible defaults pick a control from type/format/enum cardinality. The same dispatcher (`chooseControl()` in core) drives both the read-only `<JsonView>` (in `react`) and the editable `<JsonEditor>` (in `editor-react`), so view and edit modes always agree on what each field _is_.

**Architecture:**

- `core/src/jsonForm/` — types, `chooseControl()`, `evaluateWhen()`, `inferSchema()` (via `genson-js`), JSON Pointer helpers. Zero React deps. Subpath: `@bendyline/squisq/jsonForm`.
- `react/src/jsonView/` — `<JsonView>` read-only viewer; presents data like a polished settings summary.
- `editor-react/src/jsonEditor/` — `<JsonEditor>` editable form; embeds `WysiwygEditor` for `richtext` controls.

**Hint vocabulary** (squisq-native, deliberately not tied to JSON Forms / RJSF):

```ts
{ control?, label?, help?, placeholder?, width?,
  hidden?, disabled?,        // boolean | { field, equals|oneOf|matches|truthy }
  required?, itemLabel?,     // string | { fromField }
  addLabel?, removeLabel?, step?, enumLabels? }
```

**Control kinds:** `text`, `multiline`, `richtext`, `color`, `date`, `time`, `datetime`, `slider`, `stepper`, `segmented`, `radio`, `combobox`, `toggle`, `checkbox`, `card`, `card-stack`, `chip-bin`, `tabs`, `group`.

**Auto-default mapping** (no hints supplied):

- array of object → `card-stack`; array of primitive → `chip-bin`
- string + `format: color|date|time|date-time|markdown|textarea` → matching control
- string + `enum` ≤4 → `segmented`; >4 → `combobox`
- string with `maxLength > 200` → `multiline`; otherwise `text`
- number/integer with both `minimum` and `maximum` → `slider`; otherwise `stepper`
- boolean → `toggle`; object → `group`; oneOf/anyOf → `tabs`

**Theming:** Both components accept `theme?: Theme` + `surface?: SurfaceScheme | 'auto'` and inject scoped `--squisq-json-*` (viewer) / `--squisq-jsonform-*` (editor) CSS custom properties on their root, mirroring the `LinearDocView` pattern. All built-in renderers consume only those tokens — never hard-code colors.

**Validation:** Opt-in via the `validate?: (value, schema) => ValidationError[]` prop on `<JsonEditor>`. No bundled validator — consumers wire their own (recommended: `ajv` + `ajv-formats`).

**Schema inference:** `inferSchema(sample, { additionalSamples? })` from `@bendyline/squisq/jsonForm` produces a JSON Schema from one or more example values via `genson-js`.
