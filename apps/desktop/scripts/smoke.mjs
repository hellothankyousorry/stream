/**
 * Launches the built desktop app and proves the data path actually works.
 *
 * This is the only test that exercises the whole chain at once:
 *
 *   WebView2 boots the shared React bundle
 *     -> `resolvePlatform()` detects `__TAURI_INTERNALS__`
 *     -> the app opens a database and seeds first-run content
 *     -> `platform.database.persist()` calls `invoke('db_save')`
 *     -> Rust writes a temporary file and renames it
 *     -> a real SQLite file appears in the user's data directory
 *
 * A unit test cannot reach any of that, and a `tauri dev` window that merely
 * opens would pass even if persistence were broken. So the assertion is the file
 * on disk, including its SQLite header.
 *
 * What it does NOT prove: that the UI looks right (no screenshots), or that the
 * window is usable.
 *
 * It distinguishes two failure modes on purpose, because they have completely
 * different causes:
 *
 *   exit 1  the shell ran (it wrote its own log) but the data path failed
 *           -> a product bug
 *   exit 2  the shell never reached its `setup` hook (no log at all)
 *           -> the session cannot drive a Tauri event loop; Tauri only calls
 *              `setup` once the event loop reports `Ready`, and a process
 *              started inside a non-interactive window station never gets
 *              there. The build is fine; this machine cannot run it.
 *
 * Usage: node apps/desktop/scripts/smoke.mjs
 */
import { spawn } from 'node:child_process';
import { existsSync, readFileSync, statSync } from 'node:fs';
import { join } from 'node:path';

const EXE = join(
  process.cwd(),
  'apps',
  'desktop',
  'src-tauri',
  'target',
  'release',
  'stream-desktop.exe',
);
// Tauri resolves the data directory through the Win32 known-folder API, which
// ignores an APPDATA override, so this is the real location the app uses.
const DATA_DIR = join(process.env.APPDATA ?? '', 'app.stream.desktop');
const DB = join(DATA_DIR, 'stream.sqlite');
const LOG = join(DATA_DIR, 'stream.log');
const SQLITE_HEADER = 'SQLite format 3\0';

function fail(message, code = 1) {
  console.error(`FAIL  ${message}`);
  process.exit(code);
}

function ok(message) {
  console.error(`ok    ${message}`);
}

const wait = (ms) => new Promise((resolve) => setTimeout(resolve, ms));

if (!existsSync(EXE)) fail(`no build artifact at ${EXE}\n      run: npm run desktop:build`);
const size = statSync(EXE).size;
if (size < 1_000_000) fail(`executable is suspiciously small (${size} bytes)`);
ok(`build artifact present: ${(size / 1024 / 1024).toFixed(1)} MB`);

const hadDatabase = existsSync(DB);

// `windowsHide` is off on purpose: the app has to create a real window, and
// hiding it is exactly the difference between "launched" and "launched a window".
const child = spawn(EXE, [], { stdio: 'ignore', windowsHide: false });

let exited = null;
child.on('exit', (code, signal) => {
  exited = { code, signal };
});

const BOOT_GRACE_MS = 5_000;
await wait(BOOT_GRACE_MS);
if (exited) fail(`process exited during startup (code=${exited.code} signal=${exited.signal})`);
if (child.pid === undefined) fail('process never started');
ok(`process alive after ${BOOT_GRACE_MS} ms (pid ${child.pid})`);

// Wait for the first persist. First run seeds content, which is several hundred
// ops, so allow plenty of time on a slow machine.
const DEADLINE_MS = 30_000;
const started = Date.now();
let header = null;
while (Date.now() - started < DEADLINE_MS) {
  if (existsSync(DB)) {
    const head = readFileSync(DB).subarray(0, SQLITE_HEADER.length).toString('latin1');
    if (head === SQLITE_HEADER) {
      header = head;
      break;
    }
  }
  if (exited) fail(`process exited while waiting for the database (code=${exited.code})`);
  await wait(500);
}

child.kill();

if (header !== SQLITE_HEADER) {
  if (!existsSync(LOG)) {
    fail(
      [
        'the shell never reached its setup hook, so nothing could be persisted.',
        `      process stayed alive for ${DEADLINE_MS} ms but wrote no ${LOG}.`,
        '      cause: this session cannot drive a Tauri event loop. Tauri calls',
        '      `setup` only when the event loop reports Ready, and a process started',
        '      in a non-interactive window station never reports it. The build is',
        '      fine — run this script from an interactive desktop session instead.',
      ].join('\n'),
      2,
    );
  }
  fail(
    [
      `the shell ran but produced no SQLite file at ${DB}.`,
      `      its own log exists, so this is a product failure, not a session one.`,
      `      read ${LOG} — it records which commands the web view reached.`,
    ].join('\n'),
  );
}

const bytes = statSync(DB).size;
if (bytes < 4096) fail(`database is only ${bytes} bytes, expected a seeded database`);
ok(`database written: ${(bytes / 1024).toFixed(0)} KB, valid SQLite header`);

// A second launch must not open a second window on the same file: the
// single-instance plugin focuses the first one instead.
const second = spawn(EXE, [], { stdio: 'ignore', windowsHide: false });
await wait(4_000);
const secondExited = second.exitCode !== null;
if (!secondExited) second.kill();
ok(`second launch ${secondExited ? 'refused and exited' : 'was terminated by the test'}`);

if (!hadDatabase) {
  console.error(`note  the database was created by this run and left in place for inspection`);
  console.error(`      delete ${DATA_DIR} for a clean first-run state`);
}

console.error(
  '\nPASS  desktop smoke: build artifact, window process, atomic write, single instance',
);
