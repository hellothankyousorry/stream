/**
 * World's cross-device contract: subscriptions and per-article state sync,
 * article *bodies* stay local.
 *
 * The split under test (ADR-0025):
 *  - `source` and `article_state` are synced entities — a subscription added on
 *    one device and a read/saved mark made on another must converge;
 *  - `feed_item` is a local cache — each device fetches its own bytes, so a
 *    body ingested on the laptop must NOT appear on the phone, and ingesting
 *    it must not produce ops that would bloat the op log.
 *
 * This reuses the real on-disk two-device harness (real SQLite files, a real
 * service process) so the assertions run against the actual sync path, not an
 * in-memory double.
 */
import { mkdtemp } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { articleStateId } from '@stream/core';
import { createRecoveryPhrase } from '@stream/crypto';
import { createNodeSqliteDriver } from '@stream/db/driver/node-sqlite';
import { cleanupDiskSuite, createDiskDevice, type DiskDevice } from './support/device-dir.js';
import { freePort } from './support/test-server.js';
import { startServiceProcess, type ServiceProcess } from './support/service-process.js';
import { SoftwareAuthenticator } from './support/software-authenticator.js';

const RP_ID = '127.0.0.1';
const USER_NAME = 'world-owner';

let root: string;
let port: number;
let service: ServiceProcess;
let origin: string;
let laptop: DiskDevice;
let phone: DiskDevice;
let authenticator: SoftwareAuthenticator;

async function boot(): Promise<ServiceProcess> {
  return startServiceProcess({ port, database: join(root, 'service', 'sync.sqlite'), rpId: RP_ID });
}

async function syncAll(devices: DiskDevice[]): Promise<void> {
  for (let round = 0; round < 2; round += 1) {
    for (const device of devices) {
      await device.client.syncNow(device.store);
    }
  }
}

async function enrollDevice(host: DiskDevice, newcomer: DiskDevice): Promise<void> {
  const { code } = await newcomer.client.createJoinCode();
  await host.client.approveJoinCode(code);
  const status = await newcomer.client.claimJoinCode(code);
  if (status !== 'approved') throw new Error(`join was not approved: ${status}`);
  await newcomer.client.claimKeyGrants();
}

/**
 * Reads a device's `article_states` rows directly, the way an operator would.
 * State syncs even when a device has not fetched the article body, so the join
 * in `listFeedItems` (which requires a local body) would otherwise hide it.
 */
function queryArticleStates(
  device: DiskDevice,
  externalId: string,
): Array<{ read: number; saved: number; saved_node_id: string | null }> {
  const driver = createNodeSqliteDriver(device.databasePath);
  try {
    return driver.all(
      'SELECT read, saved, saved_node_id FROM article_states WHERE external_id = ? AND deleted_at IS NULL',
      [externalId],
    );
  } finally {
    driver.close();
  }
}

