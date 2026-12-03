import { useEffect, useRef, useState } from 'react';
import { useMutation, useQuery } from '../lib/hooks';
import { NoteIcon, PlusIcon } from '../components/icons';

const AUTOSAVE_MS = 600;

export function NotesView() {
  const notes = useQuery((store) => store.listNotes());
  const [selectedId, setSelectedId] = useState<string | null>(null);
  const [title, setTitle] = useState('');
  const [text, setText] = useState('');
  const loadedFor = useRef<string | null>(null);
  const timer = useRef<number | null>(null);
  /**
   * Fields waiting to be saved. Merged rather than replaced: typing a title and
   * then a body inside the debounce window used to save only the body, silently
   * dropping the title. It is the kind of loss a local-first app must not have.
   */
  const pending = useRef<{ title?: string; text?: string }>({});

  const create = useMutation((store) => store.createNote({ title: '未命名笔记', text: '' }));
  const save = useMutation((store, id: string, patch: { title?: string; text?: string }) =>
    store.updateNote(id, patch),
  );

  const entries = notes.data ?? [];

  // Load a note into the editor when the selection changes (not on every save).
  useEffect(() => {
    const entry = entries.find((item) => item.node.id === selectedId);
    if (!entry || loadedFor.current === entry.node.id) return;
    loadedFor.current = entry.node.id;
    pending.current = {};
    setTitle(entry.node.title);
    setText(entry.note.text);
  }, [entries, selectedId]);

  useEffect(() => {
    if (selectedId === null && entries.length > 0) setSelectedId(entries[0]!.node.id);
  }, [entries, selectedId]);

  useEffect(() => {
    return () => {
      if (timer.current !== null) window.clearTimeout(timer.current);
    };
  }, []);

  const schedule = (patch: { title?: string; text?: string }) => {
    if (!selectedId) return;
    pending.current = { ...pending.current, ...patch };
    if (timer.current !== null) window.clearTimeout(timer.current);
    timer.current = window.setTimeout(() => {
      const merged = pending.current;
      pending.current = {};
      if (Object.keys(merged).length > 0) void save(selectedId, merged);
    }, AUTOSAVE_MS);
  };

  const onCreate = async () => {
    const result = await create();
    if (result) {
      loadedFor.current = result.node.id;
      pending.current = {};
      setSelectedId(result.node.id);
      setTitle(result.node.title);
      setText(result.note.text);
    }
  };

  return (
    <div className="page page--split">
      <aside className="sidebar">
        <header className="sidebar__header">
          <h1>笔记</h1>
          <button type="button" className="icon-btn" onClick={onCreate} title="新建笔记">
            <PlusIcon />
          </button>
        </header>
        <p className="hint sidebar__hint">写完就存在本机，随时可以放进书房。</p>
        <ul className="notes">
          {entries.map((entry) => (
            <li key={entry.node.id}>
              <button
                type="button"
                className={`notes__item${selectedId === entry.node.id ? ' is-active' : ''}`}
                onClick={() => setSelectedId(entry.node.id)}
              >
                <span className="notes__title">{entry.node.title || '未命名笔记'}</span>
                <span className="notes__preview">
                  {entry.note.text.replace(/[#*`>]/g, '').slice(0, 60) || '空白笔记'}
                </span>
                <span className="notes__meta">
                  {entry.note.wordCount} 字 ·{' '}
                  {new Date(entry.note.updatedAt).toLocaleDateString('zh-CN')}
                </span>
              </button>
            </li>
          ))}
        </ul>
        {entries.length === 0 && <p className="empty">还没有笔记。</p>}
      </aside>

      <section className="editor">
        {selectedId ? (
          <>
            <input
              className="editor__title"
              value={title}
              placeholder="标题"
              onChange={(event) => {
                setTitle(event.target.value);
                schedule({ title: event.target.value });
              }}
            />
            <div className="editor__meta">
              <NoteIcon size={14} />
              自动保存 · {save.pending ? '保存中…' : '已保存到本机'}
            </div>
            <textarea
              className="editor__body"
              value={text}
              placeholder="开始写…"
              onChange={(event) => {
                setText(event.target.value);
                schedule({ text: event.target.value });
              }}
            />
            {save.error && <p className="error">{save.error}</p>}
          </>
        ) : (
          <div className="editor__empty">
            <p>选择左侧的笔记，或者新建一条。</p>
          </div>
        )}
      </section>
    </div>
  );
}
