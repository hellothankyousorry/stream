import { useEffect, useMemo, useRef, useState } from 'react';
import type { ArticleEntry, Source } from '@stream/core';
import { resolvePlatform } from '../platform';
import { useMutation, useQuery } from '../lib/hooks';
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
import '../world/world.css';

type Filter = 'all' | 'unread' | 'saved';
type Pane = 'sources' | 'list' | 'reader';
const PAGE_SIZE = 60;
const FILTERS = { all: '全部', unread: '未读', saved: '已收藏' };
const FORMATS = { rss: 'RSS', atom: 'Atom', jsonfeed: 'JSON Feed', connector: '连接器' };

function articleDate(entry: ArticleEntry): Date {
  return new Date(entry.item.publishedAt ?? entry.item.fetchedAt);
}

function dayLabel(date: Date): string {
  return date.toLocaleDateString('zh-CN', { year: 'numeric', month: 'long', day: 'numeric' });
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
  // SQLite's unlimited fetch lets old references and saved items survive the
  // newest-200 cutoff. Render in pages so the reader does not mount every row.
  const articles = useQuery((store) => store.listFeedItems({ limit: -1 }));
  const spaces = useQuery((store) => store.listSpaces());
  const [filter, setFilter] = useState<Filter>('all');
  const [sourceId, setSourceId] = useState<string | null>(null);
  const [search, setSearch] = useState('');
  const [oldest, setOldest] = useState(false);
  const [compact, setCompact] = useState(false);
  const [pageSize, setPageSize] = useState(PAGE_SIZE);
  const [pane, setPane] = useState<Pane>('list');
  const [selectedId, setSelectedId] = useState<string | null>(null);
  const [chosenSpaceId, setSpaceId] = useState<string | null>(null);
  const [url, setUrl] = useState('');
  const [notice, setNotice] = useState<string | null>(null);
  const [libraryNotice, setLibraryNotice] = useState<string | null>(null);
  const [refreshing, setRefreshing] = useState<string | null>(null);
  const resolvedRef = useRef<string | null>(null);
  const readerRef = useRef<HTMLElement>(null);
  const listRef = useRef<HTMLUListElement>(null);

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
  const spaceId = chosenSpaceId ?? spaces.data?.find((space) => !space.parentId)?.id ?? '';
  const sourceTitles = useMemo(
    () => new Map(sources.data?.map((source) => [source.id, sourceName(source)])),
    [sources.data],
  );
  const getSourceTitle = (entry: ArticleEntry) =>
    sourceTitles.get(entry.item.sourceId ?? '') || entry.item.sourceTitle || '未知来源';
  const unreadBySource = new Map<string, number>();
  for (const entry of entries) {
    if (!entry.state?.read && entry.item.sourceId) {
      unreadBySource.set(entry.item.sourceId, (unreadBySource.get(entry.item.sourceId) ?? 0) + 1);
    }
  }
  const selected = entries.find((entry) => entry.item.id === selectedId) ?? null;
  const activeSource = sourceList.find((source) => source.id === sourceId);
  const inSource = entries.filter((entry) => !sourceId || entry.item.sourceId === sourceId);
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
      setFilter('all');
    }
  }, [initialRef, articles.data]);

  useEffect(() => {
    readerRef.current?.scrollTo({ top: 0 });
  }, [selectedId]);

  const resetList = () => {
    setPageSize(PAGE_SIZE);
    listRef.current?.scrollTo({ top: 0 });
  };

  const chooseSource = (id: string | null) => {
    setSourceId(id);
    setPane('list');
    resetList();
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

  const submit = async () => {
    const trimmed = url.trim();
    if (!trimmed || addSource.pending) return;
    setNotice(null);
    const source = await addSource({ url: trimmed });
    if (source) {
      setUrl('');
      setNotice(`已订阅「${sourceName(source)}」。`);
    }
  };

  const sourceError =
    addSource.error ||
    refreshBatch.error ||
    removeSource.error ||
    renameSource.error ||
    sources.error;
  const error = markRead.error || toggleSaved.error || articles.error || spaces.error;
  const canRefresh = Boolean(fetcher && !refreshing);
  const canAct = Boolean(selected?.item.sourceId);
  const move = (direction: number) => {
    const next = navigationEntries[selectedIndex < 0 ? 0 : selectedIndex + direction];
    if (next) selectEntry(next);
  };

  return (
    <div className="world" data-pane={pane}>
      <nav className="world-mobile-nav" aria-label="世界分区">
        <button
          type="button"
          className="btn btn--ghost"
          aria-pressed={pane === 'sources'}
          onClick={() => setPane('sources')}
        >
          订阅
        </button>
        <button
          type="button"
          className="btn btn--ghost"
          aria-pressed={pane === 'list'}
          onClick={() => setPane('list')}
        >
          时间轴
        </button>
        <button
          type="button"
          className="btn btn--ghost"
          aria-pressed={pane === 'reader'}
          onClick={() => setPane('reader')}
          disabled={!selected}
        >
          阅读
        </button>
      </nav>
      <aside className="world-pane world-pane--sources">
        <header className="world-brand">
          <h1>世界</h1>
          <button
            type="button"
            className="btn btn--ghost btn--icon"
            title="刷新所有订阅"
            aria-label="刷新所有订阅"
            disabled={!canRefresh || !sourceList.length}
            onClick={() => void runRefresh(sourceList, 'all')}
          >
            <SyncIcon size={18} />
          </button>
        </header>
        <button
          type="button"
          className="world-source-button world-source-button--all"
          aria-pressed={!sourceId}
          onClick={() => chooseSource(null)}
        >
          <span>全部订阅</span>
          <span className="world-count">
            {entries.filter((entry) => !entry.state?.read).length}
          </span>
        </button>
        <div className="world-source-section">
          <h2>订阅源</h2>
          <span className="world-count">{sourceList.length}</span>
        </div>
        <form
          className="world-add"
          onSubmit={(event) => {
            event.preventDefault();
            void submit();
          }}
        >
          <input
            data-testid="add-source-url"
            aria-label="订阅源地址"
            value={url}
            onChange={(event) => setUrl(event.target.value)}
            placeholder="RSS / Atom / JSON Feed"
          />
          <button
            type="submit"
            className="btn btn--primary"
            disabled={!fetcher || addSource.pending}
            aria-label="添加订阅"
            data-testid="add-source-submit"
          >
            <PlusIcon size={16} />
          </button>
        </form>
        {fetcher && !fetcher.capabilities.corsBypass && (
          <p className="world-hint">浏览器受跨域限制，部分订阅需使用桌面版。</p>
        )}
        {!sourceList.length && !sources.loading && (
          <p className="world-hint">添加订阅地址，接收新内容。</p>
        )}
        {refreshing && (
          <p className="world-hint" role="status">
            正在刷新订阅…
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
            const group = sourceList.filter((source) => (source.format ?? source.kind) === kind);
            if (!group.length) return null;
            return (
              <section className="world-source-group" key={kind}>
                <h3>{label}</h3>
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
                              抓取失败
                            </small>
                          )}
                        </span>
                        <span className="world-count">{unreadBySource.get(source.id) ?? 0}</span>
                      </button>
                      <details className="world-source-menu">
                        <summary aria-label={`管理 ${sourceName(source)}`}>···</summary>
                        <div className="world-source-menu-body">
                          <p>
                            {source.lastError ||
                              (source.lastSuccessfulFetchAt
                                ? `更新于 ${new Date(source.lastSuccessfulFetchAt).toLocaleString('zh-CN')}`
                                : '尚未抓取')}
                          </p>
                          <button
                            type="button"
                            className="btn btn--ghost"
                            disabled={!canRefresh}
                            onClick={() => void runRefresh([source], source.id)}
                          >
                            <SyncIcon size={15} /> 刷新
                          </button>
                          <button
                            type="button"
                            className="btn btn--ghost"
                            onClick={async () => {
                              const next = window.prompt('重命名订阅源', source.title);
                              if (next?.trim()) await renameSource(source.id, next.trim());
                            }}
                          >
                            重命名
                          </button>
                          <button
                            type="button"
                            className="btn btn--ghost editor__danger"
                            onClick={async () => {
                              if (!window.confirm(`删除订阅「${sourceName(source)}」？`)) return;
                              await removeSource(source.id);
                              if (sourceId === source.id) chooseSource(null);
                            }}
                          >
                            <TrashIcon size={15} /> 删除订阅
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
      <section className="world-pane world-pane--list" aria-label="时间轴">
        <header className="world-list-header">
          <div className="world-list-heading">
            <h2>{activeSource ? sourceName(activeSource) : '时间轴'}</h2>
            <span className="world-count">{filtered.length} 篇</span>
          </div>
          <div className="world-tabs" role="tablist" aria-label="文章状态">
            {(Object.keys(FILTERS) as Filter[]).map((value) => (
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
                {FILTERS[value]} <span>{counts[value]}</span>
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
              placeholder="搜索标题、作者、来源"
              aria-label="搜索文章"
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
              {oldest ? '最早优先 ↑' : '最新优先 ↓'}
            </button>
            <button
              type="button"
              className="btn btn--ghost"
              aria-pressed={compact}
              onClick={() => setCompact(!compact)}
            >
              {compact ? '显示摘要' : '紧凑列表'}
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
            const label = dayLabel(date);
            const previous = visible[index - 1];
            return (
              <li className="world-feed-block" key={entry.item.id}>
                {(!previous || dayLabel(articleDate(previous)) !== label) && (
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
                        aria-label={entry.state?.read ? '已读' : '未读'}
                      />
                      <span>{getSourceTitle(entry)}</span>
                      <time dateTime={date.toISOString()}>
                        {date.toLocaleTimeString('zh-CN', { hour: '2-digit', minute: '2-digit' })}
                      </time>
                    </div>
                    <h3>{entry.item.title || '未命名文章'}</h3>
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
                      {entry.state?.saved ? '★ 已收藏' : '☆ 收藏'}
                    </button>
                    {entry.state?.savedNodeId && (
                      <span className="world-hint">
                        <LibraryIcon size={13} /> 已入库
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
                加载更多文章（剩余 {filtered.length - visible.length} 篇）
              </button>
            </li>
          )}
        </ul>
        {!filtered.length && (
          <p className="world-empty">
            {articles.loading
              ? '正在读取本地文章…'
              : search
                ? '未找到匹配的文章。'
                : filter === 'saved'
                  ? '还没有收藏文章。'
                  : filter === 'unread'
                    ? '没有未读文章。'
                    : '还没有文章，添加或刷新订阅。'}
          </p>
        )}
      </section>
      <section className="world-pane world-pane--reader" aria-label="文章阅读">
        {selected ? (
          <>
            <div className="world-reader-toolbar">
              <button type="button" className="btn btn--ghost" onClick={() => setPane('list')}>
                ‹ 时间轴
              </button>
              <div>
                <button
                  type="button"
                  className="btn btn--ghost"
                  onClick={() => move(-1)}
                  disabled={selectedIndex <= 0}
                >
                  上一篇
                </button>
                <button
                  type="button"
                  className="btn btn--ghost"
                  onClick={() => move(1)}
                  disabled={
                    !navigationEntries.length || selectedIndex >= navigationEntries.length - 1
                  }
                >
                  下一篇
                </button>
              </div>
            </div>
            <article className="reader world-reader" ref={readerRef}>
              <header className="reader__header">
                <p className="reader__meta">
                  {getSourceTitle(selected)}
                  {selected.item.author && ` · ${selected.item.author}`} ·{' '}
                  {dayLabel(articleDate(selected))}
                </p>
                <h1 className="reader__title" data-testid="reader-title">
                  {selected.item.title || '未命名文章'}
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
                    {selected.state?.saved ? '取消收藏' : '收藏'}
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
                    {selected.state?.read ? '标为未读' : '标为已读'}
                  </button>
                  {selected.item.link && /^https?:\/\//i.test(selected.item.link) && (
                    <a
                      className="btn btn--ghost"
                      href={selected.item.link}
                      target="_blank"
                      rel="noopener noreferrer"
                    >
                      <LinkIcon size={15} /> 打开原文
                    </a>
                  )}
                </div>
                <div className="world-library-actions">
                  <select
                    aria-label="书房空间"
                    value={spaceId}
                    onChange={(event) => setSpaceId(event.target.value)}
                  >
                    <option value="">未归类</option>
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
                      if (result) setLibraryNotice('文章引用已存到书房。');
                    }}
                  >
                    <LibraryIcon size={15} />{' '}
                    {selected.state?.savedNodeId ? '加入空间' : '存到书房'}
                  </button>
                  {selected.state?.savedNodeId && onNavigate && (
                    <button
                      type="button"
                      className="btn btn--ghost"
                      onClick={() =>
                        onNavigate('library', selected.state?.savedNodeId ?? undefined)
                      }
                    >
                      查看书房 ↗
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
                  <p className="reader__fallback">订阅未提供正文，打开原文阅读全文。</p>
                )}
              </div>
            </article>
          </>
        ) : (
          <div className="reader__empty">
            <div>
              <h2>阅读</h2>
              <p className="world-hint">从时间轴中打开文章。</p>
            </div>
          </div>
        )}
      </section>
    </div>
  );
}
