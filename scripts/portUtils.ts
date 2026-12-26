import { createServer } from 'node:net';

export const SQUISQ_DEV_PORT = 5199;
export const SQUISQ_E2E_PORT = 5299;

const MIN_USER_PORT = 1024;
const MAX_PORT = 65_535;
const HOST = '127.0.0.1';
const MAX_ATTEMPTS = 100;

export interface FindAvailablePortOptions {
  preferredPort: number;
  excludedPorts?: readonly number[];
}

function assertPort(port: number, label: string): void {
  if (!Number.isInteger(port) || port < MIN_USER_PORT || port > MAX_PORT) {
    throw new Error(`${label} must be an integer between ${MIN_USER_PORT} and ${MAX_PORT}.`);
  }
}

function canListen(port: number): Promise<boolean> {
  return new Promise((resolve) => {
    const server = createServer();

    server.once('error', () => resolve(false));
    server.listen({ host: HOST, port, exclusive: true }, () => {
      server.close((error) => resolve(error === undefined));
    });
  });
}

/**
 * Find a free local port, starting at the preferred port and scanning
 * forward. The scan wraps within the non-privileged port range.
 */
export async function findAvailablePort(options: FindAvailablePortOptions): Promise<number> {
  const { preferredPort, excludedPorts = [] } = options;

  assertPort(preferredPort, 'preferredPort');
  const excluded = new Set(excludedPorts);
  for (const port of excluded) assertPort(port, 'excluded port');

  const portRange = MAX_PORT - MIN_USER_PORT + 1;
  for (let offset = 0; offset < MAX_ATTEMPTS; offset += 1) {
    const candidate = MIN_USER_PORT + ((preferredPort - MIN_USER_PORT + offset) % portRange);
    if (excluded.has(candidate)) continue;
    if (await canListen(candidate)) return candidate;
  }

  throw new Error(`Could not find a free port after ${MAX_ATTEMPTS} attempts.`);
}
