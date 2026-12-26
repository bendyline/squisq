/**
 * Reading and writing the custom layouts and custom themes a document carries
 * in its frontmatter (`squisq-custom-templates`, `squisq-custom-themes`).
 *
 * Both sides work on the live Markdown source, never on the parsed `Doc`: the
 * `Doc` lags the source by the parse debounce and is null while the source does
 * not parse, so a list read from it can be missing definitions.
 *
 * Core's readers skip a definition with a mistake in it. A write keeps every
 * skipped one, because its absence from the list does not mean the author
 * removed it.
 */

import {
  FRONTMATTER_CUSTOM_TEMPLATES_KEY,
  FRONTMATTER_CUSTOM_THEMES_KEY,
  readCustomTemplatesFromFrontmatter,
  readCustomThemesFromFrontmatter,
  writeCustomTemplatesToFrontmatter,
  writeCustomThemesToFrontmatter,
} from '@bendyline/squisq/doc';
import { parseFrontmatter, setFrontmatterValues } from '@bendyline/squisq/markdown';
import type { CustomTemplateDefinition, Theme } from '@bendyline/squisq/schemas';
import { FRONTMATTER_RE } from './frontmatter';

interface DefinitionCodec<T> {
  key: string;
  idOf: (definition: T) => string;
  read: (frontmatter: Record<string, unknown>) => T[] | undefined;
  write: (definitions: readonly T[]) => string | undefined;
}

const TEMPLATES: DefinitionCodec<CustomTemplateDefinition> = {
  key: FRONTMATTER_CUSTOM_TEMPLATES_KEY,
  idOf: (template) => template.name,
  read: readCustomTemplatesFromFrontmatter,
  write: writeCustomTemplatesToFrontmatter,
};

const THEMES: DefinitionCodec<Theme> = {
  key: FRONTMATTER_CUSTOM_THEMES_KEY,
  idOf: (theme) => theme.id,
  read: readCustomThemesFromFrontmatter,
  write: writeCustomThemesToFrontmatter,
};

/** The custom layouts in the source that can be read. */
export function readDocCustomTemplates(source: string): CustomTemplateDefinition[] {
  return readDefinitions(source, TEMPLATES);
}

/** The custom themes in the source that can be read. */
export function readDocCustomThemes(source: string): Theme[] {
  return readDefinitions(source, THEMES);
}

/** The source with `next` in place of the custom layouts that can be read. */
export function writeDocCustomTemplates(
  source: string,
  next: readonly CustomTemplateDefinition[],
): string {
  return writeDefinitions(source, next, TEMPLATES);
}

/**
 * The source with `added` behind the custom layouts it has. A layout keeps its
 * name; one that comes with a name already in use gets a free one (`hero-2`),
 * unless it draws what the layout of that name, or a numbered one, draws already.
 */
export function addDocCustomTemplates(
  source: string,
  added: readonly CustomTemplateDefinition[],
): string {
  const next = readDocCustomTemplates(source);
  const drawing = (layout: CustomTemplateDefinition) =>
    writeCustomTemplatesToFrontmatter([
      { ...layout, name: layout.name.replace(/-\d+$/, ''), label: '' },
    ]);
  const present = new Set(next.map(drawing));
  for (const layout of added) {
    if (present.has(drawing(layout))) continue;
    const name = freeKey(layout.name, new Set(next.map((other) => other.name)));
    const copy = name.slice(layout.name.length + 1);
    next.push(copy ? { ...layout, name, label: `${layout.label} ${copy}` } : layout);
  }
  return writeDocCustomTemplates(source, next);
}

/** The source with `next` in place of the custom themes that can be read. */
export function writeDocCustomThemes(source: string, next: readonly Theme[]): string {
  return writeDefinitions(source, next, THEMES);
}

function frontmatterYaml(source: string): string {
  return FRONTMATTER_RE.exec(source)?.[1] ?? '';
}

function readDefinitions<T>(source: string, codec: DefinitionCodec<T>): T[] {
  return codec.read(parseFrontmatter(frontmatterYaml(source)) ?? {}) ?? [];
}

