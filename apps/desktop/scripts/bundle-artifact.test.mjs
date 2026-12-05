/**
 * Tests for the installer-artifact checks.
 *
 * The failure these exist for is subtle: `tauri build --no-bundle` produces an
 * executable at almost exactly the path a human would look for, and every size
 * and existence check passes. What is missing is the NSIS archive. So the tests
 * build fixtures for both cases — a PE with an NSIS archive, and a PE without one
 * — and require the difference to be reported.
 */
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterAll, describe, expect, it } from 'vitest';
import {
  inspectorFor,
  installerFileName,
  installerPath,
  inspectInstaller,
} from './bundle-artifact.mjs';

const dir = mkdtempSync(join(tmpdir(), 'stream-bundle-'));
afterAll(() => rmSync(dir, { recursive: true, force: true }));

/** A file that looks like a Windows executable, with or without the archive. */
function fixture(name, { bytes = 2_000_000, nsis = true } = {}) {
  const path = join(dir, name);
  const head = Buffer.alloc(bytes, 0x00);
  head.write('MZ', 0, 'latin1');
  if (nsis) head.write('NullsoftInst', 1024, 'latin1');
  writeFileSync(path, head);
  return path;
}

describe('installer naming', () => {
  it('matches tauri-bundler: {product}_{version}_{arch}-setup.exe', () => {
    expect(installerFileName({ productName: 'Stream', version: '0.1.0' })).toBe(
      'Stream_0.1.0_x64-setup.exe',
    );
  });

  it('places the installer under bundle/nsis in the release directory', () => {
    const path = installerPath({
      releaseDir: 'target/release',
      productName: 'Stream',
      version: '0.1.0',
    });
    expect(path.replaceAll('\\', '/')).toBe(
      'target/release/bundle/nsis/Stream_0.1.0_x64-setup.exe',
    );
  });
});

describe('inspectInstaller', () => {
  it('accepts a PE file carrying the NSIS archive marker', () => {
    const result = inspectInstaller(fixture('installer.exe'));
    expect(result.ok).toBe(true);
    expect(result.facts.hasNsisArchive).toBe(true);
  });

  it('rejects a plain executable, which is what --no-bundle produces', () => {
    const result = inspectInstaller(fixture('bare.exe', { nsis: false }));
    expect(result.ok).toBe(false);
    expect(result.problems.join(' ')).toMatch(/NSIS installer/);
  });

  it('rejects a file that is not a Windows executable', () => {
    const path = join(dir, 'not-pe.exe');
    writeFileSync(path, Buffer.from('<html>proxy error</html>'));
    const result = inspectInstaller(path);
    expect(result.ok).toBe(false);
    expect(result.problems.join(' ')).toMatch(/MZ/);
  });

  it('rejects a truncated artifact', () => {
    const result = inspectInstaller(fixture('small.exe', { bytes: 4096 }));
    expect(result.ok).toBe(false);
    expect(result.problems.join(' ')).toMatch(/too small/);
  });

  it('reports a missing artifact without throwing', () => {
    const result = inspectInstaller(join(dir, 'absent.exe'));
    expect(result.ok).toBe(false);
    expect(result.problems[0]).toMatch(/no installer at/);
  });
});

describe('inspectorFor', () => {
  it('derives the path from release directory, product and version', () => {
    const inspect = inspectorFor({ releaseDir: dir, productName: 'Stream', version: '0.1.0' });
    const result = inspect();
    expect(result.ok).toBe(false);
    expect(result.problems[0]).toContain('Stream_0.1.0_x64-setup.exe');
  });
});
