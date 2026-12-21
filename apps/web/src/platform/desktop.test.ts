/**
 * What the desktop platform actually sends over IPC.
 *
 * This layer is thin, which is exactly why it went wrong silently: the Rust side
 * takes base64 under the argument name `data`, while this file used to send a
 * JSON number array under `bytes`. Nothing type-checks across the IPC boundary,
 * so the mismatch would only surface as a failed `invoke` the first time a real
 * window saved a database — and in the environment where this was written no
 * window ever got that far.
 *
 * So the test asserts the wire shape, not the implementation: the command name
 * and argument names the Rust side declares. `ipc-contract.test.ts` checks the
 * other half by reading `commands.rs`.
 */
import { beforeEach, describe, expect, it, vi } from 'vitest';

const { invoke, createDriver } = vi.hoisted(() => ({
  // Typed rather than bare `vi.fn()` so the assertions below are checked against
  // a real signature instead of `any`.
  invoke: vi.fn<(command: string, args?: Record<string, unknown>) => Promise<unknown>>(),
  createDriver: vi.fn(async (_options: { data?: Uint8Array }) => ({
    export: () => new Uint8Array([1]),
  })),
}));

vi.mock('@tauri-apps/api/core', () => ({ invoke }));
// The WASM driver needs a browser (or a bundle of WASM) to construct; the point
// here is what we hand it, not that it runs.
vi.mock('@stream/db/driver/sqljs', () => ({ createSqlJsDriver: createDriver }));

const { createDesktopPlatform } = await import('./desktop');
const { KeychainError } = await import('@stream/identity');

const platform = createDesktopPlatform();

beforeEach(() => {
  invoke.mockReset();
  createDriver.mockClear();
});

describe('database over ipc', () => {
  it('asks for the database and decodes the base64 it gets back', async () => {
    // "AQID" is base64 for 0x01 0x02 0x03.
    invoke.mockResolvedValueOnce('AQID');

    await platform.database.open();

    expect(invoke).toHaveBeenCalledWith('db_load');
    const handed = createDriver.mock.calls[0]?.[0];
    expect(handed, 'the driver must be constructed').toBeDefined();
    expect(Array.from(handed?.data ?? [])).toEqual([1, 2, 3]);
  });

  it('opens an empty database on first launch', async () => {
    invoke.mockResolvedValueOnce(null);

    await platform.database.open();

    const handed = createDriver.mock.calls[0]?.[0] as { data?: Uint8Array };
    expect(handed.data).toBeUndefined();
  });

  it('saves under the argument name the rust command declares', async () => {
    await platform.database.persist({
      export: () => new Uint8Array([0x01, 0x02, 0x03]),
    } as never);

    // `data`, base64 — not `bytes`, not a number array.
    expect(invoke).toHaveBeenCalledWith('db_save', { data: 'AQID' });
  });

  it('encodes a database larger than one fromCharCode batch', async () => {
    // 100k bytes overflows `String.fromCharCode(...bytes)`, the natural but
    // broken way to do this.
    const big = new Uint8Array(100_000).fill(7);
    await platform.database.persist({ export: () => big } as never);

    const [, args] = invoke.mock.calls[0] as [string, { data: string }];
    expect(typeof args.data).toBe('string');
    // 100k bytes -> 133336 base64 characters, no truncation.
    expect(args.data).toHaveLength(Math.ceil(100_000 / 3) * 4);
    expect(atob(args.data)[0]).toBe('\u0007');
  });

  it('passes a backup through the same encoding', async () => {
    // `saveBackup` resolves the data directory first, so the mock has to answer
    // per command rather than by call order.
    invoke.mockImplementation((command: string) =>
      Promise.resolve(command === 'data_dir' ? 'C:\\data' : '/somewhere/backup.sqlite'),
    );

    const saved = await platform.saveBackup(new Uint8Array([0x01, 0x02, 0x03]), 'backup.sqlite');

    expect(saved).toBe('/somewhere/backup.sqlite');
    expect(invoke).toHaveBeenCalledWith('save_backup', {
      suggestedName: 'backup.sqlite',
      data: 'AQID',
    });
  });
});

describe('feed over ipc', () => {
  it('decodes UTF-8 feed bytes, including Chinese characters', async () => {
    const xml = '<rss><channel><title>中文订阅</title></channel></rss>';
    invoke.mockResolvedValueOnce({
      body: Buffer.from(xml).toString('base64'),
      status: 200,
      final_url: 'https://example.com/rss',
      etag: null,
      last_modified: null,
      content_type: 'application/rss+xml; charset=utf-8',
    });
    const feed = await platform.feedFetcher.fetch('https://example.com/rss');
    expect(feed.body).toBe(xml);
    expect(invoke).toHaveBeenCalledWith('fetch_feed', { url: 'https://example.com/rss' });
  });
});

describe('keychain over ipc', () => {
  it('uses the command names and the `name`/`secret` arguments', async () => {
    const vault = await platform.createVault();
    invoke.mockImplementation((command: string) =>
      Promise.resolve(command === 'keychain_get' ? null : undefined),
    );

    await vault.load('device-identity');
    await vault.save('device-identity', 'ciphertext');
    await vault.remove('device-identity');

    expect(invoke.mock.calls.map((call) => call[0])).toEqual([
      'keychain_get',
      'keychain_set',
      'keychain_delete',
    ]);

    // The namespace matters: credential names are global to the user, so an
    // unprefixed `device-identity` would collide with any other app using the
    // same obvious name.
    const name = 'stream.desktop.device-identity';
    expect(invoke).toHaveBeenCalledWith('keychain_get', { name });
    expect(invoke).toHaveBeenCalledWith('keychain_set', { name, secret: 'ciphertext' });
    expect(invoke).toHaveBeenCalledWith('keychain_delete', { name });
  });

  it('keeps a keychain failure typed instead of reporting "no key"', async () => {
    // The distinction the whole design rests on: a broken keychain must not look
    // like a device that has never been set up, or the app mints a new identity
    // and the user's history appears to vanish.
    invoke.mockRejectedValueOnce({ code: 'foreign-profile', message: '来自另一个用户配置' });

    const vault = await platform.createVault();
    const error = await vault.load('device-identity').catch((caught: unknown) => caught);

    expect(error).toBeInstanceOf(KeychainError);
    expect((error as InstanceType<typeof KeychainError>).code).toBe('foreign-profile');
  });

  it('maps an unknown failure code to "unavailable" rather than guessing', async () => {
    invoke.mockRejectedValueOnce(new Error('something the Rust side did not classify'));

    const vault = await platform.createVault();
    const error = await vault.load('device-identity').catch((caught: unknown) => caught);

    expect((error as InstanceType<typeof KeychainError>).code).toBe('unavailable');
  });
});
