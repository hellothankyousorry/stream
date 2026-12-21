import { useEffect, useMemo, useRef, useState } from 'react';
import type { ArticleEntry, Node, Source } from '@stream/core';
import { resolveRssHubUrl, youtubeChannelFeedUrl, arxivCategoryFeedUrl } from '@stream/connectors';
import { useTranslation } from 'react-i18next';
import { resolvePlatform } from '../platform';
import { useMutation, useQuery, useStore } from '../lib/hooks';
import type { Route } from '../lib/router';
import {
  PlusIcon,
  SyncIcon,
  TrashIcon,
  LinkIcon,
  LibraryIcon,
  SearchIcon,
} from '../components/icons';
import { addSourceByFetch, refreshSource } from '../world/refresh';
import { sanitizeHtml, isBlankHtml } from '../world/sanitize';
import type { FeedFetcher } from '../platform/types';
import { RetentionPane } from '../world/RetentionPane';
import {
  WORLD_CATEGORIES,
  entryCategory,
  sourceCategory,
  type WorldCategory,
} from '../world/categories';
import { checkFeedUrl } from '../platform/feed-fetch';
import '../world/world.css';

type Filter = 'all' | 'unread' | 'saved';
type Pane = 'sources' | 'list' | 'reader';
const PAGE_SIZE = 60;
const FORMATS = { rss: 'RSS', atom: 'Atom', jsonfeed: 'JSON Feed', connector: '连接器' };

function articleDate(entry: ArticleEntry): Date {
  return new Date(entry.item.publishedAt ?? entry.item.fetchedAt);
}

function dayLabel(date: Date, locale: string): string {
  return date.toLocaleDateString(locale, { year: 'numeric', month: 'long', day: 'numeric' });
}

function sourceName(source: Source): string {
  return source.title || source.url;
}

