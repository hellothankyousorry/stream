import { lazy, Suspense, useEffect, useMemo, useRef, useState } from 'react';
import type { EditorView } from '@codemirror/view';
import { linksTo, noteExcerpt } from '@stream/core';
import { useMutation, useQuery } from '../lib/hooks';
import type { Route } from '../lib/router';
import { resolvePlatform } from '../platform';
import {
  DownloadIcon,
  ImageIcon,
  LibraryIcon,
  NoteIcon,
  PaperclipIcon,
  PlusIcon,
  TrashIcon,
  UploadIcon,
} from '../components/icons';
import type { NoteCandidate } from '../notes/editor';

// The editor pulls in CodeMirror 6 + KaTeX (~250 KB gzipped). It is only needed
// inside the Notes view, so it is loaded on demand to keep the main bundle small.
const NoteEditor = lazy(() => import('../notes/editor').then((m) => ({ default: m.NoteEditor })));
import {
  attachmentImage,
  attachmentLink,
  isImageMime,
  prepareAttachment,
} from '../notes/attachments';

const AUTOSAVE_MS = 600;

/**
 * A note's title is the single visible field that is not Markdown, so it keeps
 * its own input. The body is the editor. Both feed the same merged autosave so
 * typing a title and then a body inside one debounce window cannot drop either
 * (the bug that motivated the `pending` merge in the first place).
 */
