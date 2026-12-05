/**
 * Runs the built desktop shell once with a given WebView2 argument set and
 * records what actually happened.
 *
 * Written for one question: which of `--no-sandbox` and `--disable-gpu` is
 * actually required here, and what exactly fails without it. "It works with both
 * flags" is not evidence about either flag, and shipping both without knowing
 * which one is load-bearing would disable the sandbox for a reason nobody can
 * state.
 *
 * Each run starts from a clean state — the app data directory and the WebView2
 * profile are moved aside, not deleted, so the previous run stays inspectable —
 * and records:
 *
 *   - whether the process survived, and for how long
 *   - how many `msedgewebview2.exe` processes ever existed (peak)
 *   - whether the shell reached `setup` (the %TEMP% breadcrumb)
 *   - whether the data directory and a valid SQLite file appeared
 *   - the shell's own log, if it got that far
 *
 * Everything is printed as a block that can be pasted into a report, and the raw
 * files are copied into `.sandbox-probe/<label>/` for later inspection.
 *
 * Usage:
 *   node apps/desktop/scripts/sandbox-probe.mjs A
 *   node apps/desktop/scripts/sandbox-probe.mjs C --args "--no-sandbox"
 *   node apps/desktop/scripts/sandbox-probe.mjs default --launch explorer
 *
 * The label is free text; `--args` is passed verbatim to WebView2 through
 * WEBVIEW2_ADDITIONAL_BROWSER_ARGUMENTS.
 *
 * `--launch explorer` asks the desktop shell to start the app, which is what a
 * user double-clicking the icon does. It matters because a process started from a
 * sandboxed parent (this repository's own tooling, CI containers) inherits that
 * sandbox, and Chromium cannot initialise inside it — see docs/DESKTOP.md §2.6.
 * That mode cannot report an exit code, only how far the app got.
 */
import { spawn, spawnSync } from 'node:child_process';
import { copyFileSync, existsSync, mkdirSync, readFileSync, renameSync, statSync } from 'node:fs';
import { join } from 'node:path';
import { dataDir, executablePath, REPO_ROOT } from './paths.mjs';

const argv = process.argv.slice(2);
let label = 'run';
let extraArgs = '';
let launcher = 'direct';
for (let index = 0; index < argv.length; index += 1) {
  const token = argv[index];
  if (token === '--args') {
    extraArgs = argv[index + 1] ?? '';
    index += 1;
  } else if (token === '--launch') {
    launcher = argv[index + 1] ?? 'direct';
    index += 1;
  } else if (!token.startsWith('--')) {
    label = token;
  }
}

const EXE = executablePath();
const APP_DIR = dataDir();
if (!APP_DIR) {
  console.error('FAIL  APPDATA is not set; cannot locate the app data directory');
  process.exit(2);
}

// Tauri resolves both of these through the Win32 known-folder API, so they cannot
// be redirected by an env var — a run can only start clean by moving them away.
const WEBVIEW_DIR = join(process.env.LOCALAPPDATA ?? '', 'app.stream.desktop');
const PROBE = join(process.env.TEMP ?? '', 'stream-boot.log');
const ARCHIVE = join(REPO_ROOT, '.sandbox-probe');
const OUT = join(ARCHIVE, label.replace(/[^\w.-]+/g, '_'));

const wait = (ms) => new Promise((resolve) => setTimeout(resolve, ms));

function powerShell(script) {
  const result = spawnSync(
    'powershell.exe',
    ['-NoProfile', '-NonInteractive', '-Command', script],
    { encoding: 'utf8' },
  );
  return (result.stdout ?? '').trim();
}

function killStrays() {
  // Both the shell and its WebView2 children: a leftover renderer keeps the
  // profile locked and would poison the next run.
  powerShell(
    "Get-Process stream-desktop,msedgewebview2 -ErrorAction SilentlyContinue | Stop-Process -Force -Confirm:$false; 'ok'",
  );
}

function countWebView2() {
  const output = powerShell('(@(Get-Process msedgewebview2 -ErrorAction SilentlyContinue)).Count');
  const value = Number.parseInt(output, 10);
  return Number.isFinite(value) ? value : 0;
}

function moveAside(path, into) {
  if (!existsSync(path)) return false;
  const target = join(into, `${path.split(/[\\/]/).pop()}-${Date.now()}`);
  renameSync(path, target);
  return true;
}

mkdirSync(OUT, { recursive: true });
mkdirSync(join(ARCHIVE, '_previous'), { recursive: true });
killStrays();
await wait(1_500);

const movedApp = moveAside(APP_DIR, join(ARCHIVE, '_previous'));
const movedProfile = moveAside(WEBVIEW_DIR, join(ARCHIVE, '_previous'));
if (existsSync(PROBE)) moveAside(PROBE, join(ARCHIVE, '_previous'));

