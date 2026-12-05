/**
 * The one command that builds a Windows installer and proves it is one.
 *
 * `tauri build` alone is not enough for two reasons that both cost a full build
 * to discover:
 *
 *   - the GNU target needs `windres`/`dlltool` on PATH, and this machine's PATH
 *     has a stale MinGW entry, so cargo fails at the resource step minutes in;
 *   - `--no-bundle` produces an executable at a path that looks right, and every
 *     existence-and-size check passes on it.
 *
 * So: locate the toolchain first, fail with a sentence instead of a panic, build,
 * then require the artifact to carry the NSIS archive marker.
 *
 * Usage:
 *   npm run desktop:package                    # build the configured version
 *   npm run desktop:package -- --version 0.1.1 # build a second version, for an upgrade test
 *   npm run desktop:package -- --check         # verify an existing build, no compilation
 *
 * Exit codes match `desktop:smoke`: 0 fine, 1 a real problem with the product or
 * its configuration, 2 this environment cannot build (missing toolchain).
 */
import { spawn } from 'node:child_process';
import { mkdirSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { DESKTOP_DIR, releaseDir, REPO_ROOT } from './paths.mjs';
import { CONFIG_PATH, readConfig, validateBundleConfig } from './bundle-config.mjs';
import { installerPath, inspectInstaller } from './bundle-artifact.mjs';
import { prependToPath, resolveBinutils, resolveCargo } from './toolchain.mjs';

const TAURI_CLI = join(REPO_ROOT, 'node_modules', '@tauri-apps', 'cli', 'tauri.js');
const REPORT_DIR = join(REPO_ROOT, '.desktop-lifecycle');

function fail(message, code = 1) {
  console.error(`FAIL  ${message}`);
  process.exit(code);
}

function ok(message) {
  console.error(`ok    ${message}`);
}

/**
 * Toolchain discovery. Missing pieces are an environment limit, not a product
 * defect, so they exit 2 and say exactly what to install.
 */
function preflight() {
  const binutils = resolveBinutils();
  if (!binutils) {
    fail(
      [
        'no directory on PATH contains both windres.exe and dlltool.exe.',
        '      the Rust windows-gnu target needs them for import libraries and the',
        '      application resource (icon + version info). rust-mingw does not ship them.',
        '      install MinGW-w64 binutils and add its bin directory to PATH, e.g.',
        '        C:\\Users\\<you>\\mingw64\\bin',
        '      then run this again.',
      ].join('\n'),
      2,
    );
  }
  ok(`binutils: ${binutils.dir} (${binutils.source})`);

  const cargo = resolveCargo();
  if (!cargo) {
    fail(
      [
        'cargo.exe was not found on PATH or in ~/.cargo/bin.',
        '      install Rust (https://rustup.rs) and re-open the shell.',
      ].join('\n'),
      2,
    );
  }
  ok(`cargo: ${cargo.dir} (${cargo.source})`);

  return { pathEnv: prependToPath(binutils.dir, prependToPath(cargo.dir)) };
}

function checkConfig(config) {
  const { ok: valid, findings } = validateBundleConfig(config);
  for (const finding of findings) {
    const line = `      ${finding.code}: ${finding.message}`;
    if (finding.level === 'error') console.error(`FAIL  ${line}`);
    else console.error(`warn  ${line}`);
  }
  if (valid) ok(`configuration: ${CONFIG_PATH}`);
  return valid;
}

function checkArtifact(config, { required }) {
  const path = installerPath({
    releaseDir: releaseDir(),
    productName: config.productName,
    version: config.version,
  });
  const result = inspectInstaller(path);
  if (!result.ok) {
    if (!required) {
      console.error(`warn  no usable installer yet: ${result.problems.join('; ')}`);
      return true;
    }
    for (const problem of result.problems) console.error(`FAIL  ${problem}`);
    return false;
  }
  const facts = result.facts;
  ok(
    `installer: ${facts.path}\n` +
      `      ${(facts.bytes / 1024 / 1024).toFixed(2)} MiB, PE header, NSIS archive present`,
  );
  return true;
}

function build(config, { version }) {
  const env = { ...process.env, PATH: preflight().pathEnv };
  const args = [TAURI_CLI, 'build'];
  if (version && version !== config.version) {
    // A version override rather than editing the config: the upgrade test needs
    // two versions to exist at once, and the repository should keep describing
    // the version it actually ships.
    mkdirSync(REPORT_DIR, { recursive: true });
    const override = join(REPORT_DIR, `version-${version}.json`);
    writeFileSync(override, `${JSON.stringify({ version }, null, 2)}\n`);
    args.push('--config', override);
    ok(`building version ${version} (config override ${override})`);
  } else {
    ok(`building version ${config.version}`);
  }

  return new Promise((resolve) => {
    const child = spawn(process.execPath, args, { cwd: DESKTOP_DIR, env, stdio: 'inherit' });
    child.on('exit', (code) => resolve(code ?? 1));
    child.on('error', (error) => {
      console.error(`FAIL  could not start the Tauri CLI: ${error.message}`);
      resolve(2);
    });
  });
}

const argv = process.argv.slice(2);
const option = (name, fallback) => {
  const index = argv.indexOf(`--${name}`);
  return index === -1 ? fallback : (argv[index + 1] ?? fallback);
};
const checkOnly = argv.includes('--check');
const version = option('version', null);

const config = readConfig();
const effective = version ? { ...config, version } : config;

if (!checkConfig(effective)) process.exit(1);

if (checkOnly) {
  const fine = checkArtifact(effective, { required: true });
  process.exit(fine ? 0 : 1);
}

const code = await build(config, { version });
if (code !== 0) {
  fail(`tauri build exited with ${code}`, code === 2 ? 2 : 1);
}
process.exit(checkArtifact(effective, { required: true }) ? 0 : 1);
