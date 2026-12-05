/**
 * Tests for the toolchain search.
 *
 * The point of these tests is the *order*: a stale PATH entry must not win over a
 * directory that actually contains the tools, and a PATH hit must win over a
 * conventional location. Both were real bugs waiting to happen — the stale entry
 * is exactly what broke the build the first time.
 */
import { describe, expect, it } from 'vitest';
import { join } from 'node:path';
import {
  conventionalBinutilsDirs,
  prependToPath,
  resolveBinutils,
  resolveCargo,
} from './toolchain.mjs';

/** An `exists` that only knows about a fixed set of paths. */
function existsIn(paths) {
  const normalised = new Set(paths.map((path) => path.toLowerCase()));
  return (path) => normalised.has(path.toLowerCase());
}

describe('resolveBinutils', () => {
  it('prefers a PATH directory that really contains the tools', () => {
    const dir = 'C:\\mingw\\bin';
    const found = resolveBinutils({
      pathEnv: `C:\\stale\\bin;${dir};C:\\Windows`,
      exists: existsIn([join(dir, 'windres.exe'), join(dir, 'dlltool.exe')]),
      candidates: [],
    });
    expect(found).toEqual({ dir, source: 'path' });
  });

  it('skips a stale PATH entry and falls back to a conventional location', () => {
    const fallback = conventionalBinutilsDirs('C:\\Users\\dev')[0];
    const found = resolveBinutils({
      pathEnv: 'C:\\Users\\dev\\tools\\mingw64\\bin',
      exists: existsIn([join(fallback, 'windres.exe'), join(fallback, 'dlltool.exe')]),
      candidates: conventionalBinutilsDirs('C:\\Users\\dev'),
    });
    expect(found).toEqual({ dir: fallback, source: 'conventional' });
  });

  it('requires both tools, not just one', () => {
    const dir = 'C:\\mingw\\bin';
    const found = resolveBinutils({
      pathEnv: dir,
      exists: existsIn([join(dir, 'windres.exe')]),
      candidates: [],
    });
    expect(found).toBeNull();
  });

  it('returns null instead of guessing when nothing matches', () => {
    expect(resolveBinutils({ pathEnv: '', exists: () => false, candidates: [] })).toBeNull();
  });

  it('tolerates quoted PATH entries and duplicate separators', () => {
    const dir = 'C:\\Program Files\\mingw\\bin';
    const found = resolveBinutils({
      pathEnv: `;"${dir}";;${dir};`,
      exists: existsIn([join(dir, 'windres.exe'), join(dir, 'dlltool.exe')]),
      candidates: [],
    });
    expect(found?.dir).toBe(dir);
  });
});

describe('resolveCargo', () => {
  it('finds cargo on PATH first', () => {
    const dir = 'C:\\rust\\bin';
    const found = resolveCargo({
      pathEnv: dir,
      exists: existsIn([join(dir, 'cargo.exe')]),
      home: 'C:\\Users\\dev',
    });
    expect(found).toEqual({ dir, source: 'path' });
  });

  it('falls back to ~/.cargo/bin, where rustup puts it', () => {
    const found = resolveCargo({
      pathEnv: '',
      exists: existsIn([join('C:\\Users\\dev', '.cargo', 'bin', 'cargo.exe')]),
      home: 'C:\\Users\\dev',
    });
    expect(found).toEqual({ dir: join('C:\\Users\\dev', '.cargo', 'bin'), source: 'conventional' });
  });
});

describe('prependToPath', () => {
  it('keeps the existing PATH after the new directory', () => {
    expect(prependToPath('C:\\a', 'C:\\b;C:\\c')).toBe('C:\\a;C:\\b;C:\\c');
  });
});
