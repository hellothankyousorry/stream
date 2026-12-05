/**
 * Installs the built installer, upgrades it, uninstalls it and reinstalls it, on
 * this machine, as this user, and checks the things that only break here.
 *
 * Why this cannot be a unit test: the properties under test are all properties of
 * the *installation* — that an ordinary user can install without an elevation
 * prompt, that the install directory lands under `%LOCALAPPDATA%`, that an
 * upgrade replaces the files while leaving the database and the keychain entry
 * alone, that uninstalling removes the program and keeps the user's data, and
 * that reinstalling finds that data again instead of starting over.
 *
 * The distinction this script tries hardest to keep honest:
 *
 *   - it never passes `/DELETEAPPDATA`, so "data survived" is the installer's
 *     default behaviour rather than an arrangement made for the test;
 *   - it launches the installed executable through the desktop shell, because a
 *     process started from this automation context inherits a sandbox in which
 *     WebView2 cannot start (docs/DESKTOP.md §2.6) — launching directly would
 *     test the wrong thing and report the environment's limit as a product bug;
 *   - what it cannot verify is stated at the end instead of being implied by a
 *     green run (see `NOT VERIFIED HERE`).
 *
 * Usage (needs `--experimental-sqlite` for the Node built-in driver):
 *   npm run desktop:lifecycle
 *   node --experimental-sqlite apps/desktop/scripts/lifecycle.mjs --keep
 *
 * Options:
 *   --installer <path>   first installer (default: the version in tauri.conf.json)
 *   --upgrade <path>     upgrade installer (default: next patch version)
 *   --keep               leave the app installed when the run finishes
 *   --skip-reinstall     stop after the uninstall step
 *   --fresh-data         move the user data directory aside and delete this app's
 *                        credentials first, so section A is a genuine first run
 */
