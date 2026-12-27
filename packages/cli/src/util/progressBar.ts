/** The one-line progress bar the video and image commands draw on stderr. */

const BAR_WIDTH = 30;

export function writeProgress(label: string, current: number, total: number): void {
  const pct = Math.min(100, Math.round((current / total) * 100));
  const filled = Math.round((pct / 100) * BAR_WIDTH);
  const bar = '█'.repeat(filled) + '░'.repeat(BAR_WIDTH - filled);
  process.stderr.write(`\r  ${label}: ${bar} ${pct}%  `);
}

export function clearProgress(): void {
  process.stderr.write('\r' + ' '.repeat(80) + '\r');
}
