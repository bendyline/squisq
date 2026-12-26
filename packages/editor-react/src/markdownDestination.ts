/**
 * CommonMark link destinations.
 *
 * A bare destination (`[a](path)`) cannot contain whitespace or unbalanced
 * parentheses; the angle-bracket form (`[a](<my file.zip>)`) can. Attached
 * files routinely have names like `Q3 Report.zip`, so every writer of a link
 * or image destination goes through {@link formatLinkDestination}, and every
 * reader through {@link readLinkDestination}.
 */

/** A backslash that Markdown would read as an escape, not as itself. */
const RE_READS_AS_ESCAPE = /\\(?=[!-/:-@[-`{-~]|$)/g;

function hasUnbalancedParens(url: string): boolean {
  let depth = 0;
  for (let i = 0; i < url.length; i++) {
    if (url[i] === '\\') {
      i++;
      continue;
    }
    if (url[i] === '(') depth++;
    else if (url[i] === ')' && --depth < 0) return true;
  }
  return depth !== 0;
}

/** `url` as a destination: bare when CommonMark allows it, else `<url>`. */
export function formatLinkDestination(url: string): string {
  const escaped = url.replace(RE_READS_AS_ESCAPE, '\\\\');
  return /\s|^</.test(escaped) || hasUnbalancedParens(escaped)
    ? `<${escaped.replace(/[<>]/g, '\\$&')}>`
    : escaped;
}

/** The URL a written destination names: no angle brackets, backslash escapes decoded. */
export function readLinkDestination(destination: string): string {
  const url =
    destination.length >= 2 && destination.startsWith('<') && destination.endsWith('>')
      ? destination.slice(1, -1)
      : destination;
  return url.replace(/\\([!-/:-@[-`{-~])/g, '$1');
}

/** Escape text for a link label or image alt, where brackets are syntax. */
export function escapeLinkLabel(text: string): string {
  return text.replace(/([\\[\]])/g, '\\$1');
}
