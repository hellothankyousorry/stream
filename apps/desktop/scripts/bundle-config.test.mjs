/**
 * Tests for the installer-configuration checks.
 *
 * Each test mutates one property of a config that is known to be valid, and the
 * assertion is on the specific finding code that comes back. That way a check
 * that stops working is visible as a named failure rather than as "the installer
 * behaved oddly on somebody else's machine".
 */
import { describe, expect, it } from 'vitest';
import {
  CONFIG_PATH,
  EXPECTED_IDENTIFIER,
  readConfig,
  validateBundleConfig,
} from './bundle-config.mjs';

/** A config that passes everything, so each test can break exactly one thing. */
function validConfig() {
  return {
    productName: 'Stream',
    version: '0.1.0',
    identifier: EXPECTED_IDENTIFIER,
    app: {
      windows: [{ label: 'main', title: 'Stream' }],
      security: { csp: "default-src 'self'" },
    },
    bundle: {
      active: true,
      targets: ['nsis'],
      publisher: 'Stream',
      copyright: 'Copyright © 2026 Stream contributors',
      icon: ['icons/32x32.png', 'icons/icon.ico'],
      windows: {
        webviewInstallMode: { type: 'downloadBootstrapper', silent: true },
        allowDowngrades: false,
        nsis: {
          installMode: 'currentUser',
          languages: ['SimpChinese', 'English'],
          installerIcon: 'icons/icon.ico',
          uninstallerIcon: 'icons/icon.ico',
        },
      },
    },
  };
}

const codes = (result) => result.findings.map((finding) => finding.code);

describe('validateBundleConfig', () => {
  it('accepts the config that is actually shipped', () => {
    const result = validateBundleConfig(readConfig(CONFIG_PATH));
    expect(result.findings.filter((finding) => finding.level === 'error')).toEqual([]);
    expect(result.ok).toBe(true);
  });

  it('rejects a per-machine install, which would require an administrator', () => {
    const config = validConfig();
    config.bundle.windows.nsis.installMode = 'perMachine';
    expect(codes(validateBundleConfig(config))).toContain('install-mode-not-per-user');
  });

  it('rejects a missing nsis block instead of assuming a default', () => {
    const config = validConfig();
    delete config.bundle.windows.nsis;
    expect(codes(validateBundleConfig(config))).toContain('install-mode-not-per-user');
  });

  it('rejects a copied exe rather than an installer (no nsis target)', () => {
    const config = validConfig();
    config.bundle.targets = [];
    expect(codes(validateBundleConfig(config))).toContain('nsis-target-missing');
  });

  it('rejects a sandbox switch passed through window arguments', () => {
    const config = validConfig();
    config.app.windows[0].additionalBrowserArgs = '--no-sandbox';
    const result = codes(validateBundleConfig(config));
    expect(result).toContain('additional-browser-args');
    expect(result).toContain('forbidden-browser-flag');
  });

  it('rejects a sandbox switch hidden anywhere in the config, not just the known field', () => {
    const config = validConfig();
    config.bundle.windows.webviewInstallMode.args = '--disable-gpu-sandbox';
    expect(codes(validateBundleConfig(config))).toContain('forbidden-browser-flag');
  });

  it('rejects the skip mode, which installs an app that cannot start', () => {
    const config = validConfig();
    config.bundle.windows.webviewInstallMode = { type: 'skip' };
    expect(codes(validateBundleConfig(config))).toContain('webview-mode-skip');
  });

  it('rejects the default downgrade-permitted setting over a forward-only schema', () => {
    const config = validConfig();
    delete config.bundle.windows.allowDowngrades;
    expect(codes(validateBundleConfig(config))).toContain('downgrades-allowed');
  });

  it('rejects a changed identifier, because it moves every user data directory', () => {
    const config = validConfig();
    config.identifier = 'app.stream.next';
    expect(codes(validateBundleConfig(config))).toContain('identifier-changed');
  });

  it('rejects a version that is not semver', () => {
    const config = validConfig();
    config.version = '0.1';
    expect(codes(validateBundleConfig(config))).toContain('version-invalid');
  });

  it('rejects an icon list whose files are missing', () => {
    const result = validateBundleConfig(validConfig(), { fileExists: () => false });
    expect(codes(result)).toContain('icon-file-missing');
  });

  it('requires an .ico among the icons', () => {
    const config = validConfig();
    config.bundle.icon = ['icons/32x32.png'];
    expect(codes(validateBundleConfig(config, { fileExists: () => true }))).toContain(
      'icon-missing-ico',
    );
  });

  it('rejects a product name containing a path separator', () => {
    const config = validConfig();
    config.productName = '../Stream';
    expect(codes(validateBundleConfig(config))).toContain('product-name-invalid');
  });

  it('treats a missing publisher as a warning, not a failure', () => {
    const config = validConfig();
    delete config.bundle.publisher;
    const result = validateBundleConfig(config);
    expect(result.ok).toBe(true);
    expect(codes(result)).toContain('publisher-missing');
  });
});
