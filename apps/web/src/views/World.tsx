import { useEffect, useMemo, useRef, useState } from 'react';
import type { Source } from '@stream/core';
import { resolvePlatform } from '../platform';
import { useMutation, useQuery } from '../lib/hooks';
import type { Route } from '../lib/router';
import { PlusIcon, SyncIcon, TrashIcon, LinkIcon, LibraryIcon } from '../components/icons';
import { addSourceByFetch, refreshSource } from '../world/refresh';
import { sanitizeHtml, isBlankHtml } from '../world/sanitize';
import type { FeedFetcher } from '../platform/types';

type Filter = 'all' | 'unread' | 'saved';

function timeAgo(timestamp: number | null): string {
  if (!timestamp) return '';
  const seconds = Math.floor((Date.now() - timestamp) / 1000);
  if (seconds < 60) return '刚刚';
  const minutes = Math.floor(seconds / 60);
  if (minutes < 60) return `${minutes} 分钟前`;
  const hours = Math.floor(minutes / 60);
  if (hours < 24) return `${hours} 小时前`;
  return `${Math.floor(hours / 24)} 天前`;
}

function fullDate(timestamp: number | null): string {
  if (!timestamp) return '';
  return new Date(timestamp).toLocaleString('zh-CN', {
    year: 'numeric',
    month: 'long',
    day: 'numeric',
    hour: '2-digit',
    minute: '2-digit',
  });
}

