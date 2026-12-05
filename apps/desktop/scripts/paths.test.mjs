/**
 * Regression tests for the desktop path resolver.
 *
 * The bug these exist for: `smoke.mjs` built its executable path from
 * `process.cwd()`, so `npm run desktop:smoke` (which npm runs with cwd set to the
 * *workspace*) looked for
 *
 *   apps/desktop/apps/desktop/src-tauri/target/release/stream-desktop.exe
 *
 * Asserting a hard-coded string would not have caught it — the wrong answer only
 * appears when the caller's cwd differs. So the central test runs the resolver in
 * real child processes from two different working directories and requires the
 * same answer. If anyone reintroduces a `process.cwd()` term, that comparison
 * fails immediately.
 */
import { spawnSync } from 'node:child_process';
import { join, sep } from 'node:path';
import { pathToFileURL } from 'node:url';
import { describe, expect, it } from 'vitest';
import { dataDir, DESKTOP_DIR, EXE_NAME, executablePath, releaseDir, REPO_ROOT } from './paths.mjs';

const MODULE_URL = pathToFileURL(join(DESKTOP_DIR, 'scripts', 'paths.mjs')).href;

/** Runs `executablePath()` in a fresh node process started in `cwd`. */
function resolveIn(cwd) {
  const script = `import(${JSON.stringify(MODULE_URL)}).then((m) => process.stdout.write(m.executablePath()))`;
  const result = spawnSync(process.execPath, ['-e', script], { cwd, encoding: 'utf8' });
  expect(result.status, result.stderr).toBe(0);
  return result.stdout.trim();
}

describe('desktop paths', () => {
  it('separates the workspace root from the repository root', () => {
    expect(DESKTOP_DIR.endsWith(`apps${sep}desktop`)).toBe(true);
    expect(REPO_ROOT).not.toBe(DESKTOP_DIR);
    // The workspace sits two levels below the repository root, whatever the
    // absolute prefix happens to be.
    expect(DESKTOP_DIR).toBe(join(REPO_ROOT, 'apps', 'desktop'));
  });

  it('resolves the executable under the workspace, not under the caller', () => {
    expect(executablePath()).toBe(join(DESKTOP_DIR, 'src-tauri', 'target', 'release', EXE_NAME));
  });

  it('never repeats the workspace prefix', () => {
    // The exact shape of the reported failure.
    const duplicated = join('apps', 'desktop', 'apps', 'desktop');
    expect(executablePath()).not.toContain(duplicated);
    expect(executablePath().split(`apps${sep}desktop${sep}apps${sep}desktop`)).toHaveLength(1);
  });

  it('returns the same path from the repo root and from the workspace', () => {
    const fromRepoRoot = resolveIn(REPO_ROOT);
    const fromWorkspace = resolveIn(DESKTOP_DIR);
    const fromElsewhere = resolveIn(join(REPO_ROOT, 'packages'));

    // This is the assertion the old implementation failed.
    expect(fromWorkspace).toBe(fromRepoRoot);
    expect(fromElsewhere).toBe(fromRepoRoot);
    expect(fromRepoRoot).toContain(join('src-tauri', 'target', 'release'));
  });

  it('honours an absolute CARGO_TARGET_DIR', () => {
    const custom = join(REPO_ROOT, 'build-out');
    expect(releaseDir({ targetDir: custom })).toBe(join(custom, 'release'));
  });

  it('resolves a relative CARGO_TARGET_DIR against the repository root', () => {
    // Not against cwd: cwd is the thing that was unreliable.
    expect(releaseDir({ targetDir: 'out' })).toBe(join(REPO_ROOT, 'out', 'release'));
  });

  it('locates the data directory, and admits when it cannot', () => {
    expect(dataDir({ appData: 'C:\\Users\\someone\\AppData\\Roaming' })).toBe(
      join('C:\\Users\\someone\\AppData\\Roaming', 'app.stream.desktop'),
    );
    // Same code path as an unset `APPDATA` (falsy either way). Returning a
    // guessed path would surface later as "no database", which is the wrong
    // thing to tell someone whose real problem is a broken environment.
    expect(dataDir({ appData: '' })).toBeNull();
  });
});
