# Adding a New Block Template

Agent guidance, not a published page.

This is the single most error-prone mechanical change in the codebase. **All nine steps are required** — skipping any one breaks the build, the runtime, or makes the template silently invisible in the editor:

1. Add the input interface `XxxInput extends BaseTemplateBlock` in `core/src/schemas/BlockTemplates.ts`.
2. Add it to the `TemplateBlock` discriminated union in the same file.
3. Create the template function in `core/src/doc/templates/xxxBlock.ts` — a pure `(input, context) => Layer[]`.
4. Import + register in `core/src/doc/templates/registry.ts` under its canonical short id (e.g. `xxx: xxxBlock`).
5. Add a `TEMPLATE_METADATA` entry (label + description) in `core/src/doc/templates/metadata.ts` — this is the canonical UI metadata that drives the editor's template picker. **Skipping this fails `templateMetadata.test.ts`** (metadata must stay 1:1 with the registry).
6. Add a matching preview icon to `TEMPLATE_ENTRIES` in `editor-react/src/TemplatePicker.tsx` (same id/order; label + description must equal the core metadata). **Skipping this fails `templatePickerMetadata.test.ts`** — without it the template never shows up in the gallery.
7. Add tests in `core/src/__tests__/templates.test.ts` covering representative inputs.
8. Add input descriptors for the template's `{[…]}` params in `core/src/doc/templates/inputDescriptors.ts` — a `TEMPLATE_INPUT_DESCRIPTORS[<id>]` entry listing each param key (with `coerce` kind, closed-enum `values`, and `required` flags). This is what makes inline attribute coercion (`{[xxx key=value]}` → typed input) and param linting (`lintTemplateParams`) cover the new template. Without it the template still renders, but its annotation params stay untyped strings and are exempt from lint.
9. Add its gallery page `docs/blocks/<id>.md` (frontmatter `template: <id>`, at least one ` ```markdown preview ` example — the first is its gallery thumbnail; the parameter table is generated from step 8). **Skipping this fails `docsSite.test.ts`.** See `docs/_theme/README.md`.

Four more registries must also gain the new id; each has a 1:1 guard test that fails without it: `TEMPLATE_AUTHORING_METADATA` (`templates/authoringMetadata.ts` — role and body policy; `templateAuthoringMetadata.test.ts`), `TEMPLATE_TOKEN_NAMES` (`templates/templateNames.ts`; `templateTokenNames.test.ts`), `BLOCK_MEDIA_LAYOUT_POLICIES` (`templates/mediaLayoutPolicy.ts`; `mediaLayoutPolicy.test.ts`), and `sectionExtractors` (`core/src/doc/page/sectionExtractors.ts` — its Page-mode section; `materializePageSections.test.ts`).

When an AI author should be able to choose the template, give it a `TEMPLATE_GUIDES` entry in
`templates/authoringGuide.ts` (the fields as an author writes them, and when it earns its place),
and add any craft worth sharing to `AUTHORING_TRICKS` there. Products that let a model write slides
(Qualla's video director, DocBlocks' presentation designer and document tools) render their prompts
from those tables and hold the output to `transform/grounding.ts`; see `docs/ai-authoring.md`.

A template that draws a handful of ideas (a concept template) states what it takes ONCE, in
`templates/conceptSpecs.ts`: the item range, the item form, the order, and inputs beyond `title` and
`items`. The guides render their counts from it, `presentationLayoutFits` checks a summary against
it, and the template asks `conceptDrawsAs` what to draw when its items cannot make its picture, so a
prompt, a check and the drawing cannot disagree. Give a new concept template a `CONCEPT_SPECS` entry
(`conceptSpecs.test.ts` fails without one), a worked example in `templates/markdownShapeGuide.ts`
when a plain list can draw it, and, when it asserts a relationship, a case in `shapeIsStated`
(`recommend/listShape.ts`). The exchange with a model that words a deck (prompts, reply shapes, the
gates on a reply) is `transform/presentationAuthor.ts`, and the loop that runs it (storyboard, one
request per slide, one corrected retry) is `wordPresentationPlan` in
`transform/presentationWording.ts`. Hosts pass it a transport — one function that sends a request
to their model — and nothing else.

If the template replaces an older name, add it to the internal `TEMPLATE_ALIASES` in `templates/templateNames.ts` so legacy documents still resolve. After adding, update the template count in `packages/core/AGENTS.md` (the `@bendyline/squisq/doc` export entry and the source map).