export function WorldView({
  initialRef,
  onNavigate,
}: {
  initialRef?: string | null;
  onNavigate?: (route: Route, arg?: string) => void;
}) {
  const sources = useQuery((store) => store.listSources());
  const { mutate } = useStore();
  const { i18n } = useTranslation();
  const tr = (zh: string, en: string) => (i18n.language === 'en' ? en : zh);
  const filters = {
    all: tr('全部', 'All'),
    unread: tr('未读', 'Unread'),
    saved: tr('已收藏', 'Starred'),
  };
  const categoryLabels = {
    article: tr('文章', 'Articles'),
    video: tr('视频', 'Videos'),
    podcast: tr('播客', 'Podcasts'),
    paper: tr('论文', 'Papers'),
  };
  // SQLite's unlimited fetch lets old references and saved items survive the
  // newest-200 cutoff. Render in pages so the reader does not mount every row.
  const articles = useQuery((store) => store.listFeedItems({ limit: -1 }));
  const spaces = useQuery((store) => store.listSpaces());
  const [filter, setFilter] = useState<Filter>('all');
  const [sourceId, setSourceId] = useState<string | null>(null);
  const [category, setCategory] = useState<WorldCategory | 'all'>('all');
  const [search, setSearch] = useState('');
  const [oldest, setOldest] = useState(false);
  const [compact, setCompact] = useState(false);
  const [pageSize, setPageSize] = useState(PAGE_SIZE);
  const [pane, setPane] = useState<Pane>('list');
  const [section, setSection] = useState<'feed' | 'retained'>('feed');
  const [retentionFolderId, setRetentionFolderId] = useState<string | null>(null);
  const [immersive, setImmersive] = useState(false);
  const [missingReference, setMissingReference] = useState<Node | null>(null);
  const [selectedId, setSelectedId] = useState<string | null>(null);
  const [chosenSpaceId, setSpaceId] = useState<string | null>(null);
  const [url, setUrl] = useState('');
  const [sourceMode, setSourceMode] = useState<'feed' | 'youtube' | 'podcast' | 'arxiv'>('feed');
  const [inputError, setInputError] = useState<string | null>(null);
  const [rssHub, setRssHub] = useState('https://rsshub.app');
  const [batchInput, setBatchInput] = useState('');
  const [batchWorking, setBatchWorking] = useState(false);
  const [batchResults, setBatchResults] = useState<
    Array<{ url: string; ok: boolean; message: string }>
  >([]);
  const [notice, setNotice] = useState<string | null>(null);
  const [libraryNotice, setLibraryNotice] = useState<string | null>(null);
  const [refreshing, setRefreshing] = useState<string | null>(null);
  const resolvedRef = useRef<string | null>(null);
  const readerRef = useRef<HTMLElement>(null);
  const listRef = useRef<HTMLUListElement>(null);
  const readingPositions = useRef(new Map<string, number>());

  const [fetcher, setFetcher] = useState<FeedFetcher | null>(null);
  useEffect(() => {
    let cancelled = false;
    resolvePlatform()
      .then((platform) => {
        if (!cancelled) setFetcher(platform.feedFetcher);
      })
      .catch(() => {
        // The disabled controls expose a missing fetcher.
      });
    return () => {
      cancelled = true;
    };
  }, []);

  const addSource = useMutation(async (store, input: { url: string }) => {
    if (!fetcher) throw new Error('抓取能力尚未就绪');
    return addSourceByFetch(store, fetcher, input);
  });
  const refreshBatch = useMutation(async (store, batch: Source[]) => {
    if (!fetcher) throw new Error('抓取能力尚未就绪');
    let failed = 0;
    let ingested = 0;
    for (const source of batch) {
      try {
        const result = await refreshSource(store, fetcher, source);
        ingested += result.ingested;
      } catch (error) {
        failed += 1;
        // Keep a failed refresh visible after navigating away or going offline.
        await store.updateSource(source.id, {
          lastFetchedAt: Date.now(),
          lastError: error instanceof Error ? error.message : '抓取失败',
        });
      }
    }
    return { failed, ingested };
  });
  const removeSource = useMutation((store, id: string) => store.removeSource(id));
  const markRead = useMutation((store, sourceId: string, externalId: string, read: boolean) =>
    store.markArticleRead(sourceId, externalId, read),
  );
  const toggleSaved = useMutation((store, sourceId: string, externalId: string, saved: boolean) =>
    store.toggleArticleSaved(sourceId, externalId, saved),
  );
  const saveToLibrary = useMutation((store, sourceId: string, externalId: string, space?: string) =>
    store.saveArticleToLibrary(sourceId, externalId, space),
  );
  const renameSource = useMutation((store, id: string, title: string) =>
    store.updateSource(id, { title }),
  );

  const entries = articles.data ?? [];
  const sourceList = sources.data ?? [];
  const sourceById = new Map(sourceList.map((source) => [source.id, source]));
  const entryKinds = new Map(
    entries.map((entry) => [
      entry.item.id,
      entryCategory(entry.item, sourceById.get(entry.item.sourceId ?? '')),
    ]),
  );
  const sourceKinds = new Map<string, Set<WorldCategory>>();
  for (const source of sourceList) {
    const kind = sourceCategory(source);
    sourceKinds.set(source.id, new Set(kind ? [kind] : []));
  }
  for (const entry of entries) {
    const kind = entryKinds.get(entry.item.id);
    if (kind && entry.item.sourceId) sourceKinds.get(entry.item.sourceId)?.add(kind);
  }
  const visibleSources = sourceList.filter(
    (source) =>
      category === 'all' ||
      sourceKinds.get(source.id)?.has(category) ||
      (category === 'article' && !sourceKinds.get(source.id)?.size),
  );
  const spaceId = chosenSpaceId ?? spaces.data?.find((space) => !space.parentId)?.id ?? '';
  const sourceTitles = useMemo(
    () => new Map(sources.data?.map((source) => [source.id, sourceName(source)])),
    [sources.data],
  );
  const getSourceTitle = (entry: ArticleEntry) =>
    sourceTitles.get(entry.item.sourceId ?? '') ||
    entry.item.sourceTitle ||
    tr('未知来源', 'Unknown source');
  const unreadBySource = new Map<string, number>();
  for (const entry of entries) {
    if (!entry.state?.read && entry.item.sourceId) {
      unreadBySource.set(entry.item.sourceId, (unreadBySource.get(entry.item.sourceId) ?? 0) + 1);
    }
  }
  const selected = entries.find((entry) => entry.item.id === selectedId) ?? null;
  const activeSource = sourceList.find((source) => source.id === sourceId);
  const inSource = entries.filter(
    (entry) =>
      (!sourceId || entry.item.sourceId === sourceId) &&
      (category === 'all' || entryKinds.get(entry.item.id) === category),
  );
  const selectedCategory = selected ? (entryKinds.get(selected.item.id) ?? 'article') : 'article';
  const counts = {
    all: inSource.length,
    unread: inSource.filter((entry) => !entry.state?.read).length,
    saved: inSource.filter((entry) => entry.state?.saved).length,
  };
  const query = search.trim().toLocaleLowerCase();
  const filtered = inSource.filter((entry) => {
    if (filter === 'unread' && entry.state?.read) return false;
    if (filter === 'saved' && !entry.state?.saved) return false;
    return (
      !query ||
      [entry.item.title, entry.item.summary, entry.item.author, getSourceTitle(entry)].some(
        (value) => value?.toLocaleLowerCase().includes(query),
      )
    );
  });
  if (oldest) filtered.reverse();

  const visible = filtered.slice(0, pageSize);
  const filteredIds = new Set(filtered.map((entry) => entry.item.id));
  const navigationEntries = (oldest ? [...inSource].reverse() : inSource).filter(
    (entry) => entry.item.id === selectedId || filteredIds.has(entry.item.id),
  );
  const selectedIndex = navigationEntries.findIndex((entry) => entry.item.id === selectedId);
  const selectEntry = (entry: ArticleEntry) => {
    setMissingReference(null);
    setSelectedId(entry.item.id);
    setPane('reader');
    setLibraryNotice(null);
    if (!entry.state?.read && entry.item.sourceId) {
      void markRead(entry.item.sourceId, entry.item.externalId, true);
    }
  };

  useEffect(() => {
    if (!initialRef || resolvedRef.current === initialRef || !articles.data) return;
    const match = articles.data.find(
      (entry) => `${entry.item.sourceId}:${entry.item.externalId}` === initialRef,
    );
    if (match) {
      resolvedRef.current = initialRef;
      setSelectedId(match.item.id);
      setPane('reader');
      setSourceId(null);
      setCategory('all');
      setFilter('all');
    }
  }, [initialRef, articles.data]);

  useEffect(() => {
    if (selectedId)
      readerRef.current?.scrollTo({ top: readingPositions.current.get(selectedId) ?? 0 });
  }, [selectedId]);

  const resetList = () => {
    setPageSize(PAGE_SIZE);
    listRef.current?.scrollTo({ top: 0 });
  };

  const chooseSource = (id: string | null) => {
    setSection('feed');
    setImmersive(false);
    setSourceId(id);
    if (id === null) setCategory('all');
    setPane('list');
    resetList();
  };
  const chooseCategory = (kind: WorldCategory) => {
    chooseSource(null);
    setCategory(kind);
  };

  const runRefresh = async (batch: Source[], id: string) => {
    setRefreshing(id);
    setNotice(null);
    const result = await refreshBatch(batch);
    setRefreshing(null);
    if (result) {
      setNotice(
        `已刷新 ${batch.length - result.failed}/${batch.length} 个订阅，读取 ${result.ingested} 条${result.failed ? `，${result.failed} 个失败` : ''}。`,
      );
    }
  };

  const submit = async (input = url) => {
    const trimmed = input.trim();
    if (!trimmed || addSource.pending || batchWorking) return;
    setNotice(null);
    const source = await addSource({ url: trimmed });
    if (source) {
      setUrl('');
      setNotice(tr(`已订阅「${sourceName(source)}」。`, `Subscribed to “${sourceName(source)}”.`));
    }
  };
  const submitTyped = async () => {
    setInputError(null);
    try {
      const target =
        sourceMode === 'youtube'
          ? youtubeChannelFeedUrl(url)
          : sourceMode === 'arxiv'
            ? arxivCategoryFeedUrl(url)
            : resolveRssHubUrl(url, rssHub);
      await submit(target);
    } catch {
      setInputError(
        sourceMode === 'youtube'
          ? tr(
              '请输入有效的 YouTube 频道 ID（UC…）或 /channel/ 地址。',
              'Enter a valid YouTube channel ID (UC…) or /channel/ URL.',
            )
          : sourceMode === 'arxiv'
            ? tr(
                '请输入有效的 arXiv 分类，例如 cs.AI 或 math。',
                'Enter a valid arXiv category, such as cs.AI or math.',
              )
            : tr('RSSHub 服务地址或路由无效。', 'Invalid RSSHub service URL or route.'),
      );
    }
  };
  const importFeeds = async () => {
    if (!fetcher || batchWorking || addSource.pending || refreshing) return;
    const urls = [...new Set(batchInput.split(/\s+/).filter(Boolean))];
    if (!urls.length) return;
    setBatchWorking(true);
    setBatchResults([]);
    try {
      for (const input of urls) {
        try {
          const target = resolveRssHubUrl(input, rssHub);
          const source = await mutate((store) => addSourceByFetch(store, fetcher, { url: target }));
          setBatchResults((results) => [
            ...results,
            { url: input, ok: true, message: sourceName(source) },
          ]);
        } catch (error) {
          setBatchResults((results) => [
            ...results,
            {
              url: input,
              ok: false,
              message: error instanceof Error ? error.message : String(error),
            },
          ]);
        }
      }
    } finally {
      setBatchWorking(false);
    }
  };
  const chooseRetained = () => {
    setSection('retained');
    setImmersive(false);
    setPane('list');
  };
  const openReference = (node: Node) => {
    const match = entries.find(
      (entry) => `${entry.item.sourceId}:${entry.item.externalId}` === node.originRef,
    );
    if (match) selectEntry(match);
    else {
      setSelectedId(null);
      setMissingReference(node);
      setPane('reader');
    }
  };

  const sourceError =
    addSource.error ||
    refreshBatch.error ||
    removeSource.error ||
    renameSource.error ||
    sources.error;
  const error = markRead.error || toggleSaved.error || articles.error || spaces.error;
  const canRefresh = Boolean(fetcher && !refreshing && !batchWorking);
  const canAct = Boolean(selected?.item.sourceId);
  const move = (direction: number) => {
    const next = navigationEntries[selectedIndex < 0 ? 0 : selectedIndex + direction];
    if (next) selectEntry(next);
  };

  return (
    <div
      className="world"
      data-pane={pane}
      data-immersive={immersive}
      onKeyDown={(event) => {
        if (event.key === 'Escape' && immersive) {
          event.preventDefault();
          setImmersive(false);
        }
      }}
    >
      <nav className="world-mobile-nav" aria-label={tr('世界分区', 'World navigation')}>
        <button
          type="button"
          className="btn btn--ghost"
          aria-pressed={pane === 'sources'}
          onClick={() => setPane('sources')}
        >
          {tr('订阅', 'Subscriptions')}
        </button>
        <button
          type="button"
          className="btn btn--ghost"
          aria-pressed={pane === 'list'}
          onClick={() => setPane('list')}
        >
          {tr('时间轴', 'Timeline')}
        </button>
        <button
          type="button"
          className="btn btn--ghost"
          aria-pressed={pane === 'reader'}
          onClick={() => setPane('reader')}
          disabled={!selected && !missingReference}
        >
          {tr('阅读', 'Read')}
        </button>
      </nav>
      <aside className="world-pane world-pane--sources">
        <header className="world-brand">
          <h1>{tr('世界', 'World')}</h1>
          <button
            type="button"
            className="btn btn--ghost btn--icon"
            title={tr('刷新所有订阅', 'Refresh all subscriptions')}
            aria-label={tr('刷新所有订阅', 'Refresh all subscriptions')}
            disabled={!canRefresh || !sourceList.length}
            onClick={() => void runRefresh(sourceList, 'all')}
          >
            <SyncIcon size={18} />
          </button>
        </header>
        <button
          type="button"
          className="world-source-button world-source-button--all"
          aria-pressed={!sourceId && category === 'all' && section === 'feed'}
          onClick={() => chooseSource(null)}
        >
          <span>{tr('全部订阅', 'All subscriptions')}</span>
          <span className="world-count">
            {entries.filter((entry) => !entry.state?.read).length}
          </span>
        </button>
        <div
          className="world-category-nav"
          role="group"
          aria-label={tr('内容分类', 'Content types')}
        >
          {WORLD_CATEGORIES.map((kind) => (
            <button
              type="button"
              className="world-source-button"
              key={kind}
              aria-pressed={category === kind && section === 'feed'}
              data-testid={`world-category-${kind}`}
              onClick={() => chooseCategory(kind)}
            >
              <span>{categoryLabels[kind]}</span>
              <span className="world-count">
                {entries.filter((entry) => entryKinds.get(entry.item.id) === kind).length}
              </span>
            </button>
          ))}
        </div>
        <button
          type="button"
          className="world-source-button world-source-button--all"
          aria-pressed={section === 'retained'}
          onClick={chooseRetained}
        >
          <span>
            <LibraryIcon size={15} /> {tr('留存', 'Retained')}
          </span>
        </button>
        <div className="world-source-section">
          <h2>{tr('订阅源', 'Sources')}</h2>
          <span className="world-count">{sourceList.length}</span>
        </div>
        <label className="world-source-mode">
          <span>{tr('添加来源', 'Add source')}</span>
          <select
            aria-label={tr('订阅类型', 'Subscription type')}
            value={sourceMode}
            onChange={(event) => {
              setSourceMode(event.target.value as typeof sourceMode);
              setInputError(null);
            }}
          >
            <option value="feed">{tr('Feed / 网站', 'Feed / Website')}</option>
            <option value="youtube">YouTube</option>
            <option value="podcast">{tr('播客 RSS', 'Podcast RSS')}</option>
            <option value="arxiv">arXiv</option>
          </select>
        </label>
        <form
          className="world-add"
          onSubmit={(event) => {
            event.preventDefault();
            void submitTyped();
          }}
        >
          <input
            data-testid="add-source-url"
            aria-label={tr('订阅源地址', 'Feed or website URL')}
            value={url}
            onChange={(event) => setUrl(event.target.value)}
            placeholder={
              sourceMode === 'youtube'
                ? tr('频道 ID 或 /channel/ 地址', 'Channel ID or /channel/ URL')
                : sourceMode === 'arxiv'
                  ? 'cs.AI'
                  : sourceMode === 'podcast'
                    ? tr('播客 RSS 地址', 'Podcast RSS URL')
                    : tr('Feed 或网站地址', 'Feed or website URL')
            }
          />
          <button
            type="submit"
            className="btn btn--primary"
            disabled={!fetcher || addSource.pending || batchWorking}
            aria-label={tr('添加订阅', 'Add subscription')}
            data-testid="add-source-submit"
          >
            <PlusIcon size={16} />
          </button>
        </form>
        {inputError && (
          <p className="error world-feedback" role="alert">
            {inputError}
          </p>
        )}
        <details className="world-bulk">
          <summary>{tr('批量订阅 / RSSHub', 'Bulk subscriptions / RSSHub')}</summary>
          <form
            onSubmit={(event) => {
              event.preventDefault();
              void importFeeds();
            }}
          >
            <label>
              {tr('每行一个订阅地址', 'One feed URL per line')}
              <textarea
                aria-label={tr('批量订阅地址', 'Bulk feed URLs')}
                rows={5}
                value={batchInput}
                onChange={(event) => setBatchInput(event.target.value)}
                disabled={batchWorking}
              />
            </label>
            <label>
              {tr('你选用的 RSSHub 服务地址', 'Your chosen RSSHub service URL')}
              <input
                aria-label={tr('RSSHub 服务地址', 'RSSHub service URL')}
                value={rssHub}
                onChange={(event) => setRssHub(event.target.value)}
                placeholder="https://…"
                disabled={batchWorking}
              />
            </label>
            <button
              type="submit"
              className="btn btn--primary"
              disabled={
                !batchInput.trim() ||
                !fetcher ||
                addSource.pending ||
                batchWorking ||
                Boolean(refreshing)
              }
            >
              {batchWorking ? tr('正在导入…', 'Importing…') : tr('批量导入', 'Import feeds')}
            </button>
            {batchResults.length > 0 && (
              <p role="status">
                {tr(
                  `已处理 ${batchResults.length} 个，成功 ${batchResults.filter((result) => result.ok).length} 个。`,
                  `Processed ${batchResults.length}; ${batchResults.filter((result) => result.ok).length} succeeded.`,
                )}
              </p>
            )}
            <ul className="world-bulk-results">
              {batchResults.map((result) => (
                <li key={result.url} data-testid="bulk-feed-result" data-success={result.ok}>
                  <span>{result.url}</span>
                  <p>
                    {result.ok ? '✓ ' : '× '}
                    {result.message}
                  </p>
                </li>
              ))}
            </ul>
            {!batchWorking && batchResults.some((result) => !result.ok) && (
              <button
                type="button"
                className="btn btn--ghost"
                onClick={() =>
                  setBatchInput(
                    batchResults
                      .filter((result) => !result.ok)
                      .map((result) => result.url)
                      .join('\n'),
                  )
                }
              >
                {tr('保留失败地址', 'Keep failed URLs')}
              </button>
            )}
          </form>
        </details>
        {fetcher && !fetcher.capabilities.corsBypass && (
          <p className="world-hint">
            {tr(
              '浏览器受跨域限制，部分订阅需使用桌面版。',
              'Some feeds block cross-origin requests. Use the desktop app.',
            )}
          </p>
        )}
        {!sourceList.length && !sources.loading && (
          <p className="world-hint">
            {tr('添加订阅地址，接收新内容。', 'Enter a feed or website URL to receive updates.')}
          </p>
        )}
        {refreshing && (
          <p className="world-hint" role="status">
            {tr('正在刷新订阅…', 'Refreshing subscriptions…')}
          </p>
        )}
        {notice && (
          <p className="world-feedback" role="status">
            {notice}
          </p>
        )}
        {sourceError && (
          <p className="error world-feedback" role="alert">
            {sourceError}
          </p>
        )}
        <div className="world-source-scroll">
          {Object.entries(FORMATS).map(([kind, label]) => {
            const group = visibleSources.filter(
              (source) => (source.format ?? source.kind) === kind,
            );
            if (!group.length) return null;
            return (
              <section className="world-source-group" key={kind}>
                <h3>{kind === 'connector' ? tr('连接器', 'Connectors') : label}</h3>
                <ul className="source-list">
                  {group.map((source) => (
                    <li key={source.id} className="world-source-row" data-testid="source-row">
                      <button
                        type="button"
                        className="world-source-button"
                        aria-pressed={sourceId === source.id}
                        onClick={() => chooseSource(source.id)}
                      >
                        <span className="world-source-monogram" aria-hidden>
                          {sourceName(source).slice(0, 1)}
                        </span>
                        <span className="world-source-name">
                          <span>{sourceName(source)}</span>
                          {source.lastError && (
                            <small className="world-source-error" title={source.lastError}>
                              {tr('抓取失败', 'Fetch failed')}
                            </small>
                          )}
                        </span>
                        <span className="world-count">{unreadBySource.get(source.id) ?? 0}</span>
                      </button>
                      <details className="world-source-menu">
                        <summary
                          aria-label={tr(
                            `管理 ${sourceName(source)}`,
                            `Manage ${sourceName(source)}`,
                          )}
                        >
                          ···
                        </summary>
                        <div className="world-source-menu-body">
                          <p>
                            {source.lastError ||
                              (source.lastSuccessfulFetchAt
                                ? tr(
                                    `更新于 ${new Date(source.lastSuccessfulFetchAt).toLocaleString('zh-CN')}`,
                                    `Updated ${new Date(source.lastSuccessfulFetchAt).toLocaleString('en')}`,
                                  )
                                : tr('尚未抓取', 'Not fetched yet'))}
                          </p>
                          <button
                            type="button"
                            className="btn btn--ghost"
                            disabled={!canRefresh}
                            onClick={() => void runRefresh([source], source.id)}
                          >
                            <SyncIcon size={15} /> {tr('刷新', 'Refresh')}
                          </button>
                          <button
                            type="button"
                            className="btn btn--ghost"
                            onClick={async () => {
                              const next = window.prompt(
                                tr('重命名订阅源', 'Rename source'),
                                source.title,
                              );
                              if (next?.trim()) await renameSource(source.id, next.trim());
                            }}
                          >
                            {tr('重命名', 'Rename')}
                          </button>
                          <button
                            type="button"
                            className="btn btn--ghost editor__danger"
                            onClick={async () => {
                              if (
                                !window.confirm(
                                  tr(
                                    `删除订阅「${sourceName(source)}」？`,
                                    `Remove subscription “${sourceName(source)}”?`,
                                  ),
                                )
                              )
                                return;
                              await removeSource(source.id);
                              if (sourceId === source.id) chooseSource(null);
                            }}
                          >
                            <TrashIcon size={15} /> {tr('删除订阅', 'Remove subscription')}
                          </button>
                        </div>
                      </details>
                    </li>
                  ))}
                </ul>
              </section>
            );
          })}
        </div>
      </aside>
      <section className="world-pane world-pane--list" aria-label={tr('时间轴', 'Timeline')}>
        {section === 'retained' ? (
          <RetentionPane
            folderId={retentionFolderId}
            onFolderChange={(id) => {
              setRetentionFolderId(id);
              if (id) setSpaceId(id);
            }}
            onOpen={openReference}
          />
        ) : (
          <>
            <header className="world-list-header">
              <div className="world-list-heading">
                <h2>
                  {activeSource
                    ? sourceName(activeSource)
                    : category === 'all'
                      ? tr('时间轴', 'Timeline')
                      : categoryLabels[category]}
                </h2>
                <span className="world-count">
                  {tr(`${filtered.length} 篇`, `${filtered.length} articles`)}
                </span>
              </div>
              <div
                className="world-tabs"
                role="tablist"
                aria-label={tr('文章状态', 'Article status')}
              >
                {(Object.keys(filters) as Filter[]).map((value) => (
                  <button
                    key={value}
                    type="button"
                    role="tab"
                    aria-selected={filter === value}
                    className={`world-tab${filter === value ? ' is-active' : ''}`}
                    onClick={() => {
                      setFilter(value);
                      resetList();
                    }}
                  >
                    {filters[value]} <span>{counts[value]}</span>
                  </button>
                ))}
              </div>
              <label className="world-search">
                <SearchIcon size={15} />
                <input
                  value={search}
                  onChange={(event) => {
                    setSearch(event.target.value);
                    resetList();
                  }}
                  placeholder={tr('搜索标题、作者、来源', 'Search title, author, or source')}
                  aria-label={tr('搜索文章', 'Search articles')}
                />
              </label>
              <div className="world-list-options">
                <button
                  type="button"
                  className="btn btn--ghost"
                  onClick={() => {
                    setOldest(!oldest);
                    resetList();
                  }}
                >
                  {oldest ? tr('最早优先 ↑', 'Oldest first ↑') : tr('最新优先 ↓', 'Newest first ↓')}
                </button>
                <button
                  type="button"
                  className="btn btn--ghost"
                  aria-pressed={compact}
                  onClick={() => setCompact(!compact)}
                >
                  {compact ? tr('显示摘要', 'Show summaries') : tr('紧凑列表', 'Compact list')}
                </button>
              </div>
              {error && (
                <p className="error world-feedback" role="alert">
                  {error}
                </p>
              )}
            </header>
            <ul ref={listRef} className={`feed world-feed${compact ? ' is-compact' : ''}`}>
              {visible.map((entry, index) => {
                const date = articleDate(entry);
                const label = dayLabel(date, i18n.language);
                const previous = visible[index - 1];
                return (
                  <li className="world-feed-block" key={entry.item.id}>
                    {(!previous || dayLabel(articleDate(previous), i18n.language) !== label) && (
                      <div className="world-day">{label}</div>
                    )}
                    <div
                      data-testid="feed-item"
                      className={`world-entry${entry.state?.read ? ' is-read' : ''}${selectedId === entry.item.id ? ' is-selected' : ''}`}
                    >
                      <button
                        type="button"
                        className="world-entry-open"
                        aria-current={selectedId === entry.item.id ? 'true' : undefined}
                        onClick={() => selectEntry(entry)}
                      >
                        <div className="world-entry-meta">
                          <span
                            className="world-unread-dot"
                            aria-label={
                              entry.state?.read ? tr('已读', 'Read') : tr('未读', 'Unread')
                            }
                          />
                          <span>{getSourceTitle(entry)}</span>
                          <time dateTime={date.toISOString()}>
                            {date.toLocaleTimeString(i18n.language, {
                              hour: '2-digit',
                              minute: '2-digit',
                            })}
                          </time>
                        </div>
                        <h3>{entry.item.title || tr('未命名文章', 'Untitled article')}</h3>
                        {!compact && entry.item.summary && (
                          <p className="feed__summary">{entry.item.summary}</p>
                        )}
                      </button>
                      <div className="world-entry-actions">
                        <button
                          type="button"
                          className="btn btn--ghost"
                          disabled={!entry.item.sourceId || toggleSaved.pending}
                          aria-pressed={Boolean(entry.state?.saved)}
                          onClick={() => {
                            if (entry.item.sourceId)
                              void toggleSaved(
                                entry.item.sourceId,
                                entry.item.externalId,
                                !entry.state?.saved,
                              );
                          }}
                        >
                          {entry.state?.saved
                            ? tr('★ 已收藏', '★ Starred')
                            : tr('☆ 收藏', '☆ Star')}
                        </button>
                        {entry.state?.savedNodeId && (
                          <span className="world-hint">
                            <LibraryIcon size={13} /> {tr('已入库', 'Retained')}
                          </span>
                        )}
                      </div>
                    </div>
                  </li>
                );
              })}
              {filtered.length > visible.length && (
                <li className="world-more">
                  <button
                    type="button"
                    className="btn btn--ghost"
                    onClick={() => setPageSize(pageSize + PAGE_SIZE)}
                  >
                    {tr(
                      `加载更多文章（剩余 ${filtered.length - visible.length} 篇）`,
                      `Load more (${filtered.length - visible.length} remaining)`,
                    )}
                  </button>
                </li>
              )}
            </ul>
            {!filtered.length && (
              <p className="world-empty">
                {articles.loading
                  ? tr('正在读取本地文章…', 'Loading cached articles…')
                  : search
                    ? tr('未找到匹配的文章。', 'No matching articles.')
                    : filter === 'saved'
                      ? tr('还没有收藏文章。', 'No starred articles.')
                      : filter === 'unread'
                        ? tr('没有未读文章。', 'No unread articles.')
                        : tr('还没有文章，添加或刷新订阅。', 'Add or refresh a subscription.')}
              </p>
            )}
          </>
        )}
      </section>
      <section
        className="world-pane world-pane--reader"
        aria-label={tr('文章阅读', 'Article reader')}
      >
        {selected ? (
          <>
            <div className="world-reader-toolbar">
              <button type="button" className="btn btn--ghost" onClick={() => setPane('list')}>
                {tr('‹ 时间轴', '‹ Timeline')}
              </button>
              <div>
                <button
                  type="button"
                  className="btn btn--ghost"
                  aria-pressed={immersive}
                  onClick={() => setImmersive(!immersive)}
                >
                  {immersive ? tr('退出沉浸阅读', 'Exit focus mode') : tr('沉浸阅读', 'Focus mode')}
                </button>
                <button
                  type="button"
                  className="btn btn--ghost"
                  onClick={() => move(-1)}
                  disabled={selectedIndex <= 0}
                >
                  {tr('上一篇', 'Previous')}
                </button>
                <button
                  type="button"
                  className="btn btn--ghost"
                  onClick={() => move(1)}
                  disabled={
                    !navigationEntries.length || selectedIndex >= navigationEntries.length - 1
                  }
                >
                  {tr('下一篇', 'Next')}
                </button>
              </div>
            </div>
            <article
              className="reader world-reader"
              ref={readerRef}
              tabIndex={0}
              onScroll={(event) =>
                readingPositions.current.set(selected.item.id, event.currentTarget.scrollTop)
              }
            >
              <header className="reader__header">
                <p className="reader__meta">
                  <span className="world-type-label">{categoryLabels[selectedCategory]}</span>{' '}
                  {getSourceTitle(selected)}
                  {selected.item.author && ` · ${selected.item.author}`} ·{' '}
                  {dayLabel(articleDate(selected), i18n.language)}
                </p>
                <h1 className="reader__title" data-testid="reader-title">
                  {selected.item.title || tr('未命名文章', 'Untitled article')}
                </h1>
                <div className="reader__actions">
                  <button
                    type="button"
                    className="btn btn--ghost"
                    onClick={() => {
                      if (selected.item.sourceId)
                        void toggleSaved(
                          selected.item.sourceId,
                          selected.item.externalId,
                          !selected.state?.saved,
                        );
                    }}
                    disabled={!canAct || toggleSaved.pending}
                    aria-pressed={Boolean(selected.state?.saved)}
                    data-testid="toggle-saved"
                  >
                    {selected.state?.saved ? tr('取消收藏', 'Unstar') : tr('收藏', 'Star')}
                  </button>
                  <button
                    type="button"
                    className="btn btn--ghost"
                    disabled={!canAct || markRead.pending}
                    onClick={() => {
                      if (selected.item.sourceId)
                        void markRead(
                          selected.item.sourceId,
                          selected.item.externalId,
                          !selected.state?.read,
                        );
                    }}
                  >
                    {selected.state?.read
                      ? tr('标为未读', 'Mark unread')
                      : tr('标为已读', 'Mark read')}
                  </button>
                  {selected.item.link && /^https?:\/\//i.test(selected.item.link) && (
                    <a
                      className="btn btn--ghost"
                      href={selected.item.link}
                      target="_blank"
                      rel="noopener noreferrer"
                    >
                      <LinkIcon size={15} />{' '}
                      {selectedCategory === 'video'
                        ? tr('观看视频', 'Watch video')
                        : selectedCategory === 'paper'
                          ? tr('阅读论文', 'Read paper')
                          : selectedCategory === 'podcast'
                            ? tr('节目页面', 'Episode page')
                            : tr('打开原文', 'Open original')}
                    </a>
                  )}
                  {selected.item.mediaUrl &&
                    selected.item.mediaType &&
                    checkFeedUrl(selected.item.mediaUrl).ok && (
                      <a
                        className="btn btn--primary"
                        href={selected.item.mediaUrl}
                        target="_blank"
                        rel="noopener noreferrer"
                        data-testid="world-media-link"
                      >
                        {selected.item.mediaType.startsWith('audio/')
                          ? tr('播放音频 ↗', 'Open audio ↗')
                          : tr('播放媒体 ↗', 'Open media ↗')}
                      </a>
                    )}
                </div>
                <div className="world-library-actions">
                  <span className="world-hint">{tr('留存到', 'Retain in')}</span>
                  <select
                    aria-label={tr('书房空间', 'Library space')}
                    value={spaceId}
                    onChange={(event) => setSpaceId(event.target.value)}
                  >
                    <option value="">{tr('未归类', 'Unfiled')}</option>
                    {(spaces.data ?? []).map((space) => (
                      <option key={space.id} value={space.id}>
                        {space.name}
                      </option>
                    ))}
                  </select>
                  <button
                    type="button"
                    className="btn btn--primary"
                    disabled={!canAct || saveToLibrary.pending}
                    data-testid="save-to-library"
                    onClick={async () => {
                      if (!selected.item.sourceId) return;
                      const result = await saveToLibrary(
                        selected.item.sourceId,
                        selected.item.externalId,
                        spaceId || undefined,
                      );
                      if (result)
                        setLibraryNotice(
                          tr('文章引用已存到书房。', 'Article reference retained in Library.'),
                        );
                    }}
                  >
                    <LibraryIcon size={15} />{' '}
                    {selected.state?.savedNodeId
                      ? tr('加入空间', 'Add to folder')
                      : tr('存到书房', 'Retain in Library')}
                  </button>
                  {selected.state?.savedNodeId && onNavigate && (
                    <button
                      type="button"
                      className="btn btn--ghost"
                      onClick={() =>
                        onNavigate('library', selected.state?.savedNodeId ?? undefined)
                      }
                    >
                      {tr('查看书房 ↗', 'View in Library ↗')}
                    </button>
                  )}
                </div>
                {libraryNotice && (
                  <p className="world-feedback" role="status">
                    {libraryNotice}
                  </p>
                )}
                {saveToLibrary.error && (
                  <p className="error world-feedback" role="alert">
                    {saveToLibrary.error}
                  </p>
                )}
              </header>
              <div className="reader__body">
                {selected.item.contentHtml && !isBlankHtml(selected.item.contentHtml) ? (
                  <div
                    className="reader__content"
                    dangerouslySetInnerHTML={{ __html: sanitizeHtml(selected.item.contentHtml) }}
                  />
                ) : selected.item.summary ? (
                  <p className="reader__content">{selected.item.summary}</p>
                ) : (
                  <p className="reader__fallback">
                    {tr(
                      '订阅未提供正文，打开原文阅读全文。',
                      'The feed does not include article text. Open the original.',
                    )}
                  </p>
                )}
              </div>
            </article>
          </>
        ) : missingReference ? (
          <article className="reader world-reader">
            <header className="reader__header">
              <h1 className="reader__title">{missingReference.title}</h1>
              <p className="world-hint">
                {tr(
                  '此设备尚未缓存正文。原文章引用仍在留存文件夹。',
                  'Article body is not cached on this device. The reference remains in your folder.',
                )}
              </p>
            </header>
            <p className="reader__content">{missingReference.summary}</p>
          </article>
        ) : (
          <div className="reader__empty">
            <div>
              <h2>{tr('阅读', 'Read')}</h2>
              <p className="world-hint">
                {tr('从时间轴中打开文章。', 'Open an article from the timeline.')}
              </p>
            </div>
          </div>
        )}
      </section>
    </div>
  );
}
