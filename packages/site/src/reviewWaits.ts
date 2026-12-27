/**
 * What the review harnesses (swatches, deck review, cross-browser) wait for before a capture:
 * pictures that have loaded and diagrams that have drawn, or failed to.
 */

const sleep = (ms: number): Promise<void> =>
  new Promise((resolve) => window.setTimeout(resolve, ms));

async function waitUntil(settled: () => boolean, deadlineMs: number, everyMs: number) {
  const started = performance.now();
  while (!settled() && performance.now() - started < deadlineMs) await sleep(everyMs);
}

/** Wait for every Mermaid layer under `root` to draw or to show its error. */
export function waitForMermaid(root: ParentNode, deadlineMs: number): Promise<void> {
  const settled = () =>
    Array.from(root.querySelectorAll('.block-layer--mermaid')).every((layer) =>
      layer.querySelector('svg, .squisq-mermaid-render-error'),
    );
  return waitUntil(settled, deadlineMs, 100);
}

/** Wait for every picture and map under `root` to load or fail. */
export function waitForImages(root: ParentNode, deadlineMs: number): Promise<void> {
  // SVG <image> elements (contain/fill fits, maps, WebKit covers) expose no `complete` flag, so
  // load the same URLs through HTMLImageElement: once decoded, the SVG image paints from cache on
  // the next frame.
  const probes = new Map<string, 'loading' | 'settled'>();
  const loaded = (href: string): boolean => {
    if (!probes.has(href)) {
      probes.set(href, 'loading');
      const probe = new Image();
      const settle = () => probes.set(href, 'settled');
      probe.onerror = settle;
      probe.onload = () => {
        probe.decode().then(settle, settle);
      };
      probe.src = href;
    }
    return probes.get(href) === 'settled';
  };
  const settled = () => {
    const images = Array.from(root.querySelectorAll('img')).every((img) => img.complete);
    const svgImages = Array.from(root.querySelectorAll('image'))
      .map((el) => el.getAttribute('href') ?? el.getAttribute('xlink:href') ?? '')
      .filter(Boolean)
      .map(loaded)
      .every(Boolean);
    // A map draws its <image> only when its tiles are composed, and says so until then.
    const maps = Array.from(root.querySelectorAll('.block-layer--map > text')).every(
      (label) => !label.textContent?.startsWith('Loading map'),
    );
    return images && svgImages && maps;
  };
  return waitUntil(settled, deadlineMs, 25);
}
