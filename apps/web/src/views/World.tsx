import { useState } from 'react';
import { parseFeed } from '@stream/feeds';
import type { Source } from '@stream/core';
import { useMutation, useQuery } from '../lib/hooks';
import { PlusIcon } from '../components/icons';

function timeAgo(timestamp: number | null): string {
  if (!timestamp) return '未知时间';
  const hours = Math.round((Date.now() - timestamp) / 3_600_000);
  if (hours < 1) return '刚刚';
  if (hours < 24) return `${hours} 小时前`;
  return `${Math.round(hours / 24)} 天前`;
}

export function WorldView() {
  const sources = useQuery((store) => store.listSources());
  const items = useQuery((store) => store.listFeedItems({ limit: 60 }));
  const spaces = useQuery((store) => store.listSpaces());
  const [url, setUrl] = useState('');
  const [kind, setKind] = useState<Source['kind']>('rss');
  const [notice, setNotice] = useState<string | null>(null);

  const addSource = useMutation((store, input: { url: string; kind: Source['kind'] }) =>
    store.addSource(input),
  );
  const refresh = useMutation(async (store, source: Source) => {
    const response = await fetch(source.url);
    if (!response.ok)
      throw new Error(`抓取失败（HTTP ${response.status}），可能是源站不允许跨域读取`);
    const feed = parseFeed(await response.text());
    for (const item of feed.items.slice(0, 25)) {
      await store.addFeedItem({
        sourceId: source.id,
        externalId: item.externalId,
        title: item.title,
        link: item.link,
        summary: item.summary,
        publishedAt: item.publishedAt,
        sourceTitle: source.title || feed.title,
        sourceUrl: source.url,
      });
    }
    return feed.items.length;
  });
  const markRead = useMutation((store, id: string, read: boolean) =>
    store.markFeedItemRead(id, read),
  );
  const saveToLibrary = useMutation((store, id: string, spaceId: string | null) =>
    store.saveFeedItemToLibrary(id, spaceId),
  );
  const removeSource = useMutation((store, id: string) => store.removeSource(id));

  const submit = async () => {
    if (url.trim() === '') return;
    await addSource({ url: url.trim(), kind });
    setUrl('');
    setNotice('订阅已添加，保存在本机。点「抓取」才会访问网络。');
  };

  return (
    <div className="page">
      <header className="page__header">
        <div>
          <p className="eyebrow">World</p>
          <h1>世界</h1>
          <p className="lede">
            RSS / Atom / JSON Feed 是一等来源。其他站点通过连接器进入，原文链接永远保留。
          </p>
        </div>
      </header>

      <section className="capture capture--inline">
        <input
          value={url}
          onChange={(event) => setUrl(event.target.value)}
          placeholder="粘贴订阅地址，例如 https://example.com/feed.xml"
          onKeyDown={(event) => {
            if (event.key === 'Enter') void submit();
          }}
        />
        <select value={kind} onChange={(event) => setKind(event.target.value as Source['kind'])}>
          <option value="rss">RSS</option>
          <option value="atom">Atom</option>
          <option value="jsonfeed">JSON Feed</option>
        </select>
        <button type="button" className="btn btn--primary" onClick={submit}>
          <PlusIcon size={16} /> 添加订阅
        </button>
      </section>
      {notice && <p className="notice">{notice}</p>}
      {addSource.error && <p className="error">{addSource.error}</p>}

      <div className="columns columns--wide">
        <section className="panel">
          <header className="panel__header">
            <h2>订阅源</h2>
            <span className="badge">{sources.data?.length ?? 0}</span>
          </header>
          <ul className="source-list">
            {(sources.data ?? []).map((source) => (
              <li key={source.id} className="source-row">
                <div>
                  <p className="source-row__title">{source.title || source.url}</p>
                  <p className="source-row__url">{source.url}</p>
                </div>
                <div className="source-row__actions">
                  <button
                    type="button"
                    className="btn btn--ghost"
                    onClick={async () => {
                      const count = await refresh(source);
                      if (typeof count === 'number')
                        setNotice(`从「${source.title || source.url}」读到 ${count} 条。`);
                    }}
                  >
                    抓取
                  </button>
                  <button
                    type="button"
                    className="btn btn--ghost"
                    onClick={() => void removeSource(source.id)}
                    aria-label="移除订阅"
                  >
                    移除
                  </button>
                </div>
              </li>
            ))}
          </ul>
          {refresh.error && <p className="error">{refresh.error}</p>}
          {(sources.data ?? []).length === 0 && (
            <p className="empty">还没有订阅。添加一个 RSS 地址试试。</p>
          )}
        </section>

        <section className="panel panel--flush">
          <header className="panel__header panel__header--padded">
            <h2>收件箱</h2>
            <span className="hint">按发布时间排序</span>
          </header>
          <ul className="feed">
            {(items.data ?? []).map((item) => (
              <li key={item.id} className={`feed__item${item.readAt ? ' is-read' : ''}`}>
                <div className="feed__head">
                  <span className="feed__source">{item.sourceTitle || '未知来源'}</span>
                  <span className="feed__time">{timeAgo(item.publishedAt ?? item.fetchedAt)}</span>
                </div>
                <h3 className="feed__title">{item.title}</h3>
                {item.summary && <p className="feed__summary">{item.summary}</p>}
                <div className="feed__actions">
                  {item.link && (
                    <a className="btn btn--ghost" href={item.link} target="_blank" rel="noreferrer">
                      原文
                    </a>
                  )}
                  <button
                    type="button"
                    className="btn btn--ghost"
                    onClick={() => void markRead(item.id, !item.readAt)}
                  >
                    {item.readAt ? '标为未读' : '标为已读'}
                  </button>
                  {item.savedNodeId ? (
                    <span className="badge badge--ok">已存入书房</span>
                  ) : (
                    <button
                      type="button"
                      className="btn btn--ghost"
                      onClick={() => void saveToLibrary(item.id, spaces.data?.[0]?.id ?? null)}
                    >
                      存到书房
                    </button>
                  )}
                </div>
              </li>
            ))}
          </ul>
          {(items.data ?? []).length === 0 && (
            <p className="empty">收件箱是空的。添加订阅后点「抓取」，或直接在这里阅读示例条目。</p>
          )}
        </section>
      </div>
    </div>
  );
}
