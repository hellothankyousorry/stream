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
 * It distinguishes three outcomes on purpose, because they have completely
 * different causes and mixing them up sends the reader hunting the wrong thing:
 *
 *   exit 1  the shell ran (it wrote its own log) but the data path failed
 *           -> a product bug
 *   exit 2  the shell never reached its `setup` hook, so nothing was written
 *           -> the launching context cannot start WebView2 (Tauri calls `setup`
 *              on the first event-loop tick, which never comes). Chromium's child
 *              processes are refused before that. The build is fine; run it as a
 *              user would, or see docs/DESKTOP.md §2.6.
 *   exit 3  a database was already on disk and this run did not write it
 *           -> the test could not verify anything. Not a product failure and not
 *              an environment one: the state was simply not clean.
 *
 * Usage: node apps/desktop/scripts/smoke.mjs
 *        npm run desktop:smoke            (from the repo root)
 *
 * Both work. Paths come from `paths.mjs`, which derives them from this file's
 * location — NOT from `process.cwd()`. npm runs workspace scripts with cwd set to
 * the workspace (`apps/desktop`), so a cwd-relative prefix was applied twice and
 * the script looked for `apps/desktop/apps/desktop/src-tauri/...`.
 */
import { spawn } from 'node:child_process';
import { existsSync, readFileSync, statSync } from 'node:fs';
import { join } from 'node:path';
import { dataDir, executablePath, REPO_ROOT } from './paths.mjs';

const EXE = executablePath();
const SQLITE_HEADER = 'SQLite format 3\0';

function fail(message, code = 1) {
  console.error(`FAIL  ${message}`);
  process.exit(code);
}

function ok(message) {
  console.error(`ok    ${message}`);
}

const wait = (ms) => new Promise((resolve) => setTimeout(resolve, ms));

const DATA_DIR = dataDir();
if (!DATA_DIR) fail('APPDATA is not set, so the app data directory cannot be located');
const DB = join(DATA_DIR, 'stream.sqlite');
const LOG = join(DATA_DIR, 'stream.log');

if (!existsSync(EXE)) {
  // Printing where it looked, and where the repo is, turns "no artifact" into
  // something diagnosable: the first question is always whether the path was
  // wrong or the build was never run.
  fail(
    [
      `no build artifact at ${EXE}`,
      `      repo root: ${REPO_ROOT}`,
      '      run: npm run desktop:build',
      '      (if you build with CARGO_TARGET_DIR, point this script at it too)',
    ].join('\n'),
  );
}
const size = statSync(EXE).size;
if (size < 1_000_000) fail(`executable is suspiciously small (${size} bytes)`);
ok(`build artifact present: ${(size / 1024 / 1024).toFixed(1)} MB`);

const hadDatabase = existsSync(DB);

// A pass obtained with the sandbox disabled still proves the data path, but it is
// not the configuration a user runs. Saying so out loud beats letting the
// transcript read like an ordinary run.
if ((process.env.WEBVIEW2_ADDITIONAL_BROWSER_ARGUMENTS ?? '').includes('--no-sandbox')) {
  console.error(
    'note  WEBVIEW2_ADDITIONAL_BROWSER_ARGUMENTS disables the Chromium sandbox.\n' +
      '      The data path is real, but this is not a normal end-user configuration.',
  );
}

// `windowsHide` is off on purpose: the app has to create a real window, and
// hiding it is exactly the difference between "launched" and "launched a window".
const STARTED_AT = Date.now();
const child = spawn(EXE, [], { stdio: 'ignore', windowsHide: false });

let exited = null;
child.on('exit', (code, signal) => {
  exited = { code, signal };
});

// The shell has to stay alive for the single-instance assertion at the end, so it
// is stopped on every exit path rather than at one point in the middle.
let stopped = false;
const stop = () => {
  if (stopped) return;
  stopped = true;
  try {
    child.kill();
  } catch {
    // Already gone.
  }
};
process.on('exit', stop);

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

if (header !== SQLITE_HEADER) {
  if (!existsSync(LOG)) {
    fail(
      [
        'the shell started but never reached its setup hook, so nothing was persisted.',
        `      process stayed alive for ${DEADLINE_MS} ms but wrote no ${LOG}.`,
        '      cause: the shell never got past creating its web view, so the event',
        '      loop never began — and Tauri calls `setup` on the first event-loop',
        '      tick (`RunEvent::Ready`), not before. Common reasons:',
        '        - the WebView2 runtime is missing or will not start',
        '        - Chromium cannot initialise its sandbox here (containers, some CI).',
        '      While the app runs, `msedgewebview2.exe` processes should exist; if',
        '      there are none, WebView2 is the problem, not this build. In a',
        '      sandbox-hostile container, try:',
        '        WEBVIEW2_ADDITIONAL_BROWSER_ARGUMENTS="--no-sandbox --disable-gpu"',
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

// A valid file on disk is not evidence that *this run* wrote it.
//
// Without this check the test reports PASS whenever a previous run left a
// database behind — including a run that was launched with the sandbox disabled
// and configured itself. That is a false green: it says the write path works on
// a configuration where it has never once executed.
//
// So the file must have been modified after this run started. Five seconds of
// slack for filesystem timestamp granularity and clock rounding.
const writtenNow = statSync(DB).mtimeMs >= STARTED_AT - 5_000;
if (!writtenNow) {
  fail(
    [
      `found a database at ${DB} that this run did not write.`,
      '      the write path was therefore not exercised, and a PASS here would be false.',
      `      move ${DATA_DIR} aside and run again for a real first-run check.`,
    ].join('\n'),
    3,
  );
}
ok(`database written: ${(bytes / 1024).toFixed(0)} KB, valid SQLite header, by this run`);

// A second launch must be refused, not joined: two processes writing one SQLite
// file is the single thing this storage design must never allow.
//
// The first instance therefore has to still be running here. It used to be killed
// just above, which meant the "second launch" was really the only launch and this
// assertion could never do anything but report that the test had cleaned up.
const second = spawn(EXE, [], { stdio: 'ignore', windowsHide: false });
await wait(6_000);
const secondExited = second.exitCode !== null;
if (!secondExited) second.kill();
if (!secondExited) {
  fail(
    [
      'a second launch stayed alive while the first was running.',
      '      two processes on one SQLite file is the state the single-instance',
      '      plugin exists to prevent; check that it is registered first.',
    ].join('\n'),
  );
}
ok('second launch refused and exited (single instance)');

if (!hadDatabase) {
  console.error(`note  the database was created by this run and left in place for inspection`);
  console.error(`      delete ${DATA_DIR} for a clean first-run state`);
}

stop();

console.error(
  '\nPASS  desktop smoke: build artifact, window process, atomic write, single instance',
);