function writeDefinitions<T>(
  source: string,
  next: readonly T[],
  codec: DefinitionCodec<T>,
): string {
  const yaml = frontmatterYaml(source);
  const raw: unknown = parseFrontmatter(yaml)?.[codec.key];
  const readable = codec.read({ [codec.key]: raw }) !== undefined;
  const authored = authoredEntries(readable ? raw : (multiLineJson(yaml, codec.key) ?? raw));

  const out = new Map<string, unknown>();
  const place = (key: string, entry: unknown) => out.set(freeKey(key, out), entry);
  const storedForm = (definition: T): unknown =>
    Object.values(JSON.parse(codec.write([definition]) ?? '{}') as Record<string, unknown>)[0];

  const remaining = [...next];
  // An unread entry gives up its key to a definition that is about to use it.
  const nextIds = new Set(next.map(codec.idOf));
  let changed = false;
  for (const { key, entry, payload } of authored) {
    const before = readable ? codec.read({ [codec.key]: payload })?.[0] : undefined;
    if (!before) {
      place(nextIds.has(key) ? freeKey(key, out, nextIds) : key, entry);
      continue;
    }
    const id = codec.idOf(before);
    if (!nextIds.has(id)) {
      changed = true;
      continue;
    }
    const written = codec.write([before]);
    let index = remaining.findIndex((definition) => codec.write([definition]) === written);
    const edited = index < 0;
    if (edited) index = remaining.findIndex((definition) => codec.idOf(definition) === id);
    const after = index >= 0 ? remaining.splice(index, 1)[0] : before;
    if (edited && after !== before) changed = true;
    if (Array.isArray(payload)) place(id, storedForm(after));
    else place(key, edited && after !== before ? storedForm(after) : entry);
  }
  for (const definition of remaining) {
    place(codec.idOf(definition), storedForm(definition));
    changed = true;
  }

  if (!changed) return source;
  const indent = typeof raw === 'string' && raw.includes('\n') ? 2 : undefined;
  return setFrontmatterValues(source, {
    [codec.key]: out.size > 0 ? JSON.stringify(Object.fromEntries(out), null, indent) : null,
  });
}

interface AuthoredEntry {
  key: string;
  entry: unknown;
  /** The entry alone, in the shape core's reader takes. */
  payload: unknown;
}

function authoredEntries(raw: unknown): AuthoredEntry[] {
  if (raw === undefined || raw === null || (typeof raw === 'string' && !raw.trim())) return [];
  const value = typeof raw === 'string' ? decodeText(raw) : raw;
  if (Array.isArray(value)) {
    return value.map((entry: unknown) => ({ key: 'unreadable', entry, payload: [entry] }));
  }
  if (value && typeof value === 'object') {
    return Object.entries(value).map(([key, entry]) => ({ key, entry, payload: { [key]: entry } }));
  }
  return [{ key: 'unreadable', entry: raw, payload: raw }];
}

/** The JSON a value holds, plain or in the older base64 form. */
function decodeText(text: string): unknown {
  for (const decode of [(value: string) => value, base64ToText]) {
    try {
      return JSON.parse(decode(text));
    } catch {
      // Not this form.
    }
  }
  return undefined;
}

function base64ToText(value: string): string {
  return new TextDecoder().decode(Uint8Array.from(atob(value), (char) => char.charCodeAt(0)));
}

/**
 * JSON an author spread over several lines without a block scalar. The parser
 * reads only its first line, and replacing the key replaces them all.
 */
function multiLineJson(yaml: string, key: string): string | undefined {
  const match = new RegExp(`^${key}:[ \\t]*([{[][^\\n]*(?:\\n(?:[ \\t][^\\n]*)?)+)`, 'm').exec(
    yaml,
  );
  return match?.[1].trim();
}

function freeKey(
  key: string,
  used: { has: (key: string) => boolean },
  reserved?: ReadonlySet<string>,
): string {
  let candidate = key;
  for (let n = 2; used.has(candidate) || reserved?.has(candidate); n++) candidate = `${key}-${n}`;
  return candidate;
}
