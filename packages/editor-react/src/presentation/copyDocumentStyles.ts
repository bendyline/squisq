/** Copy the stylesheets of a page into another window's document. */
export function copyDocumentStyles(source: Document, target: Document): void {
  for (const sheet of Array.from(source.styleSheets)) {
    if (sheet.disabled) continue;
    const media = sheet.media?.mediaText ?? '';
    if (sheet.href) {
      // Linked, not inlined: its relative URLs resolve against the sheet.
      const link = target.createElement('link');
      link.rel = 'stylesheet';
      link.media = media;
      link.href = sheet.href;
      target.head.appendChild(link);
      continue;
    }
    try {
      const css = Array.from(sheet.cssRules)
        .map((rule) => rule.cssText)
        .join('\n');
      const style = target.createElement('style');
      style.media = media;
      style.textContent = css;
      target.head.appendChild(style);
    } catch {
      // An inaccessible inline sheet cannot be reproduced in the other window.
    }
  }
}