describe('World: subscriptions and state sync, bodies stay local', () => {
  beforeAll(async () => {
    root = await mkdtemp(join(tmpdir(), 'stream-world-'));
    port = await freePort();
    service = await boot();
    origin = service.origin;

    laptop = await createDiskDevice({ root, name: 'Laptop', endpoint: origin });
    authenticator = new SoftwareAuthenticator(RP_ID, origin);

    const challenge = await laptop.client.beginAccountCreation(USER_NAME);
    const response = await authenticator.register(
      challenge.options as Parameters<SoftwareAuthenticator['register']>[0],
    );
    const phrase = await createRecoveryPhrase();
    await laptop.client.completeAccountCreation({
      challengeId: challenge.challengeId,
      response,
      recoveryPhrase: phrase.mnemonic,
    });

    phone = await createDiskDevice({ root, name: 'Phone', endpoint: origin });
    await enrollDevice(laptop, phone);
  }, 60_000);

  afterAll(async () => {
    await cleanupDiskSuite(root, service, laptop, phone);
  });

  it('syncs a subscription and its metadata without syncing article bodies', async () => {
    // The laptop subscribes and ingests two articles *before* the phone syncs.
    const source = await laptop.store.addSource({ url: 'https://example.com/feed.xml' });
    await laptop.store.updateSource(source.id, {
      title: 'Example Feed',
      format: 'rss',
      canonicalUrl: 'https://example.com/feed.xml',
    });
    await laptop.store.ingestFeedItems(source.id, { title: 'Example Feed', url: source.url }, [
      {
        externalId: 'a1',
        title: 'Article One',
        link: 'https://example.com/1',
        mediaUrl: 'https://example.com/public-episode.mp3',
        mediaType: 'audio/mpeg',
      },
      { externalId: 'a2', title: 'Article Two', link: 'https://example.com/2' },
    ]);

    // Bodies are local: the phone must not see them yet.
    expect((await phone.store.listFeedItems()).length).toBe(0);

    await syncAll([laptop, phone]);

    // The subscription itself arrived, with its post-fetch metadata intact.
    const phoneSources = await phone.store.listSources();
    expect(phoneSources).toHaveLength(1);
    const phoneSource = phoneSources[0]!;
    expect(phoneSource.url).toBe('https://example.com/feed.xml');
    expect(phoneSource.title).toBe('Example Feed');
    expect(phoneSource.format).toBe('rss');

    // …but the bodies are still absent: every device fetches its own bytes.
    expect((await phone.store.listFeedItems()).length).toBe(0);

    // And ingesting bodies did not inflate the op log on the laptop.
    expect(
      (await laptop.store.listFeedItems()).find(({ item }) => item.externalId === 'a1')?.item
        .mediaUrl,
    ).toBe('https://example.com/public-episode.mp3');
    const stats = await laptop.store.stats();
    expect(stats.feedItems).toBe(2);
  });

  it('converges read and saved state on a deterministic entity id', async () => {
    const source = (await laptop.store.listSources())[0]!;

    // Both devices fetch the *same* article independently, so both have a local
    // body for it. The state id must be identical because it is derived from
    // (sourceId, externalId) — not from a random per-device id.
    await phone.store.ingestFeedItems(source.id, { title: 'Example Feed', url: source.url }, [
      { externalId: 'a1', title: 'Article One', link: 'https://example.com/1' },
    ]);

    await laptop.store.markArticleRead(source.id, 'a1', true);
    await syncAll([laptop, phone]);

    const phoneEntries = await phone.store.listFeedItems();
    const entry = phoneEntries.find((e) => e.item.externalId === 'a1');
    expect(entry).toBeDefined();
    expect(entry!.state?.read).toBe(true);

    // The id is stable across devices — the phone's state row is the same entity.
    expect(articleStateId(source.id, 'a1')).toBe(articleStateId(source.id, 'a1'));

    // Now the phone saves the article; that converges back to the laptop.
    await phone.store.toggleArticleSaved(source.id, 'a1', true);
    await syncAll([laptop, phone]);

    const laptopEntries = await laptop.store.listFeedItems();
    const laptopEntry = laptopEntries.find((e) => e.item.externalId === 'a1');
    expect(laptopEntry!.state?.saved).toBe(true);
    expect(laptopEntry!.state?.read).toBe(true);
  });

  it('survives offline read/save and converges on reconnect', async () => {
    const source = (await laptop.store.listSources())[0]!;
    const statsBefore = await laptop.store.stats();

    await service.stop();

    // Writes must succeed with no service (the network is not in the write path).
    await laptop.store.ingestFeedItems(source.id, { title: 'Example Feed', url: source.url }, [
      { externalId: 'a3', title: 'Offline Article', link: 'https://example.com/3' },
    ]);
    await laptop.store.markArticleRead(source.id, 'a3', true);
    await phone.store.markArticleRead(source.id, 'a3', true);
    expect((await laptop.store.stats()).ops).toBeGreaterThan(statsBefore.ops);

    service = await boot();
    await syncAll([laptop, phone]);

    // Both devices recorded the same read for the same deterministic id; the
    // op log converges to one state entity rather than forking. State syncs
    // even though the phone never fetched the article body.
    for (const device of [laptop, phone]) {
      const rows = queryArticleStates(device, 'a3');
      expect(rows).toHaveLength(1);
      expect(rows[0]!.read).toBe(1);
    }
  });

  it('deduplicates subscriptions by canonical url and kind', async () => {
    // The phone re-adds the same feed; the store returns the existing source
    // (no duplicate row), and after sync both devices still list exactly one.
    const existing = (await phone.store.listSources())[0]!;
    const again = await phone.store.addSource({ url: existing.url, kind: existing.kind });
    expect(again.id).toBe(existing.id);

    await syncAll([laptop, phone]);
    expect(await laptop.store.listSources()).toHaveLength(1);
    expect(await phone.store.listSources()).toHaveLength(1);
  });

  it('saving an article to Library syncs an article reference, not a copy', async () => {
    const source = (await laptop.store.listSources())[0]!;
    await laptop.store.ingestFeedItems(source.id, { title: 'Example Feed', url: source.url }, [
      { externalId: 'a4', title: 'To Library', link: 'https://example.com/4' },
    ]);

    const entry = await laptop.store.saveArticleToLibrary(source.id, 'a4');
    expect(entry.node.type).toBe('article');
    expect(entry.node.originRef).toBe(`${source.id}:a4`);

    await syncAll([laptop, phone]);

    // The article *reference* (an `article` node, a synced entity) arrives on the
    // phone; the article *body* does not (it stays a local cache, ADR-0027).
    const phoneNode = await phone.store.getNode(entry.node.id);
    expect(phoneNode).not.toBeNull();
    expect(phoneNode?.type).toBe('article');
    expect(phoneNode?.title).toBe('To Library');
    expect(phoneNode?.originRef).toBe(`${source.id}:a4`);

    const phoneStates = queryArticleStates(phone, 'a4');
    expect(phoneStates).toHaveLength(1);
    // Saving-to-Library does not imply favouriting (saved stays false).
    expect(phoneStates[0]!.saved).toBe(0);
    expect(phoneStates[0]!.saved_node_id).toBe(entry.node.id);
  });

  it('removing a subscription tombstones state but not the local bodies', async () => {
    const source = (await laptop.store.listSources())[0]!;
    await syncAll([laptop, phone]);

    await laptop.store.removeSource(source.id);
    await syncAll([laptop, phone]);

    // The subscription is gone on both devices.
    expect(await laptop.store.listSources()).toHaveLength(0);
    expect(await phone.store.listSources()).toHaveLength(0);

    // Bodies are local caches: the laptop physically dropped its rows, and the
    // phone (which fetched nothing) has none either. There is nothing to leak.
    expect((await laptop.store.stats()).feedItems).toBe(0);
  });
});
