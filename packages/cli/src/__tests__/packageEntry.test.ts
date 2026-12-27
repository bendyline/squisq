/**
 * Regression: importing the CLI package ROOT executed the CLI.
 *
 * `main`/`exports["."]` pointed at `dist/index.js`, whose module body prints a
 * banner and calls `program.parse()`. A host doing `import '@bendyline/squisq-cli'`
 * (instead of `/api`) therefore parsed the HOST process's argv: commander
 * printed help or an "unknown command" error and could call `process.exit`.
 *
 * The root now resolves to the inert `dist/api.js`; only `bin` (which bypasses
 * the exports map) points at the executable entry.
 */

import { describe, it } from 'mocha';
import { expect } from 'chai';
import { execFile } from 'node:child_process';
import { promisify } from 'node:util';
import { readFile, stat } from 'node:fs/promises';
import { join } from 'node:path';
import { CLI_PATH, runNode, type CliResult } from './helpers.js';

const exec = promisify(execFile);

const PKG_DIR = join(import.meta.dirname, '..', '..');

interface PackageJson {
  main?: string;
  types?: string;
  bin?: Record<string, string>;
  exports?: Record<string, { types?: string; import?: string; default?: string }>;
  dependencies?: Record<string, string>;
}

async function readPackageJson(): Promise<PackageJson> {
  return JSON.parse(await readFile(join(PKG_DIR, 'package.json'), 'utf-8')) as PackageJson;
}

/** Import a specifier in a fresh process, with argv that would trip commander. */
function importInChildProcess(specifier: string, extraArgv: string[]): Promise<CliResult> {
  const script = `const m = await import(${JSON.stringify(specifier)});
    console.log('IMPORT_OK:' + Object.keys(m).length);`;
  return runNode(['--input-type=module', '-e', script, ...extraArgv], PKG_DIR);
}

describe('package entry points', () => {
  it('does not execute the CLI when the package root is imported', async () => {
    // `serve --port 3000` is exactly the kind of host argv that made commander
    // print "unknown command 'serve'" and exit non-zero.
    const result = await importInChildProcess('@bendyline/squisq-cli', ['serve', '--port', '3000']);

    expect(result.stdout).to.contain('IMPORT_OK:');
    expect(result.exitCode).to.equal(0);
    expect(result.stderr).to.not.contain('unknown command');
    expect(result.stderr).to.not.contain('Usage:');
  });

  it('does not print help when the host argv contains commander keywords', async () => {
    // `help` is commander's built-in subcommand; `node` passes it through to the
    // script untouched (unlike `--help`, which node intercepts for itself).
    const result = await importInChildProcess('@bendyline/squisq-cli', ['help']);
    expect(result.exitCode).to.equal(0);
    expect(result.stdout).to.contain('IMPORT_OK:');
    expect(result.stdout).to.not.contain('Usage: squisq');
  });

  it('exports the programmatic surface from the root rather than nothing', async () => {
    const script = `const m = await import('@bendyline/squisq-cli');
      console.log(typeof m.renderDocToMp4, typeof m.convert);`;
    const { stdout } = await exec('node', ['--input-type=module', '-e', script], {
      cwd: PKG_DIR,
      timeout: 60_000,
    });
    expect(stdout).to.contain('function function');
  });

  it('keeps /api importable and inert', async () => {
    const result = await importInChildProcess('@bendyline/squisq-cli/api', ['convert', 'x.md']);
    expect(result.exitCode).to.equal(0);
  });

  it('resolves the root and /api to the same inert module', async () => {
    const pkg = await readPackageJson();
    expect(pkg.main).to.equal('./dist/api.js');
    expect(pkg.types).to.equal('./dist/api.d.ts');
    expect(pkg.exports?.['.']?.import).to.equal('./dist/api.js');
    expect(pkg.exports?.['.']?.types).to.equal('./dist/api.d.ts');
    expect(pkg.exports?.['./api']).to.deep.equal(pkg.exports?.['.']);
  });

  it('never exposes the executable entry through the exports map', async () => {
    const pkg = await readPackageJson();
    const exported = JSON.stringify(pkg.exports);
    expect(exported).to.not.contain('index.js');
  });

  it('keeps the bin entry pointing at the executable', async () => {
    const pkg = await readPackageJson();
    expect(pkg.bin?.squisq).to.equal('./dist/index.js');
    // ...and it is actually built and runnable.
    expect((await stat(CLI_PATH)).size).to.be.greaterThan(0);
  });

  it('ships light and full player artifacts plus shared icon styles without a React runtime dependency', async () => {
    const pkg = await readPackageJson();
    expect(pkg.dependencies).to.not.have.property('@bendyline/squisq-react');
    const lightSize = (await stat(join(PKG_DIR, 'dist', 'squisq-player.global.js'))).size;
    const fullSize = (await stat(join(PKG_DIR, 'dist', 'squisq-player.full.global.js'))).size;
    const iconStylesSize = (await stat(join(PKG_DIR, 'dist', 'squisq-player-icons.global.js')))
      .size;
    expect(lightSize).to.be.greaterThan(1_000_000);
    expect(fullSize).to.be.greaterThan(lightSize);
    expect(iconStylesSize).to.be.greaterThan(100_000);
  });

  it('documents JSON as a supported video input', async () => {
    const { stdout, stderr } = await exec('node', [CLI_PATH, 'video', '--help'], {
      timeout: 60_000,
    });
    expect(stdout).to.contain('.md/.json');
    expect(stderr).to.equal('');
  });
});