import { spawn, spawnSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import {
  copyFileSync,
  existsSync,
  mkdirSync,
  readFileSync,
  readdirSync,
  renameSync,
  statSync,
  unlinkSync,
  writeFileSync,
} from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import { dataDir, REPO_ROOT, releaseDir } from './paths.mjs';
import { installerPath } from './bundle-artifact.mjs';
import { readConfig } from './bundle-config.mjs';

// ---------------------------------------------------------------------------
// Where the installer puts things. Every constant here comes from Tauri's own
// NSIS template for `installMode: "currentUser"`, not from a guess:
//   $INSTDIR   = $LOCALAPPDATA\${PRODUCTNAME}
//   shortcut   = $SMPROGRAMS\${PRODUCTNAME}.lnk
//   ARP key   = HKCU\Software\Microsoft\Windows\CurrentVersion\Uninstall\${PRODUCTNAME}
// ---------------------------------------------------------------------------
const PRODUCT = readConfig().productName;
const INSTALL_DIR = join(process.env.LOCALAPPDATA ?? '', PRODUCT);
const INSTALLED_EXE = join(INSTALL_DIR, 'stream-desktop.exe');
const UNINSTALLER = join(INSTALL_DIR, 'uninstall.exe');
const START_MENU_LINK = join(
  process.env.APPDATA ?? '',
  'Microsoft',
  'Windows',
  'Start Menu',
  'Programs',
  `${PRODUCT}.lnk`,
);
const DESKTOP_LINK = join(process.env.USERPROFILE ?? '', 'Desktop', `${PRODUCT}.lnk`);
const ARP_KEY = `HKCU:\\Software\\Microsoft\\Windows\\CurrentVersion\\Uninstall\\${PRODUCT}`;
const DATA_DIR = dataDir();
const REPORT_DIR = join(REPO_ROOT, '.desktop-lifecycle');
const SQLITE_HEADER = 'SQLite format 3\0';

// ---------------------------------------------------------------------------
// Small process helpers
// ---------------------------------------------------------------------------
const wait = (ms) => new Promise((resolve) => setTimeout(resolve, ms));

function powerShell(script) {
  const result = spawnSync(
    'powershell.exe',
    ['-NoProfile', '-NonInteractive', '-Command', script],
    {
      encoding: 'utf8',
      windowsHide: true,
    },
  );
  return {
    code: result.status,
    stdout: (result.stdout ?? '').trim(),
    stderr: (result.stderr ?? '').trim(),
  };
}

/** Runs an executable and waits for it to exit. */
function run(path, args = [], { timeoutMs = 240_000 } = {}) {
  return new Promise((resolve) => {
    const child = spawn(path, args, { stdio: 'ignore', windowsHide: true });
    const timer = setTimeout(() => {
      try {
        child.kill();
      } catch {
        // already gone
      }
      resolve({ code: null, timedOut: true });
    }, timeoutMs);
    child.on('exit', (code) => {
      clearTimeout(timer);
      resolve({ code, timedOut: false });
    });
    child.on('error', () => {
      clearTimeout(timer);
      resolve({ code: null, timedOut: false, failedToStart: true });
    });
  });
}

async function waitFor(
  predicate,
  { timeoutMs = 60_000, intervalMs = 500, label = 'condition' } = {},
) {
  const started = Date.now();
  while (Date.now() - started < timeoutMs) {
    if (predicate()) return true;
    await wait(intervalMs);
  }
  throw new Error(`timed out after ${timeoutMs} ms waiting for ${label}`);
}

function isElevated() {
  const { stdout } = powerShell(
    "[Security.Principal.WindowsPrincipal]::new([Security.Principal.WindowsIdentity]::GetCurrent()).IsInRole('Administrators')",
  );
  return stdout.toLowerCase() === 'true';
}

function readArp() {
  const { stdout } = powerShell(
    `(Get-ItemProperty -LiteralPath '${ARP_KEY}' -ErrorAction SilentlyContinue) | ConvertTo-Json -Compress`,
  );
  if (!stdout) return null;
  try {
    return JSON.parse(stdout);
  } catch {
    return null;
  }
}

function processIds(name) {
  const { stdout } = powerShell(
    `Get-Process -Name ${name} -ErrorAction SilentlyContinue | Select-Object -ExpandProperty Id`,
  );
  return stdout ? stdout.split(/\s+/).filter(Boolean) : [];
}

function webview2CommandLines() {
  const { stdout } = powerShell(
    'Get-CimInstance Win32_Process -Filter "Name=\'msedgewebview2.exe\'" | Select-Object -ExpandProperty CommandLine',
  );
  return stdout ? stdout.split(/\r?\n/).filter(Boolean) : [];
}

function stopApp() {
  powerShell(
    'Get-Process stream-desktop,msedgewebview2 -ErrorAction SilentlyContinue | Stop-Process -Force -Confirm:$false',
  );
}

/**
 * Names of the credentials this app owns, per `cmdkey`.
 *
 * `cmdkey /list` is localised ("目标:" on this machine), so the parse keys on the
 * language-independent `LegacyGeneric:target=` token. Two details matter:
 *
 *   - `keyring` on Windows stores an entry as `{name}.{service}`, so the app's own
 *     credentials are the ones *ending* in `.stream.desktop` — the vault root key
 *     is `vault-key.stream.desktop`, and the web vault's namespaced keys land as
 *     `stream.desktop.<key>.stream.desktop`.
 *   - `stream.desktop.test.*` credentials are left behind by `cargo test`'s real
 *     Windows keychain tests. Counting them would make an ordinary developer
 *     machine look like it had a dozen duplicate app credentials.
 *
 * The app legitimately owns several entries, so the useful assertion is "the set
 * did not change", not "there is exactly one".
 */
function keychainEntries() {
  const result = spawnSync('cmdkey.exe', ['/list'], { encoding: 'utf8', windowsHide: true });
  if (result.status !== 0) return null;
  const names = new Set();
  for (const line of (result.stdout ?? '').split(/\r?\n/)) {
    const match = line.match(/LegacyGeneric:target=(.+)$/);
    if (!match) continue;
    const name = match[1].trim();
    if (!name.endsWith('.stream.desktop')) continue;
    if (name.includes('.test.')) continue;
    names.add(name);
  }
  return [...names].sort();
}

function fileVersionInfo(path) {
  const { stdout } = powerShell(
    `$v=(Get-Item -LiteralPath '${path}').VersionInfo; [pscustomobject]@{FileVersion=$v.FileVersion;ProductVersion=$v.ProductVersion;CompanyName=$v.CompanyName;ProductName=$v.ProductName;FileDescription=$v.FileDescription} | ConvertTo-Json -Compress`,
  );
  if (!stdout) return null;
  try {
    return JSON.parse(stdout);
  } catch {
    return null;
  }
}

function sha256(path) {
  return createHash('sha256').update(readFileSync(path)).digest('hex');
}

// ---------------------------------------------------------------------------
// Database facts. The app writes a whole SQLite file through `db_save`, so the
// file can be copied and read without touching the app's own handle.
// ---------------------------------------------------------------------------
function databaseFacts(path) {
  if (!existsSync(path)) return { exists: false };
  const stat = statSync(path);
  const head = readFileSync(path).subarray(0, SQLITE_HEADER.length).toString('latin1');
  const copy = join(
    tmpdir(),
    `stream-lifecycle-${Date.now()}-${Math.random().toString(16).slice(2)}.sqlite`,
  );
  copyFileSync(path, copy);
  const facts = {
    exists: true,
    bytes: stat.size,
    birthtimeMs: stat.birthtimeMs,
    mtimeMs: stat.mtimeMs,
    validHeader: head === SQLITE_HEADER,
  };
  try {
    const db = new DatabaseSync(copy, { readOnly: true });
    const one = (sql) => {
      try {
        return db.prepare(sql).get();
      } catch {
        return null;
      }
    };
    facts.userVersion = one('PRAGMA user_version')?.user_version ?? null;
    facts.notes = one('SELECT count(*) AS n FROM notes')?.n ?? null;
    facts.nodes = one('SELECT count(*) AS n FROM nodes')?.n ?? null;
    facts.attachments = one('SELECT count(*) AS n FROM attachments')?.n ?? null;
    facts.tables = one("SELECT count(*) AS n FROM sqlite_master WHERE type='table'")?.n ?? null;
    db.close();
  } catch (error) {
    facts.readError = String(error.message ?? error);
  } finally {
    try {
      unlinkSync(copy);
    } catch {
      // best effort
    }
  }
  return facts;
}

function dataSnapshot() {
  if (!DATA_DIR) return { exists: false };
  if (!existsSync(DATA_DIR)) return { exists: false };
  const files = readdirSync(DATA_DIR, { withFileTypes: true })
    .filter((entry) => entry.isFile())
    .map((entry) => {
      const path = join(DATA_DIR, entry.name);
      const stat = statSync(path);
      return {
        name: entry.name,
        bytes: stat.size,
        sha256: stat.size < 8_000_000 ? sha256(path) : null,
      };
    })
    .sort((a, b) => a.name.localeCompare(b.name));
  return {
    exists: true,
    files,
    db: databaseFacts(join(DATA_DIR, 'stream.sqlite')),
    vault: existsSync(join(DATA_DIR, 'vault.bin')) ? sha256(join(DATA_DIR, 'vault.bin')) : null,
    logLines: existsSync(join(DATA_DIR, 'stream.log'))
      ? readFileSync(join(DATA_DIR, 'stream.log'), 'utf8').trim().split(/\r?\n/).filter(Boolean)
          .length
      : 0,
  };
}

function logSince(offset) {
  const path = DATA_DIR ? join(DATA_DIR, 'stream.log') : null;
  if (!path || !existsSync(path)) return [];
  const lines = readFileSync(path, 'utf8').trim().split(/\r?\n/).filter(Boolean);
  return lines.slice(offset).map((line) => line.replace(/^\d+\s*/, ''));
}

// ---------------------------------------------------------------------------
// Reporting
// ---------------------------------------------------------------------------
const results = [];
let failures = 0;

function check(step, label, ok, detail = '') {
  results.push({ step, label, ok, detail });
  const mark = ok ? 'ok  ' : 'FAIL';
  console.error(`${mark}  [${step}] ${label}${detail ? ` — ${detail}` : ''}`);
  if (!ok) failures += 1;
}

function say(step, message) {
  console.error(`      [${step}] ${message}`);
}

// ---------------------------------------------------------------------------
// Steps
// ---------------------------------------------------------------------------
async function ensureNotInstalled() {
  if (!existsSync(INSTALL_DIR)) {
    say('clean', 'nothing installed; starting from a clean program directory');
    return;
  }
  say('clean', 'an installation is already present; removing it first (data is not touched)');
  await run(UNINSTALLER, ['/S']);
  await waitFor(() => !existsSync(INSTALLED_EXE), {
    label: 'previous installation to disappear',
    timeoutMs: 120_000,
  });
}

async function install(step, installer, expectedVersion) {
  const result = await run(installer, ['/S']);
  check(step, `installer exited successfully`, result.code === 0, `code=${result.code}`);

  await waitFor(() => existsSync(INSTALLED_EXE) && existsSync(UNINSTALLER), {
    label: 'installed files to appear',
    timeoutMs: 120_000,
  });

  const exeBytes = statSync(INSTALLED_EXE).size;
  check(
    step,
    'application executable installed',
    exeBytes > 1_000_000,
    `${(exeBytes / 1024 / 1024).toFixed(1)} MB`,
  );
  check(step, 'uninstaller installed', existsSync(UNINSTALLER));
  check(
    step,
    'install directory is under %LOCALAPPDATA% (per-user, not Program Files)',
    INSTALL_DIR.toLowerCase().startsWith((process.env.LOCALAPPDATA ?? '').toLowerCase()),
    INSTALL_DIR,
  );
  check(step, 'Start Menu shortcut created', existsSync(START_MENU_LINK));
  check(step, 'Desktop shortcut created', existsSync(DESKTOP_LINK));

  const arp = readArp();
  check(step, 'Add/Remove Programs entry created', arp !== null);
  if (arp) {
    check(step, 'ARP DisplayName', arp.DisplayName === PRODUCT, String(arp.DisplayName));
    check(
      step,
      'ARP DisplayVersion',
      arp.DisplayVersion === expectedVersion,
      String(arp.DisplayVersion),
    );
    check(step, 'ARP Publisher', arp.Publisher === 'Stream', String(arp.Publisher));
    check(
      step,
      'ARP InstallLocation',
      String(arp.InstallLocation ?? '').replace(/"/g, '') === INSTALL_DIR,
      String(arp.InstallLocation),
    );
    check(
      step,
      'ARP UninstallString points at the uninstaller',
      String(arp.UninstallString ?? '').includes('uninstall.exe'),
    );
  }

  const version = fileVersionInfo(INSTALLED_EXE);
  if (version) {
    say(step, `exe version info: ${JSON.stringify(version)}`);
    check(
      step,
      'exe carries a product name',
      Boolean(version.ProductName),
      String(version.ProductName),
    );
    check(
      step,
      'exe carries the publisher as company name',
      Boolean(version.CompanyName),
      String(version.CompanyName),
    );
  } else {
    check(step, 'exe version information is readable', false);
  }
}

/**
 * Puts the machine into the state a first-time user's machine is in: no app data
 * directory and no credentials for this app.
 *
 * Only runs when `--fresh-data` is passed, because both actions destroy state
 * that a previous run may be evidence for. The data directory is *moved* into the
 * report directory rather than deleted, and the credentials are deleted by name
 * (values are never read).
 *
 * Without this, a run that follows another run is still a valid install test —
 * but its "first run" assertions are not meaningful, and claiming them would be
 * the kind of green result this repository tries not to produce.
 */
function resetUserState() {
  if (DATA_DIR && existsSync(DATA_DIR)) {
    mkdirSync(REPORT_DIR, { recursive: true });
    const moved = join(REPORT_DIR, `data-${new Date().toISOString().replace(/[:.]/g, '-')}`);
    renameSync(DATA_DIR, moved);
    say('reset', `moved the previous data directory to ${moved}`);
  }
  for (const name of keychainEntries() ?? []) {
    const result = spawnSync('cmdkey.exe', [`/delete:${name}`], {
      encoding: 'utf8',
      windowsHide: true,
    });
    say('reset', `deleted credential ${name} (exit ${result.status})`);
  }
}
/**
 * Starts the installed executable the way a user does — through the desktop
 * shell — and waits for the evidence that the web view actually ran.
 *
 * A direct spawn from this process would inherit the automation sandbox, in which
 * WebView2 cannot create its Chromium children (docs/DESKTOP.md §2.6); that would
 * report an environment limit as a product bug. Explorer starts the app in the
 * interactive session, which is also what a double-click does.
 */
async function launch(step, { expectFirstRun }) {
  const logOffset = dataSnapshot().logLines ?? 0;
  const webviewProfile = join(process.env.LOCALAPPDATA ?? '', 'app.stream.desktop');
  const profileExisted = existsSync(webviewProfile);

  // `explorer.exe <path>` hands the launch to the user's own shell, which is what
  // a double-click does. A direct spawn would inherit this process's sandbox and
  // fail for a reason that has nothing to do with the installation.
  const launcher = spawn(
    join(process.env.SystemRoot ?? 'C:\\Windows', 'explorer.exe'),
    [INSTALLED_EXE],
    {
      stdio: 'ignore',
      detached: true,
    },
  );
  launcher.unref();
  check(step, 'desktop shell accepted the launch request', launcher.pid !== undefined);

  try {
    await waitFor(() => processIds('stream-desktop').length > 0, {
      label: 'the application process to appear',
      timeoutMs: 30_000,
    });
    check(step, 'application process started', true);
  } catch (error) {
    check(step, 'application process started', false, error.message);
    return null;
  }

  try {
    await waitFor(() => logSince(logOffset).some((line) => line.includes('shell started')), {
      label: 'the shell to reach its setup hook',
      timeoutMs: 60_000,
    });
    check(step, 'shell reached setup (window created)', true);
  } catch (error) {
    check(step, 'shell reached setup (window created)', false, error.message);
    return null;
  }

  const dbPath = DATA_DIR ? join(DATA_DIR, 'stream.sqlite') : null;
  try {
    await waitFor(
      () => {
        const facts = databaseFacts(dbPath);
        return facts.exists && facts.validHeader && facts.bytes > 4096;
      },
      { label: 'a valid SQLite database', timeoutMs: 90_000 },
    );
    check(
      step,
      'valid SQLite database present in the user data directory',
      true,
      expectFirstRun ? 'created by this run' : 'reused from before',
    );
  } catch (error) {
    check(step, 'valid SQLite database present in the user data directory', false, error.message);
  }

  try {
    await waitFor(() => logSince(logOffset).some((line) => line.includes('cmd db_load')), {
      label: 'the web view to call db_load',
      timeoutMs: 60_000,
    });
    check(step, 'web view reached the database through the IPC bridge', true);
  } catch (error) {
    check(step, 'web view reached the database through the IPC bridge', false, error.message);
  }

  const webview = webview2CommandLines();
  check(
    step,
    'WebView2 child processes are running',
    webview.length > 0,
    `${webview.length} process(es)`,
  );
  const sandboxOff = webview.filter((line) => line.includes('--no-sandbox'));
  check(
    step,
    'WebView2 runs with the Chromium sandbox at its default (no --no-sandbox)',
    sandboxOff.length === 0,
  );

  const entries = keychainEntries();
  check(
    step,
    'Credential Manager holds the app credential',
    (entries?.length ?? 0) >= 1,
    `${entries?.length ?? 0} entr(ies)`,
  );
  if (entries) say(step, `credential entries: ${entries.join(', ')}`);

  const lines = logSince(logOffset);
  say(step, `shell log this run: ${lines.join(' -> ') || '(none)'}`);
  check(step, 'the run wrote its own log lines', lines.length > 0, `${lines.length} line(s)`);
  if (expectFirstRun) {
    // The entry was created by this run, not inherited from an earlier one.
    check(
      step,
      'the run minted the vault key (cmd keychain_set in its log)',
      lines.some((line) => line.includes('cmd keychain_set')),
    );
  }
  if (!profileExisted) say(step, `WebView2 profile directory created at ${webviewProfile}`);

  stopApp();
  try {
    await waitFor(() => processIds('stream-desktop').length === 0, {
      label: 'the app to stop',
      timeoutMs: 30_000,
    });
  } catch {
    say(step, 'the app was still running after the stop request; continuing');
  }
  // Let the final `db_save` land before the file is inspected again.
  await wait(1_500);
  return dataSnapshot();
}

async function uninstall(step) {
  const before = dataSnapshot();
  const keychainBefore = keychainEntries();

  check(step, 'uninstaller present before uninstalling', existsSync(UNINSTALLER));
  const result = await run(UNINSTALLER, ['/S']);
  // The NSIS uninstaller copies itself to %TEMP% and returns immediately, so the
  // exit code says "the helper started", not "the removal finished".
  say(step, `uninstaller helper exit code ${result.code}; waiting for the directory to go away`);

  await waitFor(() => !existsSync(INSTALLED_EXE), {
    label: 'installed executable to be removed',
    timeoutMs: 120_000,
  });
  check(step, 'application executable removed', !existsSync(INSTALLED_EXE));

  // The shortcut is removed *after* the files, so checking it the moment the exe
  // disappears would race the uninstaller rather than test it.
  await waitFor(() => !existsSync(START_MENU_LINK) && !existsSync(INSTALL_DIR), {
    label: 'shortcuts and install directory to be removed',
    timeoutMs: 60_000,
  }).catch(() => {});

  check(step, 'uninstaller removed', !existsSync(UNINSTALLER));
  check(step, 'install directory removed', !existsSync(INSTALL_DIR), INSTALL_DIR);
  check(step, 'Start Menu shortcut removed', !existsSync(START_MENU_LINK));
  check(step, 'Desktop shortcut removed', !existsSync(DESKTOP_LINK));

  const arp = readArp();
  check(step, 'Add/Remove Programs entry removed', arp === null);

  const after = dataSnapshot();
  check(step, 'user data directory preserved', after.exists === true, DATA_DIR ?? '');
  check(
    step,
    'database preserved',
    after.db?.exists === true && after.db?.bytes === before.db?.bytes,
  );
  check(step, 'encrypted vault preserved', after.vault === before.vault);
  const removedFiles = (before.files ?? []).filter(
    (file) => !(after.files ?? []).some((f) => f.name === file.name),
  );
  check(
    step,
    'no data files were deleted by the uninstaller',
    removedFiles.length === 0,
    removedFiles.map((f) => f.name).join(', '),
  );

  const keychainAfter = keychainEntries();
  check(
    step,
    'Credential Manager root key not deleted by the uninstaller',
    (keychainAfter?.length ?? 0) === (keychainBefore?.length ?? 0) &&
      (keychainAfter?.length ?? 0) >= 1,
    `before=${keychainBefore?.length ?? 0} after=${keychainAfter?.length ?? 0}`,
  );

  return { before, after, keychainBefore, keychainAfter };
}

// ---------------------------------------------------------------------------
// Main
// ---------------------------------------------------------------------------
async function main() {
  const argv = process.argv.slice(2);
  const option = (name, fallback) => {
    const index = argv.indexOf(`--${name}`);
    return index === -1 ? fallback : (argv[index + 1] ?? fallback);
  };
  const keep = argv.includes('--keep');
  const skipReinstall = argv.includes('--skip-reinstall');
  const freshData = argv.includes('--fresh-data');

  if (process.platform !== 'win32') {
    console.error('FAIL  the installer lifecycle can only be exercised on Windows');
    process.exit(2);
  }
  if (!DATA_DIR) {
    console.error('FAIL  APPDATA is not set, so the user data directory cannot be located');
    process.exit(2);
  }

  const config = readConfig();
  const currentVersion = config.version;
  const [major, minor, patch] = currentVersion.split('.').map(Number);
  const upgradeVersion = option('version', `${major}.${minor}.${patch + 1}`);
  const installers = {
    current:
      option('installer', null) ??
      installerPath({ releaseDir: releaseDir(), productName: PRODUCT, version: currentVersion }),
    upgrade:
      option('upgrade', null) ??
      installerPath({ releaseDir: releaseDir(), productName: PRODUCT, version: upgradeVersion }),
  };

  check('preflight', 'running on Windows', true);
  check('preflight', 'this process is not elevated', !isElevated());
  check(
    'preflight',
    'current installer exists',
    existsSync(installers.current),
    installers.current,
  );
  check(
    'preflight',
    'upgrade installer exists',
    existsSync(installers.upgrade),
    installers.upgrade,
  );
  if (failures > 0) return finish({ installers });

  mkdirSync(REPORT_DIR, { recursive: true });
  stopApp();
  await wait(1_000);

  if (freshData) {
    console.error('\n=== reset user state (--fresh-data) ===');
    resetUserState();
  }
  const isFirstRun = !existsSync(DATA_DIR);
  if (!isFirstRun) {
    say(
      'preflight',
      'user data already exists, so first-run assertions are relaxed. ' +
        "Pass --fresh-data for a genuine first-run check: it moves the data directory aside and deletes this app's credentials.",
    );
  }

  await ensureNotInstalled();

  console.error('\n=== A. fresh install ===');
  await install('install', installers.current, currentVersion);
  const firstRun = await launch('launch-1', { expectFirstRun: isFirstRun });

  console.error('\n=== B. overwrite upgrade ===');
  const beforeUpgrade = dataSnapshot();
  await install('upgrade', installers.upgrade, upgradeVersion);
  const afterUpgrade = dataSnapshot();
  check(
    'upgrade',
    'database size unchanged by the upgrade',
    afterUpgrade.db?.bytes === beforeUpgrade.db?.bytes,
  );
  check(
    'upgrade',
    'encrypted vault unchanged by the upgrade',
    afterUpgrade.vault === beforeUpgrade.vault,
  );
  check(
    'upgrade',
    'same database file (not recreated)',
    afterUpgrade.db?.birthtimeMs === beforeUpgrade.db?.birthtimeMs,
  );
  const upgradeRun = await launch('launch-2', { expectFirstRun: false });
  check(
    'upgrade',
    'note count unchanged after upgrade + launch',
    upgradeRun?.db?.notes === firstRun?.db?.notes,
    `${firstRun?.db?.notes} -> ${upgradeRun?.db?.notes}`,
  );
  check(
    'upgrade',
    'schema migration version is not lower after the upgrade',
    Number(upgradeRun?.db?.userVersion ?? -1) >= Number(firstRun?.db?.userVersion ?? -1),
    `${firstRun?.db?.userVersion} -> ${upgradeRun?.db?.userVersion}`,
  );

  console.error('\n=== C. uninstall ===');
  const { before, after, keychainBefore } = await uninstall('uninstall');

  if (!skipReinstall) {
    console.error('\n=== D. reinstall ===');
    await install('reinstall', installers.current, currentVersion);
    const reinstallRun = await launch('reinstall-run', { expectFirstRun: false });
    check(
      'reinstall',
      'the reinstall found the previous database (same file, same creation time)',
      reinstallRun?.db?.birthtimeMs === before.db?.birthtimeMs,
    );
    check(
      'reinstall',
      'note count identical to the pre-uninstall state',
      reinstallRun?.db?.notes === before.db?.notes,
      `${before.db?.notes} -> ${reinstallRun?.db?.notes}`,
    );
    check(
      'reinstall',
      'vault ciphertext unchanged across uninstall + reinstall',
      reinstallRun?.vault === before.vault,
    );
    check(
      'reinstall',
      'only one database file exists (no fresh database beside the old one)',
      (reinstallRun?.files ?? []).filter((file) => file.name.endsWith('.sqlite')).length === 1,
      (reinstallRun?.files ?? []).map((f) => f.name).join(', '),
    );
    check(
      'reinstall',
      'keychain entries unchanged across uninstall + reinstall (no duplicate identity)',
      JSON.stringify(keychainEntries()) === JSON.stringify(keychainBefore),
      `${(keychainBefore ?? []).length} -> ${(keychainEntries() ?? []).length}`,
    );
    say(
      'reinstall',
      `data directory after reinstall: ${(after.files ?? []).map((f) => f.name).join(', ')}`,
    );
  }

  if (!keep) {
    console.error('\n=== cleanup ===');
    if (existsSync(INSTALL_DIR)) await run(UNINSTALLER, ['/S']);
    await waitFor(() => !existsSync(INSTALLED_EXE), {
      label: 'cleanup uninstall',
      timeoutMs: 120_000,
    }).catch(() => {});
    say(
      'cleanup',
      `left the installed app removed; user data at ${DATA_DIR} is intentionally untouched`,
    );
  }

  return finish({ installers, firstRun, beforeUpgrade, afterUpgrade });
}

function finish(context) {
  const report = {
    at: new Date().toISOString(),
    product: PRODUCT,
    installDir: INSTALL_DIR,
    dataDir: DATA_DIR,
    failed: failures,
    checks: results,
    context,
  };
  try {
    mkdirSync(REPORT_DIR, { recursive: true });
    const path = join(REPORT_DIR, 'report.json');
    writeFileSync(path, JSON.stringify(report, null, 2));
    console.error(`\nreport written to ${path}`);
  } catch (error) {
    console.error(`could not write the report: ${error.message}`);
  }

  console.error(`\nNOT VERIFIED HERE`);
  console.error('  - a real sync handshake from the installed app: no relay account exists');
  console.error('    in this environment, and WebView2 exposes no automation channel here.');
  console.error('  - any visual behaviour: no screenshots are taken.');
  console.error('  - signed-installer behaviour: the package is unsigned (see docs/SECURITY.md).');

  if (failures > 0) {
    console.error(`\nFAIL  ${failures} check(s) failed`);
    process.exit(1);
  }
  console.error('\nPASS  install, upgrade, uninstall and reinstall behaved as documented');
  process.exit(0);
}

main().catch((error) => {
  console.error(`FAIL  ${error.stack ?? error}`);
  process.exit(1);
});
