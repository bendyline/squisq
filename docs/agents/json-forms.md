# JSON Form System

Agent guidance, not a published page.

Squisq ships a friendly editor + viewer for arbitrary JSON values bound to a JSON Schema. The schema author drops a `squisq` key on any node to add UI hints; without hints, sensible defaults pick a control from type/format/enum cardinality. The same dispatcher (`chooseControl()` in core) drives both the read-only `<JsonView>` (in `react`) and the editable `<JsonEditor>` (in `editor-react`), so view and edit modes always agree on what each field _is_.

**Architecture:**

- `core/src/jsonForm/` — types, `chooseControl()`, `fieldWidth()`, `evaluateWhen()`, `inferSchema()` (via `genson-js`), JSON Pointer helpers. Zero React deps. Subpath: `@bendyline/squisq/jsonForm`.
- `react/src/jsonView/` — `<JsonView>` read-only viewer; presents data like a polished settings summary.
- `editor-react/src/jsonEditor/` — `<JsonEditor>` editable form. `richtext` controls use `EmbeddedRichTextField`, a small Tiptap field on the Write view's Markdown bridge; it must model links and images itself, and `preserveSource` keeps the blocks it cannot show.

**Hint vocabulary** (squisq-native, deliberately not tied to JSON Forms / RJSF):

```ts
{ control?, label?, help?, placeholder?, width?,
  hidden?, disabled?,        // boolean | { field, equals|oneOf|matches|truthy }
  required?, itemLabel?,     // string | { fromField }
  addLabel?, removeLabel?, step?, enumLabels? }
```

`matches` is for short validation-style patterns. It is false for a pattern that could take too many steps on that text (`isSafeConditionRegex`: a repeated group that varies inside, two unbounded quantifiers, or choices that multiply), because a form evaluates it on every render.

**Control kinds:** `text`, `multiline`, `richtext`, `color`, `date`, `time`, `datetime`, `slider`, `stepper`, `segmented`, `radio`, `combobox`, `toggle`, `checkbox`, `card`, `card-stack`, `chip-bin`, `tabs`, `group`.

**Auto-default mapping** (no hints supplied):

- what **Add** inserts (`defaultForSchema`): the schema's `default` or `const`, else an empty value of its type, else what the control shows first (the first `enum` value or `oneOf`/`anyOf` branch)
- array of object → `card-stack`; array of primitive → `chip-bin` (pass the root schema as the second argument, so an `items` that is a `$ref` is followed)
- string + `format: color|date|time|date-time|markdown|textarea` → matching control
- string + `enum` ≤4 → `segmented`; >4 → `combobox`
- string with `maxLength > 200` → `multiline`; otherwise `text`
- number/integer with both `minimum` and `maximum` → `slider`; otherwise `stepper`
- boolean → `toggle`; object → `group`; oneOf/anyOf → `tabs`

**What both sides also agree on:** a field with no `label` or `title` is named after its property, and words beside a `$ref` win over those of the schema it points to. A `oneOf`/`anyOf` value opens on the branch it fits best: constants first, then the fields it has. In the form an edit never changes the open branch, a schema that refers to itself draws one level and an add button for the next, and a `number` without a `step` moves by 0.1 or less on a slider.

**Width and required:** `width` (`half`, `third`) puts the fields of a group side by side in both components, from `fieldWidth()`; a group whose fields ask for nothing keeps its stacked layout, and a container under 480px stacks every group. `required` is marked in the form only: a star that CSS draws, so a label's text stays as it is, and `aria-required` on the controls whose role allows it. Without the hint a field is required when the group's `required` array names it.

**Theming:** Both components accept `theme?: Theme` + `surface?: SurfaceScheme | 'auto'` and inject scoped `--squisq-json-*` (viewer) / `--squisq-jsonform-*` (editor) CSS custom properties on their root, mirroring the `LinearDocView` pattern. All built-in renderers consume only those tokens — never hard-code colors.

**Validation:** Opt-in via the `validate?: (value, schema) => ValidationError[]` prop on `<JsonEditor>`. No bundled validator — consumers wire their own (recommended: `ajv` + `ajv-formats`). `onValidate` reports the first errors, then only errors that differ.

**Schema inference:** `inferSchema(sample, { additionalSamples? })` from `@bendyline/squisq/jsonForm` produces a JSON Schema from one or more example values via `genson-js`.
