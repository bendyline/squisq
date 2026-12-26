/**
 * Gives a popup appended to `document.body` the light or dark theme of the
 * editor it belongs to: the chrome tokens follow the nearest `data-theme`.
 */
export function inheritChromeTheme(popup: HTMLElement, editorDom: Element): void {
  const theme = editorDom.closest<HTMLElement>('[data-theme]')?.dataset.theme;
  if (theme) popup.dataset.theme = theme;
}
