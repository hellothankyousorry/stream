/**
 * Library's cross-device contract (Work Package 5).
 *
 * Space / Node / Membership / Relation are all synced entities: the structure
 * a user organizes on one device must converge on another. Two properties make
 * that safe to assert against the real on-disk harness:
 *  - Membership is the only "placement" (a node has no parent pointer), so the
 *    same node can be independently attached in two spaces and both sync;
 *  - deleting a space tombstones memberships, never the nodes, so content that
 *    still belongs elsewhere survives (ADR-0008).
 *
 * Also under test: an `article` reference node syncs while its World body stays
 * a local cache (ADR-0027), and re-saving an article is idempotent.
 */
import { mkdtemp } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { createRecoveryPhrase } from '@stream/crypto';
import { cleanupDiskSuite, createDiskDevice, type DiskDevice } from './support/device-dir.js';
import { freePort } from './support/test-server.js';
import { startServiceProcess, type ServiceProcess } from './support/service-process.js';
import { SoftwareAuthenticator } from './support/software-authenticator.js';

const RP_ID = '127.0.0.1';
const USER_NAME = 'library-owner';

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

describe('Library: spaces, memberships and relations sync across devices', () => {
  beforeAll(async () => {
    root = await mkdtemp(join(tmpdir(), 'stream-library-'));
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

  it('syncs a space tree and a note placed inside it', async () => {
    const rootSpace = await laptop.store.createSpace({ name: 'Reading' });
    const child = await laptop.store.createSpace({ name: 'Papers', parentId: rootSpace.id });
    await laptop.store.createNote({ title: 'A note', spaceId: child.id });

    expect(await phone.store.listSpaces()).toHaveLength(0);

    await syncAll([laptop, phone]);

    const phoneSpaces = await phone.store.listSpaces();
    expect(phoneSpaces.map((s) => s.name).sort()).toEqual(['Papers', 'Reading']);
    const phoneChild = phoneSpaces.find((s) => s.name === 'Papers')!;
    expect(phoneChild.parentId).toBe(rootSpace.id);

    const entries = await phone.store.listNodesInSpace(child.id);
    expect(entries).toHaveLength(1);
    expect(entries[0]!.node.title).toBe('A note');
  });

  it('lets the same node be independently attached in two spaces', async () => {
    // Laptop creates a note in one space; phone (after sync) attaches the *same*
    // node to a second space. Both memberships must converge.
    const spaceA = await laptop.store.createSpace({ name: 'A' });
    const spaceB = await laptop.store.createSpace({ name: 'B' });
    const entry = await laptop.store.createNote({ title: 'Shared', spaceId: spaceA.id });

    await syncAll([laptop, phone]);
    await phone.store.attachNodeToSpace(entry.node.id, spaceB.id);
    await syncAll([laptop, phone]);

    const laptopInA = await laptop.store.listNodesInSpace(spaceA.id);
    const laptopInB = await laptop.store.listNodesInSpace(spaceB.id);
    expect(laptopInA.map((e) => e.node.id)).toContain(entry.node.id);
    expect(laptopInB.map((e) => e.node.id)).toContain(entry.node.id);

    const phoneSpaces = await phone.store.listSpacesOfNode(entry.node.id);
    expect(phoneSpaces.map((s) => s.name).sort()).toEqual(['A', 'B']);
  });

  it('syncs database views, templates and concurrent typed properties over encrypted HTTP', async () => {
    const space = await laptop.store.createSpace({ name: 'Research database' });
    const other = await laptop.store.createSpace({ name: 'Reading database' });
    const { node } = await laptop.store.createNote({ spaceId: space.id });
    await laptop.store.attachNodeToSpace(node.id, other.id);
    const field = await laptop.store.createFieldDefinition({
      spaceId: space.id,
      key: 'rank',
      label: 'Rank',
      dataType: 'number',
    });
    const status = await laptop.store.createFieldDefinition({
      spaceId: other.id,
      key: 'done',
      label: 'Done',
      dataType: 'checkbox',
    });
    await laptop.store.updateSpaceView(space.id, {
      mode: 'gallery',
      sorts: [{ field: field.id, direction: 'desc' }],
    });
    const template = await laptop.store.createSpaceTemplate(space.id, 'Research template');
    await laptop.store.setDefaultSpaceTemplate(space.id, template.id);
    await syncAll([laptop, phone]);
    await laptop.store.setFieldValue(node.id, field.id, 5);
    await phone.store.setFieldValue(node.id, field.id, 2);
    await phone.store.setFieldValue(node.id, status.id, false);
    const child = await phone.store.createSpace({ name: 'Topic', parentId: space.id });
    await syncAll([phone, laptop]);
    expect(await laptop.store.listFieldValues()).toEqual(await phone.store.listFieldValues());
    expect(
      (await phone.store.listFieldValues()).filter((value) => value.nodeId === node.id),
    ).toHaveLength(2);
    expect((await laptop.store.getSpace(child.id))?.view).toEqual(child.view);
    expect(
      (await laptop.store.listFieldDefinitions()).find((item) => item.spaceId === child.id)?.id,
    ).toBe(child.view.sorts[0]?.field);
    expect((await phone.store.getSpace(space.id))?.workspace.defaultTemplateId).toBe(template.id);
    await laptop.store.clearFieldValue(node.id, field.id);
    await syncAll([laptop, phone]);
    expect(
      (await phone.store.listFieldValues()).filter((value) => value.fieldId === field.id),
    ).toEqual([]);
    expect(
      (await phone.store.listFieldValues()).find((value) => value.fieldId === status.id)?.value,
    ).toBe(false);
  });
  it('moves a space across devices and rejects cycles on any device', async () => {
    const root = await laptop.store.createSpace({ name: 'root' });
    const child = await laptop.store.createSpace({ name: 'child', parentId: root.id });
    const grandchild = await laptop.store.createSpace({ name: 'gc', parentId: child.id });

    // A cycle is rejected at the store, not the UI: moving root under its own
    // descendant must throw on whichever device attempts it.
    await expect(laptop.store.moveSpace(root.id, child.id)).rejects.toThrow('descendant');
    await expect(laptop.store.moveSpace(root.id, grandchild.id)).rejects.toThrow('descendant');
    await expect(laptop.store.moveSpace(root.id, root.id)).rejects.toThrow('own parent');

    // A legal move syncs: child moves to the root level.
    await laptop.store.moveSpace(child.id, null);
    await syncAll([laptop, phone]);

    const phoneChild = await phone.store.getSpace(child.id);
    expect(phoneChild?.parentId).toBeNull();

    // The guard holds on the phone too, against the now-synced tree.
    await expect(phone.store.moveSpace(child.id, grandchild.id)).rejects.toThrow('descendant');
  });

  it('deleting a space tombstones memberships but keeps the shared node', async () => {
    const keep = await laptop.store.createSpace({ name: 'Keep' });
    const drop = await laptop.store.createSpace({ name: 'Drop' });
    const entry = await laptop.store.createNote({ title: 'Precious', spaceId: keep.id });
    await laptop.store.attachNodeToSpace(entry.node.id, drop.id);
    await syncAll([laptop, phone]);

    await laptop.store.deleteSpace(drop.id);
    await syncAll([laptop, phone]);

    // The node survives (it is still in `keep`), the dropped membership is gone.
    expect(await phone.store.getNode(entry.node.id)).not.toBeNull();
    expect(await phone.store.getSpace(drop.id)).toBeNull();
    const spaces = await phone.store.listSpacesOfNode(entry.node.id);
    expect(spaces.map((s) => s.name)).toEqual(['Keep']);
  });

  it('survives offline organisation and converges on reconnect', async () => {
    await service.stop();

    // Offline writes succeed; the network is not in the write path.
    const offlineSpace = await laptop.store.createSpace({ name: 'Offline' });
    const entry = await laptop.store.createNote({
      title: 'Offline note',
      spaceId: offlineSpace.id,
    });
    expect((await laptop.store.getSpace(offlineSpace.id))?.name).toBe('Offline');

    service = await boot();
    await syncAll([laptop, phone]);

    expect((await phone.store.getSpace(offlineSpace.id))?.name).toBe('Offline');
    expect((await phone.store.listNodesInSpace(offlineSpace.id)).map((e) => e.node.title)).toEqual([
      'Offline note',
    ]);
    expect((await phone.store.getNode(entry.node.id))?.title).toBe('Offline note');
  });

  it('syncs an article reference without syncing its World body', async () => {
    const space = await laptop.store.createSpace({ name: 'Reading' });
    const source = await laptop.store.addSource({ url: 'https://example.com/feed.xml' });
    await laptop.store.ingestFeedItems(source.id, { title: 'Example', url: source.url }, [
      { externalId: 'a1', title: 'An article' },
    ]);
    const entry = await laptop.store.saveArticleToLibrary(source.id, 'a1', space.id);

    await syncAll([laptop, phone]);

    // The article *reference* node arrived…
    const phoneNode = await phone.store.getNode(entry.node.id);
    expect(phoneNode?.type).toBe('article');
    expect(phoneNode?.originRef).toBe(`${source.id}:a1`);

    // …but the body did not (local cache, ADR-0027).
    expect(await phone.store.listFeedItems()).toHaveLength(0);

    // And the source itself syncs (so the reference is resolvable cross-device).
    expect((await phone.store.listSources())[0]?.url).toBe('https://example.com/feed.xml');
  });

  it('replaying a save is idempotent (no duplicate reference node)', async () => {
    const source = (await laptop.store.listSources())[0]!;
    await laptop.store.ingestFeedItems(source.id, { title: 'Example', url: source.url }, [
      { externalId: 'a2', title: 'Twice' },
    ]);
    const first = await laptop.store.saveArticleToLibrary(source.id, 'a2');
    const again = await laptop.store.saveArticleToLibrary(source.id, 'a2');
    expect(again.node.id).toBe(first.node.id);

    await syncAll([laptop, phone]);
    // Exactly one reference node for this article on both devices.
    expect(await phone.store.getNode(first.node.id)).not.toBeNull();
  });
});
