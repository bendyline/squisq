/**
 * What the fonts of a PDF are called, and what that says about their text.
 *
 * pdf.js names the font of a text item with an id of its own (`g_d0_f2`). The
 * name in the file comes with the font itself, which pdf.js hands over only
 * once a page's operators have been read.
 */

/** The parts of a pdf.js page this module uses. */
export interface PdfjsFontPage {
  getOperatorList?(): Promise<{ fnArray: number[]; argsArray: unknown[][] }>;
  commonObjs?: { get(id: string, callback?: (value: unknown) => void): unknown };
}

/** Font names by pdf.js's id; an empty name for a font without one. */
export type FontNames = Map<string, string>;

/**
 * Adds the names of `ids` to `names`. A page is read again only when it uses a
 * font that is not in there yet.
 */
export async function readFontNames(
  page: PdfjsFontPage,
  ids: Iterable<string>,
  names: FontNames,
  setFont: number,
): Promise<void> {
  const wanted = new Set([...ids].filter((id) => id && !names.has(id)));
  if (wanted.size === 0 || !page.getOperatorList || !page.commonObjs) return;
  let used: Set<unknown>;
  try {
    const { fnArray, argsArray } = await page.getOperatorList();
    used = new Set(fnArray.flatMap((fn, i) => (fn === setFont ? [argsArray[i]?.[0]] : [])));
  } catch {
    // A page that cannot be drawn still has its text.
    return;
  }
  const { commonObjs } = page;
  for (const id of wanted) {
    // Only what the operators use is sent: asking for another font waits forever.
    if (!used.has(id)) continue;
    const font = await new Promise<unknown>((resolve) => commonObjs.get(id, resolve));
    const name = (font as { name?: unknown } | null)?.name;
    // The tag of an embedded part of a font (`ABCDEF+Lato-Bold`) is not its name.
    names.set(id, typeof name === 'string' ? name.replace(/^[A-Z]{6}\+/, '') : '');
  }
}

/** Also TeX's bold faces, `CMBX10` and its like. */
export function isBoldFont(name: string): boolean {
  return /bold|heavy|black(?=$|[-_, ]|it|obl|mt)|^(?:cm|sf)(?:ss)?bx/i.test(name);
}

/** Also Adobe's short form (`MinionPro-BoldIt`) and TeX's italic faces (`CMTI10`). */
export function isItalicFont(name: string): boolean {
  return /italic|oblique|slanted|-[a-z]*It$|^(?:cm|sf)(?:bx)?(?:ti|sl)/i.test(name);
}

export function isMonospaceFont(name: string): boolean {
  return /courier|mono(?!type)|consolas|menlo|inconsolata|fira ?code|source ?code/i.test(name);
}