export function NotesView({
  initialNodeId,
  onNavigate,
}: {
  initialNodeId?: string | null;
  onNavigate?: (route: Route, arg?: string) => void;
}) {
  const notes = useQuery((store) => store.listNotes());
  const [selectedId, setSelectedId] = useState<string | null>(initialNodeId ?? null);
  const [title, setTitle] = useState('');
  const [text, setText] = useState('');
  const loadedFor = useRef<string | null>(null);
  const timer = useRef<number | null>(null);
  const editorRef = useRef<EditorView | null>(null);
  const fileImageRef = useRef<HTMLInputElement | null>(null);
  const fileAttachmentRef = useRef<HTMLInputElement | null>(null);
  const fileImportRef = useRef<HTMLInputElement | null>(null);
  const pending = useRef<{ title?: string; text?: string }>({});

  const create = useMutation((store) => store.createNote({ title: '未命名笔记', text: '' }));
  const save = useMutation((store, id: string, patch: { title?: string; text?: string }) =>
    store.updateNote(id, patch),
  );
  const remove = useMutation((store, id: string) => store.deleteNode(id));
  const addAttachment = useMutation(
    (
      store,
      nodeId: string,
      input: {
        fileName: string;
        mimeType: string;
        byteSize: number;
        sha256: string;
        blobKey: string;
      },
    ) => store.createAttachment({ ...input, nodeId }),
  );

  const entries = notes.data ?? [];
  const selectedEntry = entries.find((entry) => entry.node.id === selectedId) ?? null;

  const candidates = useMemo<NoteCandidate[]>(
    () => entries.map((entry) => ({ id: entry.node.id, title: entry.node.title })),
    [entries],
  );

  // Backlinks: every other note whose body links to the selected one.
  const backlinks = useMemo(() => {
    if (!selectedId) return [];
    return entries.filter(
      (entry) => entry.node.id !== selectedId && linksTo(entry.note.text, selectedId),
    );
  }, [entries, selectedId]);

  const attachments = useQuery(
    (store) => (selectedId ? store.listAttachments(selectedId) : Promise.resolve([])),
    [selectedId],
  );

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

  const flush = () => {
    if (!selectedId) return;
    const merged = pending.current;
    pending.current = {};
    if (Object.keys(merged).length > 0) void save(selectedId, merged);
  };

  const schedule = (patch: { title?: string; text?: string }) => {
    if (!selectedId) return;
    pending.current = { ...pending.current, ...patch };
    if (timer.current !== null) window.clearTimeout(timer.current);
    timer.current = window.setTimeout(flush, AUTOSAVE_MS);
  };

  const onCreate = async () => {
    flush();
    const result = await create();
    if (result) {
      loadedFor.current = result.node.id;
      pending.current = {};
      setSelectedId(result.node.id);
      setTitle(result.node.title);
      setText(result.note.text);
    }
  };

  const onDelete = async () => {
    if (!selectedId) return;
    if (!window.confirm('删除这条笔记？此操作不可撤销。')) return;
    flush();
    const currentIndex = entries.findIndex((entry) => entry.node.id === selectedId);
    await remove(selectedId);
    const next = entries.filter((entry) => entry.node.id !== selectedId);
    setSelectedId(next[Math.max(0, currentIndex - 1)]?.node.id ?? null);
  };

  const onTitleChange = (value: string) => {
    setTitle(value);
    schedule({ title: value });
  };

  const insertMarkdown = (fragment: string) => {
    const view = editorRef.current;
    if (!view) return;
    const { from, to } = view.state.selection.main;
    const insert = fragment.endsWith('\n') ? fragment : `${fragment}\n`;
    view.dispatch({
      changes: { from, to, insert },
      selection: { anchor: from + insert.length },
    });
    view.focus();
  };

  /** Reads a chosen file, stores it, and inserts the Markdown that references it. */
  const ingestFile = async (file: File | null, asImage: boolean) => {
    if (!file || !selectedId) return;
    const prepared = await prepareAttachment(file);
    // Bytes first, then the row: the UI must never reference bytes that are not
    // stored, nor a row whose bytes are not.
    const platform = await resolvePlatform();
    const attachment = await addAttachment(selectedId, {
      fileName: prepared.fileName,
      mimeType: prepared.mimeType,
      byteSize: prepared.bytes.length,
      sha256: prepared.sha256,
      blobKey: prepared.blobKey,
    });
    if (!attachment) return;
    await platform.attachments.put({ id: attachment.id, bytes: prepared.bytes });
    const markdown =
      asImage && isImageMime(prepared.mimeType)
        ? attachmentImage(attachment.id, prepared.fileName)
        : attachmentLink(attachment.id, prepared.fileName);
    insertMarkdown(markdown);
  };

  const onExport = async () => {
    if (!selectedEntry) return;
    const body = `# ${selectedEntry.node.title}\n\n${selectedEntry.note.text}\n`;
    const platform = await resolvePlatform();
    const name = `${selectedEntry.node.title.replace(/[\\/:*?"<>|]/g, '_') || '笔记'}.md`;
    await platform.saveFile(new TextEncoder().encode(body), name, 'text/markdown');
  };

  const onImport = async (file: File | null) => {
    if (!file) return;
    const raw = await file.text();
    // First line `# Title` becomes the note title; the rest is the body.
    const match = /^#\s+(.+)$/m.exec(raw);
    const title = match?.[1]?.trim() || file.name.replace(/\.md$/i, '') || '导入的笔记';
    const body = match
      ? raw.slice(raw.indexOf(match[0]) + match[0].length).replace(/^\n/, '')
      : raw;
    flush();
    const result = await create();
    if (!result) return;
    await save(result.node.id, { title, text: body });
    loadedFor.current = result.node.id;
    pending.current = {};
    setSelectedId(result.node.id);
    setTitle(title);
    setText(body);
  };

  const list = entries.slice().sort((a, b) => (a.note.updatedAt < b.note.updatedAt ? 1 : -1));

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
          {list.map((entry) => (
            <li key={entry.node.id}>
              <button
                type="button"
                className={`notes__item${selectedId === entry.node.id ? ' is-active' : ''}`}
                onClick={() => {
                  flush();
                  setSelectedId(entry.node.id);
                }}
              >
                <span className="notes__title">{entry.node.title || '未命名笔记'}</span>
                <span className="notes__preview">{noteExcerpt(entry.note.text) || '空白笔记'}</span>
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
              onChange={(event) => onTitleChange(event.target.value)}
            />
            <div className="editor__meta">
              <NoteIcon size={14} />
              自动保存 · {save.pending ? '保存中…' : '已保存到本机'}
            </div>

            <div className="editor__toolbar">
              <button
                type="button"
                className="btn btn--ghost btn--small"
                onClick={() => fileImageRef.current?.click()}
              >
                <ImageIcon size={15} /> 图片
              </button>
              <button
                type="button"
                className="btn btn--ghost btn--small"
                onClick={() => fileAttachmentRef.current?.click()}
              >
                <PaperclipIcon size={15} /> 附件
              </button>
              <span className="editor__toolbar-spacer" />
              <button
                type="button"
                className="btn btn--ghost btn--small"
                onClick={() => fileImportRef.current?.click()}
              >
                <UploadIcon size={15} /> 导入
              </button>
              <button type="button" className="btn btn--ghost btn--small" onClick={onExport}>
                <DownloadIcon size={15} /> 导出
              </button>
              {onNavigate && (
                <button
                  type="button"
                  className="btn btn--ghost btn--small"
                  onClick={() => onNavigate('library', selectedId ?? undefined)}
                  title="管理这条笔记所属的空间"
                  data-testid="manage-in-library"
                >
                  <LibraryIcon size={15} /> 书房
                </button>
              )}
              <button
                type="button"
                className="btn btn--ghost btn--small editor__danger"
                onClick={onDelete}
                title="删除笔记"
              >
                <TrashIcon size={15} />
              </button>
            </div>

            <Suspense fallback={<div className="editor__loading" />}>
              <NoteEditor
                value={text}
                candidates={candidates}
                onChange={(markdown) => {
                  setText(markdown);
                  schedule({ text: markdown });
                }}
                editorRef={editorRef}
              />
            </Suspense>

            {(backlinks.length > 0 || (attachments.data?.length ?? 0) > 0) && (
              <div className="editor__footer">
                {backlinks.length > 0 && (
                  <div className="editor__footer-section">
                    <h3>反向链接</h3>
                    <ul className="backlinks">
                      {backlinks.map((entry) => (
                        <li key={entry.node.id}>
                          <button
                            type="button"
                            className="backlinks__item"
                            onClick={() => {
                              flush();
                              setSelectedId(entry.node.id);
                            }}
                          >
                            {entry.node.title || '未命名笔记'}
                          </button>
                        </li>
                      ))}
                    </ul>
                  </div>
                )}
                {(attachments.data?.length ?? 0) > 0 && (
                  <div className="editor__footer-section">
                    <h3>附件</h3>
                    <ul className="attachment-list">
                      {(attachments.data ?? []).map((attachment) => (
                        <AttachmentRow
                          key={attachment.id}
                          id={attachment.id}
                          name={attachment.fileName}
                          mime={attachment.mimeType}
                          size={attachment.byteSize}
                        />
                      ))}
                    </ul>
                  </div>
                )}
              </div>
            )}

            {save.error && <p className="error">{save.error}</p>}

            <input
              ref={fileImageRef}
              type="file"
              accept="image/*"
              hidden
              onChange={(e) => {
                void ingestFile(e.target.files?.[0] ?? null, true);
                e.target.value = '';
              }}
            />
            <input
              ref={fileAttachmentRef}
              type="file"
              hidden
              onChange={(e) => {
                void ingestFile(e.target.files?.[0] ?? null, false);
                e.target.value = '';
              }}
            />
            <input
              ref={fileImportRef}
              type="file"
              accept=".md,text/markdown,text/plain"
              hidden
              onChange={(e) => {
                void onImport(e.target.files?.[0] ?? null);
                e.target.value = '';
              }}
            />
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

function AttachmentRow({
  id,
  name,
  mime,
  size,
}: {
  id: string;
  name: string;
  mime: string;
  size: number;
}) {
  const [url, setUrl] = useState<string | null>(null);

  useEffect(() => {
    let cancelled = false;
    let objectUrl: string | null = null;
    void resolvePlatform()
      .then((platform) => platform.attachments.url(id))
      .then((resolved) => {
        if (cancelled || !resolved) return;
        objectUrl = resolved;
        setUrl(resolved);
      });
    return () => {
      cancelled = true;
      if (objectUrl) {
        void resolvePlatform().then((platform) => platform.attachments.release(objectUrl!));
      }
    };
  }, [id]);

  const formattedSize =
    size < 1024
      ? `${size} B`
      : size < 1024 * 1024
        ? `${(size / 1024).toFixed(1)} KB`
        : `${(size / 1024 / 1024).toFixed(1)} MB`;

  return (
    <li className="attachment-row">
      {isImageMime(mime) && url ? (
        <img className="attachment-row__thumb" src={url} alt={name} />
      ) : (
        <span className="attachment-row__icon">
          <PaperclipIcon size={14} />
        </span>
      )}
      <span className="attachment-row__name" title={name}>
        {name}
      </span>
      <span className="attachment-row__size">{formattedSize}</span>
    </li>
  );
}
