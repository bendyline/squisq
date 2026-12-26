import { describe, expect, it } from 'vitest';
import { lstat, mkdir, mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { removeGeneratedLicenseMetadata } from '../scripts/remove-license-metadata.mjs';

async function createFixture(): Promise<{ packageDir: string; metadataDir: string }> {
  const packageDir = await mkdtemp(join(tmpdir(), 'squisq-license-metadata-'));
  const metadataDir = join(packageDir, 'dist', '.license-meta');
  await mkdir(metadataDir, { recursive: true });
  return { packageDir, metadataDir };
}

describe('removeGeneratedLicenseMetadata', () => {
  it('removes only generated JSON files and their now-empty directory', async () => {
    const { packageDir, metadataDir } = await createFixture();
    try {
      await writeFile(join(metadataDir, 'api.json'), '{}');
      await writeFile(join(metadataDir, 'standalone-light.json'), '{}');

      await removeGeneratedLicenseMetadata(packageDir);

      await expect(lstat(metadataDir)).rejects.toMatchObject({ code: 'ENOENT' });
      expect((await lstat(join(packageDir, 'dist'))).isDirectory()).toBe(true);
    } finally {
      await rm(packageDir, { recursive: true, force: true });
    }
  });

  it('refuses unexpected files and preserves them for inspection', async () => {
    const { packageDir, metadataDir } = await createFixture();
    const unexpected = join(metadataDir, 'README.txt');
    try {
      await writeFile(unexpected, 'keep me');

      await expect(removeGeneratedLicenseMetadata(packageDir)).rejects.toThrow(
        /Refusing to clean unexpected license metadata entry/,
      );
      await expect(readFile(unexpected, 'utf8')).resolves.toBe('keep me');
    } finally {
      await rm(packageDir, { recursive: true, force: true });
    }
  });

  it('refuses nested directories instead of deleting them recursively', async () => {
    const { packageDir, metadataDir } = await createFixture();
    const unexpected = join(metadataDir, 'nested');
    try {
      await mkdir(unexpected);

      await expect(removeGeneratedLicenseMetadata(packageDir)).rejects.toThrow(
        /Refusing to clean unexpected license metadata entry/,
      );
      expect((await lstat(unexpected)).isDirectory()).toBe(true);
    } finally {
      await rm(packageDir, { recursive: true, force: true });
    }
  });
});
