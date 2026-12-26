/** What the CLI tests share: running the built CLI, and a temp folder per test. */

import { afterEach, beforeEach } from 'mocha';
import { execFile } from 'node:child_process';
import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { promisify } from 'node:util';
import { detectFfmpegDetailed } from '../util/detectFfmpeg.js';

const exec = promisify(execFile);

export const CLI_PATH = join(import.meta.dirname, '..', '..', 'dist', 'index.js');
export const FIXTURE_MD = join(import.meta.dirname, 'fixtures', 'test.md');

export interface CliResult {
  stdout: string;
  stderr: string;
  exitCode: number;
}

/** Run node; a non-zero exit resolves instead of throwing. */
export async function runNode(args: string[], cwd?: string): Promise<CliResult> {
  try {
    const { stdout, stderr } = await exec('node', args, { cwd, timeout: 60_000 });
    return { stdout, stderr, exitCode: 0 };
  } catch (err: unknown) {
    const e = err as { stdout?: string; stderr?: string; code?: number };
    return { stdout: e.stdout ?? '', stderr: e.stderr ?? '', exitCode: e.code ?? 1 };
  }
}

/** Run the CLI; a non-zero exit resolves instead of throwing. */
export function runCliAllowError(...args: string[]): Promise<CliResult> {
  return runNode([CLI_PATH, ...args]);
}

/** Give each test of the suite its own folder, removed afterwards. */
export function useTempDir(prefix: string, assign: (path: string) => void): void {
  let path = '';
  beforeEach(async () => {
    path = await mkdtemp(join(tmpdir(), prefix));
    assign(path);
  });
  afterEach(async () => {
    await rm(path, { recursive: true, force: true });
  });
}

async function chromiumAvailable(): Promise<boolean> {
  try {
    const { chromium } = await import('playwright-core');
    await (await chromium.launch({ headless: true })).close();
    return true;
  } catch {
    return false;
  }
}

/**
 * Skip a suite when a native tool it uses is not installed.
 * SQUISQ_REQUIRE_NATIVE_E2E=1 (CI and releases) makes that a failure.
 */
export async function requireNativeTools(
  suite: Mocha.Context,
  ...tools: ('chromium' | 'ffmpeg')[]
): Promise<void> {
  const missing: string[] = [];
  for (const tool of tools) {
    const found =
      tool === 'chromium'
        ? await chromiumAvailable()
        : await detectFfmpegDetailed().catch(() => null);
    if (!found) missing.push(tool);
  }
  if (missing.length === 0) return;
  const problem = `Native test tools are missing: ${missing.join(' and ')}`;
  if (process.env.SQUISQ_REQUIRE_NATIVE_E2E === '1') throw new Error(problem);
  console.error(`  (skipped) ${problem}`);
  suite.skip();
}
