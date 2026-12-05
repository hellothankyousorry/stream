/**
 * Where the desktop build puts things — resolved from this file's own location.
 *
 * Every path here is derived from `import.meta.url`, never from `process.cwd()`.
 * That is the whole point of the module. The smoke script used to build its
 * executable path as `join(process.cwd(), 'apps', 'desktop', ...)` and it only
 * worked when invoked as `node apps/desktop/scripts/smoke.mjs` from the
 * repository root. `npm run desktop:smoke` at the root forwards through
 * `--workspace @stream/desktop`, which sets the child's cwd to the *workspace*
 * directory, so the prefix was applied twice:
 *
 *   C:\...\stream\apps\desktop\apps\desktop\src-tauri\target\release\...
 *
 * A script that is run through npm cannot assume anything about cwd. The file's
 * own location is the one stable fact.
 *
 * Pure path arithmetic on purpose: no `fs`, no environment reads inside the
 * calculations, so the resolver can be unit tested without a build present.
 */
import { dirname, isAbsolute, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

/** `apps/desktop` — the workspace root, which is where npm runs our scripts. */
export const DESKTOP_DIR = resolve(dirname(fileURLToPath(import.meta.url)), '..');

/** The repository root: two levels up from the workspace. */
export const REPO_ROOT = resolve(DESKTOP_DIR, '..', '..');

/** Tauri's `productName` lowercased, matching `tauri.conf.json`. */
export const EXE_NAME = process.platform === 'win32' ? 'stream-desktop.exe' : 'stream-desktop';

/**
 * Cargo's output root.
 *
 * `CARGO_TARGET_DIR` is honoured because a developer who sets it would otherwise
 * be told "no build artifact" about a build that exists. A relative value is
 * resolved against the repository root rather than the caller's cwd: cwd is the
 * thing that was wrong, so making correctness depend on it again would defeat
 * the fix.
 */
export function targetDir({ desktopDir = DESKTOP_DIR, targetDir } = {}) {
  const configured = targetDir ?? process.env.CARGO_TARGET_DIR;
  if (!configured) return join(desktopDir, 'src-tauri', 'target');
  return isAbsolute(configured) ? configured : resolve(REPO_ROOT, configured);
}

/** Where the release profile lands, e.g. `<target>/release`. */
export function releaseDir(options = {}) {
  return join(targetDir(options), 'release');
}

/** The built executable `tauri build` produces. */
export function executablePath(options = {}) {
  return join(releaseDir(options), options.exeName ?? EXE_NAME);
}

/**
 * Where the app keeps its data: `%APPDATA%\app.stream.desktop`.
 *
 * This matches the identifier in `tauri.conf.json`. Note that Tauri resolves the
 * folder through the Win32 known-folder API, so *setting* `APPDATA` for the child
 * process does not move the app's data — which is why the smoke test cannot
 * redirect it to a temp directory and has to inspect the real one.
 *
 * Returns `null` when `APPDATA` is unset rather than guessing a path that would
 * then be reported as "no database".
 */
export function dataDir({ appData = process.env.APPDATA } = {}) {
  return appData ? join(appData, 'app.stream.desktop') : null;
}
