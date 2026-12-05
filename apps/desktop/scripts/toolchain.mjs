/**
 * Finds the GNU binutils that the Rust `windows-gnu` target needs, without
 * assuming they are already on PATH.
 *
 * Why this is a module and not three lines in the build script: the previous
 * build attempt failed with
 *
 *   panicked at tauri-winres: NotAttempted("windres")
 *
 * *after* eight minutes of compiling, because a stale `...\tools\mingw64\bin`
 * entry in PATH pointed at a directory that no longer existed. A build that dies
 * at minute eight for a reason known at second zero is a bad trade, so the search
 * happens first and reports what it found.
 *
 * The search is honest about being a heuristic: PATH wins, then a short list of
 * conventional install locations. Nothing is downloaded.
 */
import { existsSync } from 'node:fs';
import { homedir } from 'node:os';
import { join } from 'node:path';

/** Files rustc and tauri-winres look up by name. */
export const REQUIRED_TOOLS = ['windres.exe', 'dlltool.exe'];

/** Where MinGW-w64 is commonly unpacked on Windows by hand or by WinLibs. */
export function conventionalBinutilsDirs(
  home = homedir(),
  localAppData = process.env.LOCALAPPDATA ?? '',
) {
  return [
    join(home, 'mingw64', 'bin'),
    join(home, '.mingw64', 'bin'),
    join(home, 'tools', 'mingw64', 'bin'),
    'C:\\msys64\\mingw64\\bin',
    'C:\\mingw64\\bin',
    join(localAppData, 'Programs', 'mingw64', 'bin'),
  ];
}

function hasAll(dir, exists) {
  return REQUIRED_TOOLS.every((tool) => exists(join(dir, tool)));
}

/**
 * The first directory that contains every required tool, or `null`.
 *
 * `pathEnv` is split on `;` because this only ever runs on Windows; a path
 * containing `;` is not a thing Windows paths do.
 */
export function resolveBinutils({
  pathEnv = process.env.PATH ?? '',
  exists = existsSync,
  candidates = conventionalBinutilsDirs(),
} = {}) {
  const seen = new Set();
  for (const entry of pathEnv.split(';')) {
    const dir = entry.trim().replace(/^"|"$/g, '');
    if (!dir || seen.has(dir.toLowerCase())) continue;
    seen.add(dir.toLowerCase());
    if (hasAll(dir, exists)) return { dir, source: 'path' };
  }
  for (const dir of candidates) {
    if (seen.has(dir.toLowerCase())) continue;
    seen.add(dir.toLowerCase());
    if (hasAll(dir, exists)) return { dir, source: 'conventional' };
  }
  return null;
}

/** `PATH` with one directory in front, using the Windows separator. */
export function prependToPath(dir, pathEnv = process.env.PATH ?? '') {
  return `${dir};${pathEnv}`;
}

/** Locates cargo, because npm scripts do not always inherit the rustup shell setup. */
export function resolveCargo({
  pathEnv = process.env.PATH ?? '',
  exists = existsSync,
  home = homedir(),
} = {}) {
  for (const entry of pathEnv.split(';')) {
    const dir = entry.trim().replace(/^"|"$/g, '');
    if (dir && exists(join(dir, 'cargo.exe'))) return { dir, source: 'path' };
  }
  const fallback = join(home, '.cargo', 'bin');
  if (exists(join(fallback, 'cargo.exe'))) return { dir: fallback, source: 'conventional' };
  return null;
}
