/** On text whose number is still counting: the lines it will read at the end. */
export const FINAL_TEXT_ATTRIBUTE = 'data-squisq-final-text';

/**
 * Run `measure` with every counting number under `root` at its final text, so
 * its size is chosen once rather than from the digits of the moment. The text
 * is put back before anything is painted.
 */
export function withFinalText<T>(root: Element, measure: () => T): T {
  const swapped: [Text, string][] = [];
  const selector = `[${FINAL_TEXT_ATTRIBUTE}]`;
  for (const text of [root, ...root.querySelectorAll(selector)]) {
    const lines = text.getAttribute(FINAL_TEXT_ATTRIBUTE)?.split('\n') ?? [];
    lines.forEach((line, i) => {
      const node = text.children[i]?.firstChild;
      if (!(node instanceof Text)) return;
      swapped.push([node, node.data]);
      node.data = line || '\u00A0';
    });
  }
  try {
    return measure();
  } finally {
    for (const [node, data] of swapped) node.data = data;
  }
}

/**
 * Smallest shared scale the fit pass may shrink a slide's text to. Past it the
 * text is too small to read, and the slide keeps its authored size instead.
 */
export const MIN_SHRUNK_TEXT_SCALE = 0.75;

/**
 * The largest scale below 1, and no smaller than `minimum`, at which `fits`
 * holds. Returns 1 when even `minimum` does not fit: shrinking that cannot
 * cure the overflow would only make the text harder to read.
 */
export function largestShrunkTextScale(
  fits: (scale: number) => boolean,
  minimum = MIN_SHRUNK_TEXT_SCALE,
): number {
  if (minimum >= 1 || !fits(minimum)) return 1;
  let low = minimum;
  let high = 1;
  for (let attempt = 0; attempt < 8; attempt += 1) {
    const candidate = (low + high) / 2;
    if (fits(candidate)) low = candidate;
    else high = candidate;
  }
  return Math.max(minimum, Math.floor(low * 100) / 100);
}

/** Find one common scale for all text on a slide. */
export function largestFittingTextScale(fits: (scale: number) => boolean, maximum = 2): number {
  if (maximum <= 1 || !fits(1)) return 1;
  if (fits(maximum)) return maximum;

  let low = 1;
  let high = maximum;
  for (let attempt = 0; attempt < 10; attempt += 1) {
    const candidate = (low + high) / 2;
    if (fits(candidate)) low = candidate;
    else high = candidate;
  }
  return Math.max(1, Math.floor(low * 100) / 100);
}
