/**
 * What the Windows installer has to be, written as checks a machine can run.
 *
 * The reason this exists rather than a paragraph in the docs: every one of these
 * properties is invisible until someone installs the app on a machine that is
 * not ours. A `perMachine` install silently requires an administrator, a `skip`
 * WebView2 mode silently produces an app that will not start on a fresh Windows
 * install, and a browser switch that leaks into the shipped config silently
 * disables the sandbox for every user. None of those show up in a screenshot.
 *
 * Pure functions over a parsed config object, so a test can feed in a mutated
 * copy and assert the exact finding that comes back. `readConfig` is the only
 * part that touches the disk.
 */
import { existsSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { DESKTOP_DIR } from './paths.mjs';

export const CONFIG_PATH = join(DESKTOP_DIR, 'src-tauri', 'tauri.conf.json');

/**
 * The identifier decides three things that outlive any single build: the app data
 * directory (`%APPDATA%\<identifier>`), the WebView2 profile directory
 * (`%LOCALAPPDATA%\<identifier>`), and the NSIS bundle id used by the uninstaller
 * when it is asked to delete app data. Changing it is a data migration, not a
 * rename, so a build that silently changes it must fail here.
 */
export const EXPECTED_IDENTIFIER = 'app.stream.desktop';

/**
 * Browser switches that must never be baked into the product.
 *
 * This is not a style rule. `--no-sandbox` was necessary to get the app to start
 * inside this machine's automation sandbox (docs/DESKTOP.md §2.6), and the whole
 * point of that investigation was to keep the workaround out of the shipped
 * configuration. The others are debugging affordances that widen the attack
 * surface (remote debugging opens a port, single-process collapses Chromium's
 * process isolation).
 */
export const FORBIDDEN_FLAGS = [
  { flag: '--no-sandbox', why: 'disables the Chromium sandbox' },
  { flag: '--disable-gpu-sandbox', why: 'disables the GPU process sandbox' },
  { flag: '--single-process', why: 'collapses Chromium process isolation' },
  { flag: '--remote-debugging-port', why: 'opens a debugging port' },
  { flag: 'ignore-certificate-errors', why: 'accepts invalid TLS certificates' },
];

const WEBVIEW_MODES = ['skip', 'downloadBootstrapper', 'embedBootstrapper', 'offlineInstaller'];
const SEMVER = /^\d+\.\d+\.\d+(?:[-+][0-9A-Za-z.-]+)?$/;

export function readConfig(path = CONFIG_PATH) {
  return JSON.parse(readFileSync(path, 'utf8'));
}

/** Every string anywhere in the config, for flag scanning that cannot be fooled by nesting. */
function allStrings(value, out = []) {
  if (typeof value === 'string') out.push(value);
  else if (Array.isArray(value)) value.forEach((item) => allStrings(item, out));
  else if (value && typeof value === 'object')
    Object.values(value).forEach((v) => allStrings(v, out));
  return out;
}

/** The forbidden switches that appear anywhere in this config. */
export function findForbiddenFlags(config) {
  const text = allStrings(config).join('\n');
  return FORBIDDEN_FLAGS.filter((entry) => text.includes(entry.flag));
}

/**
 * Validate one config object.
 *
 * Returns `{ ok, findings }` where every finding carries `level`, a stable `code`
 * and a sentence explaining the consequence — the code is for the test, the
 * sentence is for whoever reads the failure at 2am.
 */
export function validateBundleConfig(
  config,
  { fileExists = existsSync, baseDir = join(DESKTOP_DIR, 'src-tauri') } = {},
) {
  const findings = [];
  const error = (code, message) => findings.push({ level: 'error', code, message });
  const warn = (code, message) => findings.push({ level: 'warn', code, message });

  const bundle = config.bundle ?? {};
  const windows = bundle.windows ?? {};
  const nsis = windows.nsis ?? {};

  if (bundle.active !== true) {
    error('bundle-inactive', 'bundle.active is not true, so no installer is produced at all.');
  }

  const targets = Array.isArray(bundle.targets) ? bundle.targets : [];
  if (!targets.includes('nsis')) {
    error(
      'nsis-target-missing',
      `bundle.targets does not include "nsis" (got ${JSON.stringify(bundle.targets)}).`,
    );
  }

  if (!config.productName) {
    error(
      'product-name-missing',
      'productName is empty; it becomes the install folder, shortcut and ARP name.',
    );
  } else if (/[\\/]/.test(config.productName)) {
    error(
      'product-name-invalid',
      'productName contains a path separator, which would escape the install directory.',
    );
  }

  if (!SEMVER.test(config.version ?? '')) {
    error('version-invalid', `version ${JSON.stringify(config.version)} is not a semver string.`);
  }

  if (config.identifier !== EXPECTED_IDENTIFIER) {
    error(
      'identifier-changed',
      `identifier is ${JSON.stringify(config.identifier)} but the shipped data layout is ${EXPECTED_IDENTIFIER}. ` +
        'Changing it moves every user data directory and orphans their keychain entry.',
    );
  }

  // Per-user install: no administrator prompt, install directory under
  // %LOCALAPPDATA%. `perMachine` would require elevation and `both` would add a
  // mode page whose default depends on how the installer was started.
  if (nsis.installMode !== 'currentUser') {
    error(
      'install-mode-not-per-user',
      `bundle.windows.nsis.installMode is ${JSON.stringify(nsis.installMode)}; ` +
        'the supported configuration is "currentUser" so an ordinary user can install without elevation.',
    );
  }

  // Downgrades are allowed by Tauri's default (`allowDowngrades: true`), and the
  // database migrations are forward-only: `migrate()` skips everything whose
  // version is `<= user_version`, so an older build opening a newer database
  // silently runs against a schema it does not know. Making the installer refuse
  // is cheaper than making every reader defensive.
  if (windows.allowDowngrades !== false) {
    error(
      'downgrades-allowed',
      `bundle.windows.allowDowngrades is ${JSON.stringify(windows.allowDowngrades)}; ` +
        'set it to false so an older installer cannot replace a newer one over a forward-only schema.',
    );
  }

  const webviewMode = windows.webviewInstallMode?.type;
  if (!WEBVIEW_MODES.includes(webviewMode)) {
    error(
      'webview-mode-unknown',
      `webviewInstallMode.type ${JSON.stringify(webviewMode)} is not one of ${WEBVIEW_MODES.join(', ')}.`,
    );
  } else if (webviewMode === 'skip') {
    error(
      'webview-mode-skip',
      'webviewInstallMode "skip" assumes the WebView2 runtime is present; on a clean machine the app installs and then will not start.',
    );
  }

  const icons = Array.isArray(bundle.icon) ? bundle.icon : [];
  const ico = icons.find((icon) => String(icon).toLowerCase().endsWith('.ico'));
  if (!ico) {
    error(
      'icon-missing-ico',
      'bundle.icon has no .ico entry; NSIS and the executable resource both need one.',
    );
  }
  for (const icon of icons) {
    if (!fileExists(join(baseDir, icon))) {
      error(
        'icon-file-missing',
        `bundle.icon lists ${icon} but ${join(baseDir, icon)} does not exist.`,
      );
    }
  }

  for (const key of ['installerIcon', 'uninstallerIcon']) {
    const value = nsis[key];
    if (value !== undefined && !fileExists(join(baseDir, value))) {
      error(
        'nsis-icon-missing',
        `bundle.windows.nsis.${key} points at ${value}, which does not exist.`,
      );
    }
  }

  const forbidden = findForbiddenFlags(config);
  for (const entry of forbidden) {
    error('forbidden-browser-flag', `${entry.flag} appears in tauri.conf.json (${entry.why}).`);
  }
  for (const [index, window] of (config.app?.windows ?? []).entries()) {
    if (window.additionalBrowserArgs !== undefined) {
      error(
        'additional-browser-args',
        `app.windows[${index}].additionalBrowserArgs is set; WebView2 switches belong in a test harness, never in the shipped config.`,
      );
    }
  }

  if (!bundle.publisher) {
    warn(
      'publisher-missing',
      'bundle.publisher is unset, so Add/Remove Programs shows no publisher.',
    );
  }
  if (!bundle.copyright) {
    warn(
      'copyright-missing',
      'bundle.copyright is unset, so the executable carries no copyright line.',
    );
  }

  return {
    ok: !findings.some((finding) => finding.level === 'error'),
    findings,
  };
}