const env = { ...process.env };
if (extraArgs) env.WEBVIEW2_ADDITIONAL_BROWSER_ARGUMENTS = extraArgs;
else delete env.WEBVIEW2_ADDITIONAL_BROWSER_ARGUMENTS;

console.info(`=== ${label} ===`);
console.info(`  WEBVIEW2_ADDITIONAL_BROWSER_ARGUMENTS = ${extraArgs || '(unset)'}`);
console.info(`  launcher = ${launcher}`);
console.info(`  clean start: app data moved=${movedApp} webview profile moved=${movedProfile}`);

const started = Date.now();
let exit = null;
let child = null;

if (launcher === 'explorer') {
  if (extraArgs) {
    // Explorer starts the app with the desktop shell's environment, not ours, so
    // a variable set here would silently not arrive. Say so instead of pretending.
    console.info('  note  --args is ignored with --launch explorer');
  }
  spawn(join(process.env.SystemRoot ?? 'C:\\Windows', 'explorer.exe'), [EXE], {
    stdio: 'ignore',
    detached: true,
  }).unref();
} else {
  child = spawn(EXE, [], { env, stdio: 'ignore', windowsHide: false });
  child.on('exit', (code, signal) => {
    exit = { code, signal, afterMs: Date.now() - started };
  });
}

const DB = join(APP_DIR, 'stream.sqlite');
const LOG = join(APP_DIR, 'stream.log');

let peakWebView2 = 0;
let firstWebView2At = null;
let firstDbAt = null;
const samples = [];

// 45s: the seeding write is a few hundred ops and this machine is slow.
const DEADLINE_MS = 45_000;
while (Date.now() - started < DEADLINE_MS) {
  const elapsed = Date.now() - started;
  const webview2 = countWebView2();
  if (webview2 > peakWebView2) peakWebView2 = webview2;
  if (webview2 > 0 && firstWebView2At === null) firstWebView2At = elapsed;
  if (firstDbAt === null && existsSync(DB) && statSync(DB).size > 4096) firstDbAt = elapsed;

  if (elapsed % 5_000 < 500 || samples.length === 0) {
    samples.push(`t=${Math.round(elapsed / 1000)}s alive=${!exit} webview2=${webview2}`);
  }
  if (exit) break;
  if (firstDbAt !== null && firstWebView2At !== null) break;
  await wait(500);
}

// Give a slow persist a moment to finish before killing.
if (firstDbAt !== null) await wait(1_500);

const probeLines = existsSync(PROBE)
  ? readFileSync(PROBE, 'utf8').trim().split('\n').filter(Boolean)
  : [];
const reachedSetup = probeLines.some((line) => line.includes('setup entered'));

let dbOk = false;
let dbBytes = 0;
if (existsSync(DB)) {
  const head = readFileSync(DB).subarray(0, 16).toString('latin1');
  dbBytes = statSync(DB).size;
  dbOk = head === 'SQLite format 3\0';
}

if (child && !exit) child.kill();
await wait(500);
killStrays();

const processLine =
  launcher === 'explorer'
    ? 'launched by the desktop shell (exit code not observable this way)'
    : exit
      ? `exited after ${exit.afterMs} ms (code=${exit.code} signal=${exit.signal})`
      : 'alive at check';

const summary = [
  `  process          : ${processLine}`,
  `  webview2 peak    : ${peakWebView2}${firstWebView2At === null ? '' : ` (first at ${firstWebView2At} ms)`}`,
  `  setup reached    : ${reachedSetup ? 'yes' : 'no'}`,
  `  data dir created : ${existsSync(APP_DIR) ? 'yes' : 'no'}`,
  `  sqlite           : ${dbOk ? `yes, ${dbBytes} bytes, valid header` : existsSync(DB) ? `present but invalid (${dbBytes} bytes)` : 'no'}`,
  `  probe            : ${probeLines.length === 0 ? '(none)' : probeLines.map((l) => l.replace(/^\d+ /, '')).join(' -> ')}`,
];
console.info(summary.join('\n'));
console.info(`  samples          : ${samples.join(' | ')}`);

// Keep the raw evidence, including the shell's own log when it got that far.
if (existsSync(LOG)) {
  copyFileSync(LOG, join(OUT, 'stream.log'));
  console.info('  shell log       :');
  for (const line of readFileSync(LOG, 'utf8').trim().split('\n')) {
    console.info(`      ${line.replace(/^\d+ /, '')}`);
  }
}
if (probeLines.length > 0) {
  copyFileSync(PROBE, join(OUT, 'stream-boot.log'));
}

// A failing run leaves nothing behind by definition, so the verdict is explicit.
const passed = reachedSetup && dbOk;
console.info(`  verdict          : ${passed ? 'PASS' : 'FAIL'}`);
console.info('');

process.exit(passed ? 0 : 1);
