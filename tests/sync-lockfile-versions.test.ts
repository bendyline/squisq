import { expect, it } from 'vitest';
import { syncWorkspaceVersions } from '../scripts/sync-lockfile-versions.mjs';

it('brings the workspace entries of the lockfile up to the released manifests, and nothing else', () => {
  const lockWith = (core: string, cli: string) => ({
    packages: {
      '': { name: 'squisq' },
      'packages/core': { name: '@bendyline/squisq', version: core },
      'packages/cli': {
        name: '@bendyline/squisq-cli',
        version: cli,
        dependencies: { '@bendyline/squisq': core, commander: '12.1.0' },
        devDependencies: { chai: '5.3.3' },
      },
      'node_modules/@bendyline/squisq': { resolved: 'packages/core', link: true },
      'node_modules/commander': { version: '12.1.0' },
    },
  });
  const manifests: Record<string, object> = {
    'packages/core': { version: '2.0.1', dependencies: { added: '1.0.0' } },
    'packages/cli': {
      version: '1.0.1',
      dependencies: { '@bendyline/squisq': '2.0.1', commander: '12.1.0' },
      devDependencies: { chai: '5.3.3' },
    },
  };

  const lock = lockWith('2.0.0', '1.0.0');
  syncWorkspaceVersions(lock, (folder: string) => manifests[folder]);

  expect(lock).toEqual(lockWith('2.0.1', '1.0.1'));
});
