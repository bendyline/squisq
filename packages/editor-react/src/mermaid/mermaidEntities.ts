/** Mermaid's `#name;` character codes, the only escapes its label syntax has. */

/** Codes for markup characters keep their source form: decoded, they would become HTML. */
const MARKUP_CODES = '(?:lt|gt|amp|38|60|62)';

/** Write `label` so that Mermaid shows it exactly, inside a quoted label. */
export function encodeMermaidLabel(label: string): string {
  const pattern = new RegExp(`#(?!${MARKUP_CODES};)(?=\\w+;)|["|\\\\]|^\``, 'g');
  return label.replace(pattern, (char) => (char === '"' ? '#quot;' : `#${char.charCodeAt(0)};`));
}

/** Encode only what would otherwise be read as a character code. */
export function escapeMermaidCodes(label: string): string {
  return label.replace(new RegExp(`#(?!${MARKUP_CODES};)(?=\\w+;)`, 'g'), '#35;');
}

/** Write a colon as its code, where a plain one would end the text. */
export function encodeColons(label: string): string {
  return label.replace(/:/g, '#58;');
}

export function decodeColons(text: string): string {
  return text.replace(/#58;/g, ':');
}

/**
 * Mermaid's parser swaps each code for a private placeholder that only its
 * renderer turns back. Restore the characters in a label read from the parser.
 */
export function decodeMermaidLabel(text: string): string {
  return text.replace(
    /\uFB02\u00B0(\u00B0)?(\w+)\u00B6\u00DF/g,
    (_match, numeric: string | undefined, code: string) => {
      if (new RegExp(`^${MARKUP_CODES}$`).test(code)) return `#${code};`;
      const area = document.createElement('textarea');
      area.innerHTML = `&${numeric ? '#' : ''}${code};`;
      return area.value;
    },
  );
}
