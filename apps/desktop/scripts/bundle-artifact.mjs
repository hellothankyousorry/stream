/**
 * Is the file in `bundle/nsis/` actually an installer?
 *
 * This is the check that keeps "we built something" from being mistaken for "we
 * built an installer". `tauri build --no-bundle` produces an executable, and an
 * executable is not installable: it has no uninstaller, no Add/Remove Programs
 * entry, no shortcut, no upgrade path. The two look identical if the only thing
 * you check is that a file appeared.
 *
 * An NSIS installer is a normal PE executable with an archive appended to it, and
 * the archive header starts with the ASCII marker `NullsoftInst`. That marker is
 * the difference between a real installer and a copied binary, and it is stable
 * enough to assert on (it has been the format's magic since 1997).
 */
import { readFileSync, statSync } from 'node:fs';
import { join } from 'node:path';

export const NSIS_MARKER = 'NullsoftInst';

/**
 * Tauri's installer name, from `tauri-bundler`:
 * `{productName}_{version}_{arch}-setup.exe`.
 */
export function installerFileName({ productName, version, arch = 'x64' }) {
  return `${productName}_${version}_${arch}-setup.exe`;
}

export function installerPath({ releaseDir, productName, version, arch = 'x64' }) {
  return join(releaseDir, 'bundle', 'nsis', installerFileName({ productName, version, arch }));
}

/**
 * Structural facts about one candidate installer.
 *
 * `minBytes` is deliberately low (1 MB): the point is not to police size, it is
 * to catch a truncated download or a zero-byte artifact left by a failed run. The
 * reported size is what a human compares against the previous release.
 */
export function inspectInstaller(
  path,
  { stat = statSync, read = readFileSync, minBytes = 1_000_000 } = {},
) {
  const problems = [];
  let facts = null;

  let size = 0;
  try {
    size = stat(path).size;
  } catch {
    return { ok: false, problems: [`no installer at ${path}`], facts: null };
  }

  if (size < minBytes)
    problems.push(`installer is only ${size} bytes, which is too small to contain the app`);

  const head = read(path);
  const isPe = head.subarray(0, 2).toString('latin1') === 'MZ';
  if (!isPe)
    problems.push(
      'file does not start with the DOS "MZ" header, so it is not a Windows executable',
    );

  const hasNsisArchive = head.includes(NSIS_MARKER);
  if (!hasNsisArchive) {
    problems.push(
      `no "${NSIS_MARKER}" archive marker: this is an executable, not an NSIS installer ` +
        '(the usual cause is building with --no-bundle)',
    );
  }

  facts = { path, bytes: size, isPe, hasNsisArchive };
  return { ok: problems.length === 0, problems, facts };
}

/** Binds the path so callers do not repeat the naming rules at every call site. */
export function inspectorFor({ releaseDir, productName, version, arch = 'x64' }) {
  const path = installerPath({ releaseDir, productName, version, arch });
  return () => inspectInstaller(path);
}
