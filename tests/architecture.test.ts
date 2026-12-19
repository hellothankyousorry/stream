import { globSync, readFileSync } from 'node:fs';
import { dirname, relative, resolve, sep } from 'node:path';
import ts from 'typescript';
import { describe, expect, it } from 'vitest';

const root = resolve(import.meta.dirname, '..');
const productionFiles = (directory: string) =>
  globSync(`${directory}/**/*.{ts,tsx}`, { cwd: root }).filter(
    (file) => !/\.(?:test|spec|d)\.tsx?$/.test(file),
  );

const imports = (source: string) =>
  ts.preProcessFile(source, true, true).importedFiles.map(({ fileName }) => fileName);

function streamPackage(file: string, specifier: string): string | undefined {
  if (specifier.startsWith('@stream/')) return specifier.split('/')[1];
  if (specifier.startsWith('.')) {
    const target = relative(root, resolve(root, dirname(file), specifier)).split(sep);
    if (target[0] === 'packages' || target[0] === 'apps') return target[1];
  }
  return undefined;
}

describe('architecture boundaries', () => {
  it('extracts type, re-export and literal dynamic imports without matching comments', () => {
    expect(
      imports(`
        // import '@stream/ignore';
        import type { A } from '@stream/core';
        export * from '@stream/sync/e2ee';
        const driver = import('@stream/db/driver/sqljs');
      `),
    ).toEqual(['@stream/core', '@stream/sync/e2ee', '@stream/db/driver/sqljs']);
  });

  it.each([
    ['packages/core/src', 'core', []],
    ['packages/crypto/src', 'crypto', []],
    ['packages/identity/src', 'identity', ['core', 'crypto']],
    ['packages/sync/src', 'sync', ['core', 'crypto', 'identity']],
    ['packages/feeds/src', 'feeds', ['core']],
    ['packages/connectors/src', 'connectors', ['core', 'feeds']],
    ['packages/db/src', 'db', ['core', 'sync']],
    ['apps/sync-server/src', 'sync-server', ['core', 'db']],
  ] as const)('%s imports only permitted Stream packages', (directory, self, dependencies) => {
    const files = productionFiles(directory);
    expect(files.length).toBeGreaterThan(0);
    const allowed: readonly string[] = [self, ...dependencies];
    for (const file of files) {
      for (const specifier of imports(readFileSync(resolve(root, file), 'utf8'))) {
        const dependency = streamPackage(file, specifier);
        if (dependency) expect(allowed, `${file}: ${specifier}`).toContain(dependency);
        if (self === 'core' && !specifier.startsWith('.')) {
          expect(specifier, file).toBe('zod');
        }
      }
    }
  });

  it('keeps libsodium and Tauri imports at their respective adapters', () => {
    const files = [
      ...globSync('packages/*/src', { cwd: root }).flatMap((directory) =>
        productionFiles(directory.split(sep).join('/')),
      ),
      ...productionFiles('apps/web/src'),
      ...productionFiles('apps/sync-server/src'),
    ];
    expect(files.length).toBeGreaterThan(0);
    for (const file of files) {
      const path = file.split(sep).join('/');
      for (const specifier of imports(readFileSync(resolve(root, file), 'utf8'))) {
        if (specifier.startsWith('libsodium')) {
          expect(path, specifier).toBe('packages/crypto/src/sodium.ts');
        }
        if (specifier.startsWith('@tauri-apps/')) {
          expect(path, specifier).toMatch(/^apps\/web\/src\/platform\//);
        }
      }
    }
  });
});
