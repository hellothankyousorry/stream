/**
 * Node back-end for the secret vault.
 *
 * Kept in its own module (exported as `@stream/identity/node`) so that the
 * browser bundle never pulls `node:fs`. File permissions are tightened on
 * creation: the file holds a device secret key.
 */
import { mkdir, readFile, rm, writeFile } from 'node:fs/promises';
import { dirname, join } from 'node:path';
import type { SecretVault } from './vault.js';

export class FileVault implements SecretVault {
  constructor(private readonly directory: string) {}

  private path(key: string): string {
    if (!/^[A-Za-z0-9._-]+$/.test(key)) throw new Error(`unsafe vault key: ${key}`);
    return join(this.directory, `${key}.json`);
  }

  async load(key: string): Promise<string | null> {
    try {
      return await readFile(this.path(key), 'utf8');
    } catch (error) {
      if ((error as NodeJS.ErrnoException).code === 'ENOENT') return null;
      throw error;
    }
  }

  async save(key: string, value: string): Promise<void> {
    const target = this.path(key);
    await mkdir(dirname(target), { recursive: true });
    await writeFile(target, value, { encoding: 'utf8', mode: 0o600 });
  }

  async remove(key: string): Promise<void> {
    await rm(this.path(key), { force: true });
  }
}
