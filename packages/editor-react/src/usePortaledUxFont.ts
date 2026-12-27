import { useEffect } from 'react';

const PROPERTY = '--squisq-ux-font';
/** The font of each mounted shell that names one, the newest last. */
const fonts: { font: string }[] = [];
let hostFont = '';

/**
 * Menus, tooltips and dialogs hang from <body>, outside the shell that sets
 * `font` for its own controls, so <body> carries it as well.
 */
export function usePortaledUxFont(font: string | undefined): void {
  useEffect(() => {
    if (!font) return;
    const { style } = document.body;
    if (fonts.length === 0) hostFont = style.getPropertyValue(PROPERTY);
    const entry = { font };
    fonts.push(entry);
    style.setProperty(PROPERTY, font);
    return () => {
      fonts.splice(fonts.indexOf(entry), 1);
      style.setProperty(PROPERTY, fonts[fonts.length - 1]?.font ?? hostFont);
    };
  }, [font]);
}
