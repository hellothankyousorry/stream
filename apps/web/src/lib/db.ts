import { SqlStore, type SqlDriver } from '@stream/db';
import { newId } from '@stream/core';
import { resolvePlatform } from '../platform';
import { settleRestore } from './backup';
import { indexedDbGuard, persistUnlessFrozen } from './restore-guard';
import { getSyncController } from './sync';

const DEVICE_KEY = 'stream.deviceId';

export interface AppDatabase {
  store: SqlStore;
  isFirstRun: boolean;
  persist: () => Promise<void>;
}

/**
 * Fallback device id for the case where the sync identity cannot be created.
 *
 * Kept in localStorage rather than in the database on purpose: it has to be
 * readable before the database exists.
 */
function legacyDeviceId(): string {
  const existing = localStorage.getItem(DEVICE_KEY);
  if (existing) return existing;
  const id = newId();
  localStorage.setItem(DEVICE_KEY, id);
  return id;
}

let boot: Promise<AppDatabase> | null = null;

/**
 * Boots the local database.
 *
 * Where the bytes actually live is the platform's business: a browser reloads a
 * snapshot from IndexedDB and writes the whole file back, a desktop build writes
 * a real file. This function only knows that `open` gives a driver and
 * `persist` makes it durable, which is why the same code serves both without a
 * platform branch.
 *
 * There is no server call in this path, so the app opens offline by definition.
 *
 * The store is opened with the *sync* device id, not a fresh random one. Ops
 * carry their authoring device, and the encrypted transport only pushes ops
 * whose author matches the client's identity — opening with a different id would
 * silently make every local edit unpushable. When the identity cannot be created
 * (no WebCrypto), the legacy id keeps the app working locally.
 *
 * The promise is memoised because React StrictMode mounts effects twice in
 * development: two concurrent boots would seed the database twice and race on
 * the persisted snapshot.
 */
export function openAppDatabase(onWaiting: (waiting: boolean) => void): Promise<AppDatabase> {
  boot ??= bootDatabase(onWaiting);
  return boot;
}

async function bootDatabase(onWaiting: (waiting: boolean) => void): Promise<AppDatabase> {
  const platform = await resolvePlatform();
  const release = await platform.database.acquire(onWaiting);
  let driver: SqlDriver | undefined;
  try {
    // A waiting tab must not inspect the restore marker or initialise its vault
    // until the previous owner has finished and released the live database.
    const settled = await settleRestore(platform, indexedDbGuard, () => window.location.reload());
    if (settled === 'recovered') {
      return new Promise<AppDatabase>(() => {});
    }

    const openedDriver = await platform.database.open();
    driver = openedDriver;

    const identityId = await getSyncController()
      .getDeviceId()
      .catch(() => '');
    const store = SqlStore.open(openedDriver, {
      deviceId: identityId || legacyDeviceId(),
      deviceName: platform.database.describe(),
    });

    const persist = () => persistUnlessFrozen(() => platform.database.persist(openedDriver));

    const isFirstRun = (await store.listSpaces()).length === 0;
    if (isFirstRun) {
      await seed(store);
      await persist();
    }

    return { store, isFirstRun, persist };
  } catch (cause) {
    try {
      driver?.close();
    } finally {
      release();
    }
    throw cause;
  }
}

/**
 * First-run content. Deliberately small: one root space, one welcome note and a
 * handful of World items so the interface explains itself without a tutorial.
 */
async function seed(store: SqlStore): Promise<void> {
  const root = await store.createSpace({
    name: '书房',
    description: '所有内容的起点',
    icon: 'book',
  });
  await store.createSpace({ name: '进行中', parentId: root.id, icon: 'spark' });
  await store.createSpace({ name: '归档', parentId: root.id, icon: 'archive' });

  await store.createNote({
    title: '欢迎来到回流',
    text: [
      '回流把入口拆成四件事：笔记用来写，书房用来放，世界用来读，AI 可选。',
      '',
      '几个可以立刻试的动作：',
      '',
      '- 在「笔记」里新建一条，写完直接关掉，内容已经存在本机。',
      '- 在「书房」里把同一条笔记加入第二个空间：它不会被复制，只是多了一个归属。',
      '- 在「世界」里把一篇文章存进书房，原文链接会一起保留。',
      '',
      '这一版做了什么：',
      '',
      '本地优先：数据存在这台设备的 SQLite 里，断网也能用。每一条修改都是一个带混合逻辑时钟的操作，等待多设备同步。',
    ].join('\n'),
    spaceId: root.id,
  });

  const source = await store.addSource({
    url: 'https://example.com/stream-demo.xml',
    kind: 'rss',
    title: '回流示例源',
  });

  const samples = [
    {
      externalId: 'demo-1',
      title: '本地优先不是「加个云数据库」',
      summary:
        '把同步当成事后补丁，最终会得到两台互相覆盖的设备。先把数据模型和冲突规则定清楚，云只是传输层。',
    },
    {
      externalId: 'demo-2',
      title: '空间不是文件夹',
      summary:
        '文件夹要求每个东西只有一个位置。空间允许多重归属：同一条笔记可以同时属于「项目」和「阅读」。',
    },
    {
      externalId: 'demo-3',
      title: 'AI 应该是可选层',
      summary: '如果关掉 AI 之后产品不能用，那它就不是能力层，而是依赖。',
    },
  ];

  for (const [index, sample] of samples.entries()) {
    await store.ingestFeedItems(source.id, { title: source.title, url: source.url }, [
      {
        externalId: sample.externalId,
        title: sample.title,
        link: `https://example.com/stream-demo/${index + 1}`,
        summary: sample.summary,
        publishedAt: Date.now() - index * 3_600_000,
      },
    ]);
  }
}
