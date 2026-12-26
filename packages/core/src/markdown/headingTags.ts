/**
 * Edit the settings in one ATX heading line's tags.
 *
 * A heading carries its settings in a trailing `{[template key=value …]}`
 * tag, optionally beside a Pandoc `{#id .class key=value}` block. The two can
 * come in either order:
 *
 * ```markdown
 * ## Results {#results .wide} {[barChart slideLayout=cards]}
 * ## Results {[barChart slideLayout=cards]} {#results .wide}
 * ```
 *
 * {@link setHeadingLineParams} sets or removes keys in the `{[…]}` tag,
 * keeping the template name and every other parameter in its order, and
 * removes the same keys from the Pandoc block — a value there would win over
 * the one written. Text, id, classes and the order of the two are left as they
 * are.
 */

import {
  matchTrailingPandocAttr,
  matchTrailingTemplateAnnotation,
  quoteAttrValue,
  splitKeyValueToken,
  tokenizeAttrTokens,
  type TrailingAnnotationMatch,
} from './attrTokens.js';
import { parsePandocAttrTokens, serializePandocAttributes } from './convert.js';

const ATX_HEADING_RE = /^ {0,3}#{1,6}(?:[ \t]|$)/;
const CLOSING_HASHES_RE = /[ \t]#+[ \t]*$/;

/**
 * The heading line with `updates` applied to its `{[…]}` tag (`null` removes
 * a key; a tag left empty is removed). Null when the line is not a
 * single-line ATX heading this can edit (a setext heading, or one closed with
 * trailing `#`s, which would hide the tag).
 */
export function setHeadingLineParams(
  line: string,
  updates: Readonly<Record<string, string | null>>,
): string | null {
  if (line.includes('\n') || !ATX_HEADING_RE.test(line)) return null;
  let rest = line.replace(/[ \t]+$/, '');
  if (CLOSING_HASHES_RE.test(rest) && !matchTrailingTemplateAnnotation(rest)) return null;

  // Take both forms off the end of the line, in whichever order they come.
  const take = (matchTag: (text: string) => TrailingAnnotationMatch | null) => {
    const match = matchTag(rest);
    if (!match) return null;
    const source = rest.slice(match.index).trim();
    rest = rest.slice(0, match.index).replace(/[ \t]+$/, '');
    return { inner: match.inner.trim(), source };
  };
  let attr = take(matchTrailingPandocAttr);
  const attrLast = attr !== null;
  const tag = take(matchTrailingTemplateAnnotation);
  attr ??= take(matchTrailingPandocAttr);

  let pandoc: string | null = null;
  if (attr) {
    const attrs = parsePandocAttrTokens(attr.inner);
    let changed = false;
    if (attrs.params) {
      for (const key of Object.keys(updates)) {
        if (key in attrs.params) {
          delete attrs.params[key];
          changed = true;
        }
      }
      if (Object.keys(attrs.params).length === 0) delete attrs.params;
    }
    if (changed) {
      const serialized = serializePandocAttributes(attrs);
      pandoc = serialized && serialized !== '{}' ? serialized : null;
    } else {
      pandoc = attr.source;
    }
  }

  const tokens = tag ? tokenizeAttrTokens(tag.inner) : [];
  const firstIsParam = tokens.length > 0 && tokens[0].indexOf('=') > 0;
  const template = firstIsParam || tokens.length === 0 ? undefined : tokens[0];
  const params = new Map<string, string>();
  // Words with no `=` mean nothing in a tag, but they are the author's.
  const words: string[] = [];
  for (let i = template ? 1 : 0; i < tokens.length; i++) {
    const kv = splitKeyValueToken(tokens[i]);
    if (kv) params.set(kv.key, kv.value);
    else words.push(tokens[i]);
  }
  for (const [key, value] of Object.entries(updates)) {
    if (value === null) params.delete(key);
    else params.set(key, value);
  }
  const parts = template ? [template] : [];
  for (const [key, value] of params) parts.push(`${key}=${quoteAttrValue(value)}`);
  if (parts.length) parts.push(...words);
  const tagText = parts.length ? `{[${parts.join(' ')}]}` : null;

  const pieces = attrLast && tag ? [rest, tagText, pandoc] : [rest, pandoc, tagText];
  return pieces.filter((piece) => piece !== null).join(' ');
}
