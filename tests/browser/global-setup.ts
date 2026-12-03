import { mkdirSync } from 'node:fs';
import { resolve } from 'node:path';

/**
 * Creates the directory the relay's throwaway database lives in.
 *
 * It does not delete anything: this environment routes deletions through the OS
 * trash, which is the wrong tool here and fails in sandboxes. Each run uses a new
 * file name instead (see playwright.config.ts), so a leftover database from a
 * previous run cannot make "the first device becomes the only device" assertions
 * depend on history.
 */
export default function globalSetup(): void {
  mkdirSync(resolve('.playwright'), { recursive: true });
}
