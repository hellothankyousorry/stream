import { useMemo, useState } from 'react';
import type { Route } from '../lib/router';
import { useMutation, useQuery } from '../lib/hooks';
import { ArrowIcon, NoteIcon } from '../components/icons';

function greeting(hour: number): string {
  if (hour < 5) return '夜深了';
  if (hour < 11) return '早上好';
  if (hour < 14) return '中午好';
  if (hour < 18) return '下午好';
  return '晚上好';
}

function relative(timestamp: number): string {
  const diff = Date.now() - timestamp;
  const minutes = Math.round(diff / 60000);
  if (minutes < 1) return '刚刚';
  if (minutes < 60) return `${minutes} 分钟前`;
  const hours = Math.round(minutes / 60);
  if (hours < 24) return `${hours} 小时前`;
  const days = Math.round(hours / 24);
  return days < 30 ? `${days} 天前` : new Date(timestamp).toLocaleDateString('zh-CN');
}

export function HomeView({ onNavigate }: { onNavigate: (route: Route) => void }) {
  const [draft, setDraft] = useState('');
  const stats = useQuery((store) => store.stats());
  const notes = useQuery((store) => store.listNotes());
  const spaces = useQuery((store) => store.listSpaces());
  const settings = useQuery((store) => store.getSettings());

  const capture = useMutation(async (store, text: string) => {
    await store.createNote({ title: text.split('\n')[0]?.slice(0, 60) || '未命名笔记', text });
  });

  const now = useMemo(() => new Date(), []);
  const recent = (notes.data ?? []).slice(0, 5);

  const submit = async () => {
    const text = draft.trim();
    if (text === '') return;
    await capture(text);
    setDraft('');
  };

  return (
    <div className="page">
      <header className="page__header">
        <div>
          <p className="eyebrow">
            {now.toLocaleDateString('zh-CN', { month: 'long', day: 'numeric', weekday: 'long' })}
          </p>
          <h1>{greeting(now.getHours())}，这里是你的 Stream</h1>
          <p className="lede">
            信息先到你手里，再决定去哪里。所有改动都写在这台设备上，不需要网络。
          </p>
        </div>
        <div className="device-chip" title="本机设备标识">
          <span className="dot dot--ok" />
          本地优先 · 已持久化
        </div>
      </header>

      <section className="capture">
        <textarea
          value={draft}
          onChange={(event) => setDraft(event.target.value)}
          onKeyDown={(event) => {
            if ((event.metaKey || event.ctrlKey) && event.key === 'Enter') void submit();
          }}
          placeholder="随手写点什么，⌘/Ctrl + Enter 存为笔记"
          rows={3}
        />
        <div className="capture__actions">
          <span className="hint">会先存进「笔记」，之后可以放进任意空间</span>
          <button
            type="button"
            className="btn btn--primary"
            onClick={submit}
            disabled={draft.trim() === ''}
          >
            存为笔记
          </button>
        </div>
      </section>

      <section className="stat-row">
        <button type="button" className="stat" onClick={() => onNavigate('library')}>
          <span className="stat__value">{stats.data?.spaces ?? '—'}</span>
          <span className="stat__label">空间</span>
        </button>
        <button type="button" className="stat" onClick={() => onNavigate('notes')}>
          <span className="stat__value">{stats.data?.notes ?? '—'}</span>
          <span className="stat__label">笔记</span>
        </button>
        <button type="button" className="stat" onClick={() => onNavigate('world')}>
          <span className="stat__value">{stats.data?.feedItems ?? '—'}</span>
          <span className="stat__label">阅读条目</span>
        </button>
        <div
          className="stat stat--muted"
          title="每次写入都会生成一条可同步的操作记录，本版本尚未连接远端"
        >
          <span className="stat__value">{stats.data?.ops ?? '—'}</span>
          <span className="stat__label">本地操作</span>
        </div>
      </section>

      <div className="columns">
        <section className="panel">
          <header className="panel__header">
            <h2>最近笔记</h2>
            <button type="button" className="link" onClick={() => onNavigate('notes')}>
              全部 <ArrowIcon size={14} />
            </button>
          </header>
          {recent.length === 0 ? (
            <p className="empty">还没有笔记。上面写一行就能开始。</p>
          ) : (
            <ul className="note-list">
              {recent.map((entry) => (
                <li key={entry.node.id}>
                  <button type="button" className="note-row" onClick={() => onNavigate('notes')}>
                    <NoteIcon size={16} />
                    <span className="note-row__title">{entry.node.title || '未命名笔记'}</span>
                    <span className="note-row__meta">{relative(entry.note.updatedAt)}</span>
                  </button>
                </li>
              ))}
            </ul>
          )}
        </section>

        <section className="panel">
          <header className="panel__header">
            <h2>空间一览</h2>
            <span className="badge">{spaces.data?.length ?? 0}</span>
          </header>
          <ul className="space-list">
            {(spaces.data ?? []).slice(0, 6).map((space) => (
              <li key={space.id}>
                <button type="button" className="space-pill" onClick={() => onNavigate('library')}>
                  {space.name}
                  <span className="space-pill__count">
                    {space.container.acceptsNodes ? '可放内容' : '仅容器'}
                  </span>
                </button>
              </li>
            ))}
          </ul>
          <div className="panel__footer">
            <span className="hint">
              AI {settings.data?.aiEnabled ? '已开启' : '已关闭'} · 不影响读写
            </span>
            <button type="button" className="link" onClick={() => onNavigate('ai')}>
              AI 设置 <ArrowIcon size={14} />
            </button>
          </div>
        </section>
      </div>
    </div>
  );
}
