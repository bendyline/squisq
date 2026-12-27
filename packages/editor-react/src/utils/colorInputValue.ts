/** The `#rrggbb` that shows `color` in an `<input type="color">`; black when it is not a hex color. */
export function colorInputValue(color: unknown): string {
  if (typeof color !== 'string' || !/^#(?:[0-9a-f]{3}){1,2}$/i.test(color)) return '#000000';
  return color.length === 4 ? color.replace(/[0-9a-f]/gi, '$&$&') : color;
}
