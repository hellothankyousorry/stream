import { useState } from 'react';
import type { Route } from '../lib/router';
import { useMutation, useQuery } from '../lib/hooks';
import { ArrowIcon, NoteIcon } from '../components/icons';
import './home.css';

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

export function HomeView({ onNavigate }: { onNavigate: (route: Route, arg?: string) => void }) {
  const [draft, setDraft] = useState('');
  const stats = useQuery((store) => store.stats());
  const notes = useQuery((store) => store.listNotes());
  const spaces = useQuery((store) => store.listSpaces());
  const settings = useQuery((store) => store.getSettings());

  const capture = useMutation(async (store, text: string) => {
    return store.createNote({ title: text.split('\n')[0]?.slice(0, 60) || '未命名笔记', text });
  });

  const recent = (notes.data ?? []).slice(0, 5);

  const submit = async () => {
    const text = draft.trim();
    if (text === '') return;
    if (capture.pending) return;
    const saved = await capture(text);
    if (saved) setDraft((current) => (current === draft ? '' : current));
  };

  return (
    <div className="page home-page">
      <header className="home-page__header">
        <h1>首页</h1>
        <span className="home-page__state">
          <span className="dot dot--ok" /> 本地工作区
        </span>
      </header>

      <section className="capture" aria-label="快速笔记">
        <textarea
          value={draft}
          onChange={(event) => setDraft(event.target.value)}
          onKeyDown={(event) => {
            if (
              !event.nativeEvent.isComposing &&
              (event.metaKey || event.ctrlKey) &&
              event.key === 'Enter'
            ) {
              event.preventDefault();
              void submit();
            }
          }}
          aria-label="快速笔记正文"
          placeholder="快速笔记"
          rows={3}
        />
        <div className="capture__actions">
          <span className="hint">Ctrl / ⌘ + Enter</span>
          <button
            type="button"
            className="btn btn--primary"
            onClick={submit}
            disabled={draft.trim() === '' || capture.pending}
          >
            {capture.pending ? '保存中…' : '存为笔记'}
          </button>
        </div>
        {capture.error && (
          <p role="alert" className="error">
            保存失败，请重试。
          </p>
        )}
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
            <p className="empty">还没有笔记。</p>
          ) : (
            <ul className="note-list">
              {recent.map((entry) => (
                <li key={entry.node.id}>
                  <button
                    type="button"
                    className="note-row"
                    onClick={() => onNavigate('notes', entry.node.id)}
                  >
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
            <span className="hint">AI {settings.data?.aiEnabled ? '已开启' : '已关闭'}</span>
            <button type="button" className="link" onClick={() => onNavigate('ai')}>
              AI 设置 <ArrowIcon size={14} />
            </button>
          </div>
        </section>
      </div>
    </div>
  );
}
