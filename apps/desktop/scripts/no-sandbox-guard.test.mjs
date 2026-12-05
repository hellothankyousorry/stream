/**
 * The product must never disable Chromium's sandbox.
 *
 * `--no-sandbox` makes the app start inside a sandboxed CI/agent context, where
 * Chromium cannot initialise its own sandbox (docs/DESKTOP.md §2.6). It is
 * tempting to add it to the shipped configuration the first time someone runs the
 * app from such a context and sees it fail — which would turn a diagnostic
 * workaround into a silent, permanent weakening of every user's renderer.
 *
 * So the rule is stated as a test rather than a comment:
 *
 *   - the shipped configuration has no browser arguments at all;
 *   - the Rust shell never passes them;
 *   - the smoke test only *reports* the variable, never sets it;
 *   - exactly one script sets it, and that script is the diagnostic probe.
 *
 * This is a source scan, so it stays cheap and catches the change at the moment
 * it is made, rather than at the next release.
 */
import { readdirSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import { DESKTOP_DIR } from './paths.mjs';

const read = (path) => readFileSync(join(DESKTOP_DIR, path), 'utf8');

const SANDBOX_FLAGS = /--no-sandbox|--disable-gpu|--disable-gpu-sandbox/;

function rustSources(dir) {
  return readdirSync(dir, { withFileTypes: true }).flatMap((entry) => {
    const path = join(dir, entry.name);
    if (entry.isDirectory()) return rustSources(path);
    return entry.name.endsWith('.rs') ? [path] : [];
  });
}

describe('the shipped build keeps the chromium sandbox', () => {
  it('declares no browser arguments in tauri.conf.json', () => {
    const config = JSON.parse(read('src-tauri/tauri.conf.json'));
    const text = JSON.stringify(config);
    expect(SANDBOX_FLAGS.test(text), 'tauri.conf.json must not carry sandbox flags').toBe(false);
    // `additionalBrowserArgs` is the supported place to pass them; its presence is
    // the change this test exists to stop.
    expect(text).not.toContain('additionalBrowserArgs');
  });

  it('passes no browser arguments from rust', () => {
    const offenders = rustSources(join(DESKTOP_DIR, 'src-tauri', 'src')).filter((path) => {
      const source = readFileSync(path, 'utf8');
      // Comments may discuss the flag; only a string literal would act on it.
      return /"\s*--(?:no-sandbox|disable-gpu)/.test(source);
    });
    expect(offenders.map((path) => path.split(/[\\/]/).pop())).toEqual([]);
  });

  it('lets the smoke test report the variable without ever setting it', () => {
    const source = read('scripts/smoke.mjs');
    // It reads the variable to warn that a pass was not an ordinary one.
    expect(source).toContain('WEBVIEW2_ADDITIONAL_BROWSER_ARGUMENTS');
    // `env.` prefix so the advice printed in a failure message — which shows
    // `VAR="--no-sandbox"` as an example — is not mistaken for an assignment.
    expect(source).not.toMatch(/env\.WEBVIEW2_ADDITIONAL_BROWSER_ARGUMENTS\s*=/);
  });

  it('keeps the ability to disable the sandbox inside the diagnostic probe only', () => {
    // `sandbox-probe.mjs` exists to run experiments with a chosen argument set,
    // so it is the one place allowed to set the variable.
    const probe = read('scripts/sandbox-probe.mjs');
    expect(probe).toMatch(/env\.WEBVIEW2_ADDITIONAL_BROWSER_ARGUMENTS\s*=/);

    for (const script of ['scripts/paths.mjs', 'icons/generate-icons.mjs']) {
      expect(read(script)).not.toMatch(/WEBVIEW2_ADDITIONAL_BROWSER_ARGUMENTS\s*=/);
    }
  });
});