export function WorldView({
  initialRef,
  onNavigate,
}: {
  initialRef?: string | null;
  onNavigate?: (route: Route, arg?: string) => void;
}) {
  const sources = useQuery((store) => store.listSources());
  const [filter, setFilter] = useState<Filter>('all');
  const articles = useQuery((store) => store.listFeedItems({ limit: 200, filter }), [filter]);
  const [selectedId, setSelectedId] = useState<string | null>(null);
  const [url, setUrl] = useState('');
  const [notice, setNotice] = useState<string | null>(null);
  // Deep link `#/world/<sourceId>:<externalId>`: resolve to the local item once
  // articles are loaded. One-shot so a later filter change does not re-select.
  const resolvedRef = useRef<string | null>(null);

  // A feed fetcher is resolved once; it differs between web (CORS-bound) and
  // desktop (Rust command, not CORS-bound).
  const [fetcher, setFetcher] = useState<FeedFetcher | null>(null);
  useEffect(() => {
    let cancelled = false;
    resolvePlatform()
      .then((platform) => {
        if (!cancelled) setFetcher(platform.feedFetcher);
      })
      .catch(() => {
        // A missing platform is reported by the disabled add/refresh controls.
      });
    return () => {
      cancelled = true;
    };
  }, []);

  const addSource = useMutation(async (store, input: { url: string }) => {
    if (!fetcher) throw new Error('抓取能力尚未就绪');
    return addSourceByFetch(store, fetcher, input);
  });
  const refresh = useMutation(async (store, source: Source) => {
    if (!fetcher) throw new Error('抓取能力尚未就绪');
    return refreshSource(store, fetcher, source);
  });
  const removeSource = useMutation((store, id: string) => store.removeSource(id));
  const markRead = useMutation((store, sourceId: string, externalId: string, read: boolean) =>
    store.markArticleRead(sourceId, externalId, read),
  );
  const toggleSaved = useMutation((store, sourceId: string, externalId: string, saved: boolean) =>
    store.toggleArticleSaved(sourceId, externalId, saved),
  );
  const saveToLibrary = useMutation((store, sourceId: string, externalId: string) =>
    store.saveArticleToLibrary(sourceId, externalId),
  );
  const renameSource = useMutation((store, id: string, title: string) =>
    store.updateSource(id, { title }),
  );

  const entries = articles.data ?? [];
  const selected = useMemo(
    () => entries.find((entry) => entry.item.id === selectedId) ?? null,
    [entries, selectedId],
  );

  // Deep link: `#/world/<sourceId>:<externalId>` selects the matching article
  // once it is loaded. Runs once — a later filter change must not steal focus.
  useEffect(() => {
    if (!initialRef || resolvedRef.current === initialRef) return;
    resolvedRef.current = initialRef;
    const match = entries.find(
      (entry) =>
        entry.item.sourceId &&
        entry.item.externalId &&
        `${entry.item.sourceId}:${entry.item.externalId}` === initialRef,
    );
    if (match) setSelectedId(match.item.id);
  }, [initialRef, entries]);

  const submit = async () => {
    const trimmed = url.trim();
    if (trimmed === '') return;
    setNotice(null);
    try {
      const source = await addSource({ url: trimmed });
      setUrl('');
      if (source) setNotice(`已订阅「${source.title || source.url}」。`);
    } catch {
      // addSource.error carries the reason; nothing else to do here.
    }
  };

  const corsLimited = fetcher ? !fetcher.capabilities.corsBypass : false;

  return (
    <div className="page page--triple">
      {/* ------------------------------------------------ Sources ----- */}
      <aside className="world-pane world-pane--sources">
        <header className="world-pane__header">
          <h2>订阅源</h2>
          <span className="badge">{sources.data?.length ?? 0}</span>
        </header>

        <div className="capture capture--inline">
          <input
            data-testid="add-source-url"
            value={url}
            onChange={(event) => setUrl(event.target.value)}
            placeholder="粘贴 RSS / Atom / JSON Feed 地址"
            onKeyDown={(event) => {
              if (event.key === 'Enter') void submit();
            }}
          />
          <button
            type="button"
            className="btn btn--primary"
            onClick={() => void submit()}
            disabled={addSource.pending || !fetcher}
            aria-label="添加订阅"
            data-testid="add-source-submit"
          >
            <PlusIcon size={16} />
          </button>
        </div>
        {addSource.error && <p className="error world-pane__notice">{addSource.error}</p>}
        {notice && <p className="notice world-pane__notice">{notice}</p>}
        {corsLimited && (
          <p className="hint world-pane__notice">
            浏览器版受跨域限制，部分源无法直接抓取；桌面版可抓取全部公开源。
          </p>
        )}

        <ul className="source-list">
          {(sources.data ?? []).map((source) => (
            <li key={source.id} className="source-row" data-testid="source-row">
              <div className="source-row__main">
                <p className="source-row__title">{source.title || source.url}</p>
                <p className="source-row__url">
                  {source.lastError ? (
                    <span className="source-row__error">抓取失败：{source.lastError}</span>
                  ) : source.lastSuccessfulFetchAt ? (
                    `更新于 ${timeAgo(source.lastSuccessfulFetchAt)}`
                  ) : (
                    '尚未抓取'
                  )}
                </p>
              </div>
              <div className="source-row__actions">
                <button
                  type="button"
                  className="btn btn--ghost btn--icon"
                  onClick={async () => {
                    const result = await refresh(source);
                    if (result)
                      setNotice(`「${source.title || source.url}」读到 ${result.ingested} 条。`);
                  }}
                  disabled={refresh.pending || !fetcher}
                  title="刷新"
                  aria-label={`刷新 ${source.title || source.url}`}
                >
                  <SyncIcon size={15} />
                </button>
                <button
                  type="button"
                  className="btn btn--ghost btn--icon"
                  onClick={async () => {
                    const next = window.prompt('重命名订阅源（不影响原始来源信息）', source.title);
                    if (next !== null && next.trim() !== '')
                      await renameSource(source.id, next.trim());
                  }}
                  title="重命名"
                  aria-label={`重命名 ${source.title || source.url}`}
                >
                  <span aria-hidden>✎</span>
                </button>
                <button
                  type="button"
                  className="btn btn--ghost btn--icon editor__danger"
                  onClick={() => void removeSource(source.id)}
                  title="删除订阅"
                  aria-label={`删除 ${source.title || source.url}`}
                >
                  <TrashIcon size={15} />
                </button>
              </div>
            </li>
          ))}
        </ul>
        {(sources.data ?? []).length === 0 && (
          <p className="empty">还没有订阅。粘贴一个 RSS 地址试试。</p>
        )}
      </aside>

      {/* ------------------------------------------------ Articles ---- */}
      <section className="world-pane world-pane--list">
        <header className="world-pane__header world-pane__header--tabs">
          <div className="world-tabs" role="tablist">
            {(['all', 'unread', 'saved'] as const).map((value) => (
              <button
                key={value}
                type="button"
                role="tab"
                aria-selected={filter === value}
                className={`world-tab${filter === value ? ' is-active' : ''}`}
                onClick={() => setFilter(value)}
              >
                {value === 'all' ? '全部' : value === 'unread' ? '未读' : '已收藏'}
              </button>
            ))}
          </div>
        </header>

        <ul className="feed">
          {entries.map((entry) => (
            <li
              key={entry.item.id}
              className={`feed__item${entry.state?.read ? ' is-read' : ''}${
                selectedId === entry.item.id ? ' is-selected' : ''
              }`}
              data-testid="feed-item"
              onClick={() => {
                setSelectedId(entry.item.id);
                // Opening marks read, unless it is already saved-only browsing.
                if (!entry.state?.read && entry.item.sourceId) {
                  void markRead(entry.item.sourceId, entry.item.externalId, true);
                }
              }}
            >
              <div className="feed__head">
                <span className="feed__source">{entry.item.sourceTitle || '未知来源'}</span>
                <span className="feed__time">
                  {timeAgo(entry.item.publishedAt ?? entry.item.fetchedAt)}
                </span>
              </div>
              <h3 className="feed__title">{entry.item.title}</h3>
              {entry.item.summary && <p className="feed__summary">{entry.item.summary}</p>}
              {entry.state?.saved && <span className="badge badge--ok">已收藏</span>}
            </li>
          ))}
        </ul>
        {entries.length === 0 && (
          <p className="empty">
            {filter === 'saved'
              ? '还没有收藏任何文章。'
              : filter === 'unread'
                ? '没有未读文章。'
                : '还没有文章。添加订阅并刷新。'}
          </p>
        )}
      </section>

      {/* ------------------------------------------------ Reader ------ */}
      <section className="world-pane world-pane--reader">
        {selected ? (
          <article className="reader">
            <header className="reader__header">
              <p className="reader__meta">
                {selected.item.author ? `${selected.item.author} · ` : ''}
                {selected.item.sourceTitle || '未知来源'}
                {selected.item.publishedAt ? ` · ${fullDate(selected.item.publishedAt)}` : ''}
              </p>
              <h1 className="reader__title" data-testid="reader-title">
                {selected.item.title}
              </h1>
              <div className="reader__actions">
                {selected.item.link && (
                  <a
                    className="btn btn--ghost"
                    href={selected.item.link}
                    target="_blank"
                    rel="noopener noreferrer"
                  >
                    <LinkIcon size={15} /> 打开原文
                  </a>
                )}
                <button
                  type="button"
                  className="btn btn--ghost"
                  onClick={() => {
                    if (selected.item.sourceId) {
                      void toggleSaved(
                        selected.item.sourceId,
                        selected.item.externalId,
                        !selected.state?.saved,
                      );
                    }
                  }}
                  data-testid="toggle-saved"
                >
                  {selected.state?.saved ? '取消收藏' : '收藏'}
                </button>
                <button
                  type="button"
                  className="btn btn--ghost"
                  disabled={!selected.item.sourceId || !onNavigate}
                  onClick={async () => {
                    if (!selected.item.sourceId || !onNavigate) return;
                    await saveToLibrary(selected.item.sourceId, selected.item.externalId);
                    onNavigate('library');
                  }}
                  data-testid="save-to-library"
                >
                  <LibraryIcon size={15} /> 存到书房
                </button>
                <button
                  type="button"
                  className="btn btn--ghost"
                  onClick={() => {
                    if (selected.item.sourceId) {
                      void markRead(
                        selected.item.sourceId,
                        selected.item.externalId,
                        !selected.state?.read,
                      );
                    }
                  }}
                >
                  {selected.state?.read ? '标为未读' : '标为已读'}
                </button>
              </div>
            </header>

            <div className="reader__body">
              {selected.item.contentHtml && !isBlankHtml(selected.item.contentHtml) ? (
                // Feed HTML is untrusted input; sanitize before injecting.
                <div
                  className="reader__content"
                  dangerouslySetInnerHTML={{ __html: sanitizeHtml(selected.item.contentHtml) }}
                />
              ) : selected.item.summary ? (
                <p className="reader__fallback">{selected.item.summary}</p>
              ) : (
                <p className="reader__fallback">
                  该订阅只提供了摘要，没有正文。可点「打开原文」阅读全文。
                </p>
              )}
            </div>
          </article>
        ) : (
          <div className="reader__empty">
            <p className="empty">选择一篇文章开始阅读。</p>
          </div>
        )}
      </section>
    </div>
  );
}
