import { Suspense, lazy, useEffect, useMemo, useRef, useState } from 'react';
import { extractNoteLinks, linksTo, noteExcerpt } from '@stream/core';
import { useTranslation } from 'react-i18next';
import { useMutation, useQuery } from '../lib/hooks';
import type { Route } from '../lib/router';
import { resolvePlatform } from '../platform';
import {
  DownloadIcon,
  ImageIcon,
  LibraryIcon,
  PaperclipIcon,
  PlusIcon,
  SearchIcon,
  TrashIcon,
  UploadIcon,
} from '../components/icons';
import { BookIcon, PencilIcon } from '../notes/blocks/icons';
import type { BlockEditorHandle } from '../notes/blocks/BlockEditor';
import type { NoteCandidateView } from '../notes/blocks/BlockEditor';
import { attachmentLink, isImageMime, prepareAttachment } from '../notes/attachments';
import { emptyCanvasEnvelope } from '../canvas/document';
import { NoteHistory } from '../notes/NoteHistory';
import { NoteMemberships, NoteSpaceNavigation, noteSpaceRows } from '../notes/NoteOrganization';
import '../notes/notes-workspace.css';

// Both surfaces pull in the editor stack (ProseMirror, lowlight, KaTeX). They are
// loaded on demand so the rest of the app does not pay for them.
const BlockEditor = lazy(() =>
  import('../notes/blocks/BlockEditor').then((m) => ({ default: m.BlockEditor })),
);
const ReadingView = lazy(() =>
  import('../notes/ReadingView').then((m) => ({ default: m.ReadingView })),
);

const AUTOSAVE_MS = 600;

type Mode = 'edit' | 'read';

/**
 * Notes.
 *
 * The note's Markdown lives in `textRef`, not in state: the editor already owns
 * what is on screen, and re-rendering the whole view on every keystroke would
 * make typing cost more than it should. State holds what the *chrome* needs —
 * selection, title, mode, save status — and the autosave merges title and body
 * so a fast title-then-body edit cannot drop either.
 */
export function NotesView({
  initialNodeId,
  onNavigate,
}: {
  initialNodeId?: string | null;
  onNavigate?: (route: Route, arg?: string) => void;
}) {
  const { t } = useTranslation();
  const notes = useQuery((store) => store.listNotes({ all: true }));
  const organization = useQuery(async (store) => {
    const spaces = await store.listSpaces();
    const groups = await Promise.all(
      spaces.map(async (space) => ({ space, entries: await store.listNodesInSpace(space.id) })),
    );
    return { spaces, groups };
  });
  const [scope, setScope] = useState('all');
  const [selectedId, setSelectedId] = useState<string | null>(initialNodeId ?? null);
  const [title, setTitle] = useState('');
  const [mode, setMode] = useState<Mode>('edit');
  const [query, setQuery] = useState('');
  const [sort, setSort] = useState<'recent' | 'title'>('recent');
  const [showList, setShowList] = useState(!initialNodeId);
  const [focused, setFocused] = useState(false);
  const [dirty, setDirty] = useState(false);
  const [composing, setComposing] = useState(false);
  const [historyFor, setHistoryFor] = useState<string | null>(null);
  // Bumped after a save so the reading view picks up the saved Markdown without
  // making every keystroke a render.
  const [revision, setRevision] = useState(0);
  const loadedFor = useRef<string | null>(null);
  const timer = useRef<number | null>(null);
  const textRef = useRef('');
  const handleRef = useRef<BlockEditorHandle | null>(null);
  const fileImageRef = useRef<HTMLInputElement | null>(null);
  const fileAttachmentRef = useRef<HTMLInputElement | null>(null);
  const fileImportRef = useRef<HTMLInputElement | null>(null);
  /**
   * Pending writes are bound to the note they belong to, not to "whatever is
   * selected now". A debounced save that fires after the user switched notes (or
   * after the view remounted on a route change) would otherwise write one note's
   * text into another — a silent, destructive bug.
   */
  const pending = useRef<{ nodeId: string; patch: { title?: string; text?: string } } | null>(null);
  const flushing = useRef<Promise<boolean> | null>(null);
  const navigationVersion = useRef(0);
  const handledRoute = useRef<string | null>(initialNodeId ?? null);
  const observedRoute = useRef(initialNodeId);
  const requestedRoute = useRef<string | null>(null);

  const create = useMutation((store) =>
    store.createNote({ title: t('common.untitled'), text: '' }),
  );
  const save = useMutation(async (store, id: string, patch: { title?: string; text?: string }) => {
    await store.updateNote(id, patch);
    return true;
  });
  const remove = useMutation((store, id: string) => store.deleteNode(id));
  const attach = useMutation((store, id: string, spaceId: string) =>
    store.attachNodeToSpace(id, spaceId),
  );
  const createCanvas = useMutation((store) =>
    store.createCanvas({
      document: { ...emptyCanvasEnvelope() },
    }),
  );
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
  const spaceRows = useMemo(
    () => noteSpaceRows(organization.data?.spaces ?? []),
    [organization.data],
  );
  const memberships = useMemo(() => {
    const byNote = new Map<string, Set<string>>();
    for (const { space, entries: members } of organization.data?.groups ?? []) {
      for (const { node } of members) {
        if (node.type !== 'note') continue;
        const ids = byNote.get(node.id) ?? new Set<string>();
        ids.add(space.id);
        byNote.set(node.id, ids);
      }
    }
    return byNote;
  }, [organization.data]);
  const counts = useMemo(() => {
    const result = new Map<string, number>([
      ['all', entries.length],
      ['unfiled', 0],
    ]);
    for (const entry of entries) {
      const ids = memberships.get(entry.node.id);
      if (!ids?.size) result.set('unfiled', (result.get('unfiled') ?? 0) + 1);
      else for (const id of ids) result.set(id, (result.get(id) ?? 0) + 1);
    }
    return result;
  }, [entries, memberships]);
  const selectedEntry = entries.find((entry) => entry.node.id === selectedId) ?? null;

  const candidates = useMemo<NoteCandidateView[]>(
    () => entries.map((entry) => ({ id: entry.node.id, title: entry.node.title })),
    [entries],
  );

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

  useEffect(() => {
    const entry = entries.find((item) => item.node.id === selectedId);
    if (!entry || loadedFor.current === entry.node.id) return;
    loadedFor.current = entry.node.id;
    textRef.current = entry.note.text;
    setTitle(entry.node.title);
    setRevision((value) => value + 1);
  }, [entries, selectedId]);

  useEffect(() => {
    if (
      notes.data &&
      entries.length > 0 &&
      (!selectedId || !entries.some((entry) => entry.node.id === selectedId))
    ) {
      // A newly created document may be ahead of the async query refresh.
      if (selectedId && loadedFor.current === selectedId) return;
      setSelectedId(entries[0]!.node.id);
    }
  }, [entries, selectedId]);

  useEffect(() => {
    return () => {
      if (timer.current !== null) window.clearTimeout(timer.current);
    };
  }, []);

  /**
   * Writes whatever is pending, to the note it was typed in. On failure the
   * patch goes back into `pending` so the retry button (and the next keystroke)
   * can try again — text is never discarded because a write failed.
   */
  const flush = async () => {
    if (flushing.current) {
      if (!(await flushing.current)) return false;
    }
    const entry = pending.current;
    if (!entry) return true;
    pending.current = null;
    const request = (async () => {
      const result = await save(entry.nodeId, entry.patch);
      if (result === undefined) {
        const newer = pending.current;
        if (!newer || newer.nodeId === entry.nodeId) {
          pending.current = { nodeId: entry.nodeId, patch: { ...entry.patch, ...newer?.patch } };
        }
        return false;
      }
      setRevision((value) => value + 1);
      if (!pending.current) setDirty(false);
      return true;
    })();
    flushing.current = request;
    try {
      return await request;
    } finally {
      if (flushing.current === request) flushing.current = null;
    }
  };

  const flushAll = async () => {
    if (timer.current !== null) window.clearTimeout(timer.current);
    timer.current = null;
    while (pending.current || flushing.current) {
      if (!(await flush())) return false;
    }
    return true;
  };

  const onHistory = async () => {
    if (!selectedId) return;
    // Do not let an outstanding debounce overwrite the restored body later.
    if (!(await flushAll())) return;
    if (loadedFor.current !== selectedId) return;
    if (timer.current !== null) window.clearTimeout(timer.current);
    timer.current = null;
    setHistoryFor(selectedId);
  };

  const schedule = (patch: { title?: string; text?: string }) => {
    if (!selectedId) return;
    const current = pending.current;
    pending.current = {
      nodeId: selectedId,
      patch: current && current.nodeId === selectedId ? { ...current.patch, ...patch } : patch,
    };
    setDirty(true);
    if (timer.current !== null) window.clearTimeout(timer.current);
    timer.current = window.setTimeout(() => {
      timer.current = null;
      void flush();
    }, AUTOSAVE_MS);
  };

  const onCreate = async () => {
    if (composing || !(await flushAll())) return;
    const result = await create();
    if (result) {
      loadedFor.current = result.node.id;
      textRef.current = result.note.text;
      setSelectedId(result.node.id);
      setTitle(result.node.title);
      setRevision((value) => value + 1);
      setMode('edit');
      setShowList(false);
      setQuery('');
      const destination = spaceRows.find(
        ({ space }) => space.id === scope && space.container.acceptsNodes,
      );
      if (destination && !(await attach(result.node.id, destination.space.id))) setScope('all');
      handledRoute.current = result.node.id;
      if (onNavigate) onNavigate('notes', result.node.id);
    }
  };

  const openNote = async (nodeId: string, nextMode = mode, updateRoute = true) => {
    if (!entries.some((entry) => entry.node.id === nodeId)) return;
    const request = ++navigationVersion.current;
    if (composing || !(await flushAll()) || request !== navigationVersion.current) return;
    setHistoryFor(null);
    setMode(nextMode);
    setSelectedId(nodeId);
    setShowList(false);
    const spaces = memberships.get(nodeId);
    if (scope !== 'all' && (scope === 'unfiled' ? spaces?.size : !spaces?.has(scope)))
      setScope('all');
    if (!updateRoute) setQuery('');
    handledRoute.current = nodeId;
    if (updateRoute) onNavigate?.('notes', nodeId);
  };

  // The shell remains mounted across routes. Resolve each new deep link only
  // after the previous note's edits are durably saved and composition is finished.
  useEffect(() => {
    if (observedRoute.current !== initialNodeId) {
      observedRoute.current = initialNodeId;
      requestedRoute.current =
        initialNodeId && handledRoute.current !== initialNodeId ? initialNodeId : null;
    }
    const requested = requestedRoute.current;
    if (
      !requested ||
      composing ||
      save.error ||
      !entries.some((entry) => entry.node.id === requested)
    )
      return;
    void openNote(requested, 'edit', false).then(() => {
      if (requestedRoute.current === requested && handledRoute.current === requested)
        requestedRoute.current = null;
    });
  }, [initialNodeId, notes.data, composing, save.error]);

  const onDelete = async () => {
    if (!selectedId) return;
    if (!window.confirm(t('common.confirmDelete'))) return;
    if (composing || !(await flushAll())) return;
    const currentIndex = entries.findIndex((entry) => entry.node.id === selectedId);
    await remove(selectedId);
    const next = entries.filter((entry) => entry.node.id !== selectedId);
    const id = next[Math.max(0, currentIndex - 1)]?.node.id ?? null;
    setSelectedId(id);
    handledRoute.current = id;
    if (id) onNavigate?.('notes', id);
  };

  const onTitleChange = (value: string) => {
    setTitle(value);
    schedule({ title: value });
  };

  /** Reads a chosen file, stores it, and inserts the Markdown that references it. */
  const ingestFile = async (file: File | null, asImage: boolean) => {
    if (!file || !selectedId) return;
    const prepared = await prepareAttachment(file);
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
    if (asImage && isImageMime(prepared.mimeType)) {
      handleRef.current?.insertImage(`stream://attachment/${attachment.id}`, prepared.fileName);
      return;
    }
    handleRef.current?.insertMarkdown(attachmentLink(attachment.id, prepared.fileName));
  };

  const onCreateCanvas = async (): Promise<string | null> => {
    if (!(await flushAll())) return null;
    const entry = await createCanvas();
    return entry?.node.id ?? null;
  };

  const onOpenCanvas = (nodeId: string) => {
    void flushAll().then((saved) => {
      if (saved) onNavigate?.('canvas', nodeId);
    });
  };

  const onExport = async () => {
    if (!selectedEntry) return;
    const body = `# ${title}\n\n${textRef.current}\n`;
    const platform = await resolvePlatform();
    const name = `${title.replace(/[\\/:*?"<>|]/g, '_') || t('common.untitled')}.md`;
    await platform.saveFile(new TextEncoder().encode(body), name, 'text/markdown');
  };

  const onImport = async (file: File | null) => {
    if (!file) return;
    const raw = await file.text();
    const match = /^#\s+(.+)$/m.exec(raw);
    const nextTitle = match?.[1]?.trim() || file.name.replace(/\.md$/i, '') || t('common.untitled');
    const body = match
      ? raw.slice(raw.indexOf(match[0]) + match[0].length).replace(/^\n/, '')
      : raw;
    if (!(await flushAll())) return;
    const result = await create();
    if (!result) return;
    await save(result.node.id, { title: nextTitle, text: body });
    loadedFor.current = result.node.id;
    textRef.current = body;
    setSelectedId(result.node.id);
    setTitle(nextTitle);
    setRevision((value) => value + 1);
    setMode('edit');
    setScope('all');
    setShowList(false);
    handledRoute.current = result.node.id;
    onNavigate?.('notes', result.node.id);
  };

  const toggleMode = async () => {
    if (mode === 'edit') {
      if (composing || !(await flushAll())) return;
      setRevision((value) => value + 1);
      setMode('read');
      return;
    }
    setMode('edit');
  };

  const needle = query.trim().toLocaleLowerCase();
  const list = entries
    .filter(
      (entry) =>
        scope === 'all' ||
        (scope === 'unfiled'
          ? !memberships.get(entry.node.id)?.size
          : memberships.get(entry.node.id)?.has(scope)),
    )
    .filter(
      (entry) =>
        !needle || `${entry.node.title}\n${entry.note.text}`.toLocaleLowerCase().includes(needle),
    )
    .sort((a, b) =>
      sort === 'title'
        ? a.node.title.localeCompare(b.node.title)
        : b.note.updatedAt - a.note.updatedAt,
    );
  const outgoing = useMemo(() => extractNoteLinks(textRef.current), [revision, selectedId]);

  return (
    <div
      className={`page page--split notes-page${showList ? ' notes-page--list-open' : ''}${focused ? ' notes-page--focused' : ''}`}
      onCompositionStartCapture={() => setComposing(true)}
      onCompositionEndCapture={() => setComposing(false)}
      onKeyDownCapture={(event) => {
        if (
          event.key === 'Escape' &&
          focused &&
          !event.nativeEvent.isComposing &&
          !composing &&
          !event.currentTarget.querySelector(
            '.slash-menu, .wiki-link-menu, .note-picker, .math-popover, [role="dialog"]',
          )
        ) {
          event.preventDefault();
          event.stopPropagation();
          setFocused(false);
        }
      }}
    >
      <aside className="sidebar notes-sidebar">
        <header className="sidebar__header">
          <h1>{t('notes.title')}</h1>
          <button
            type="button"
            className="icon-btn"
            onClick={() => void onCreate()}
            title={t('notes.newNote')}
            aria-label={t('notes.newNote')}
          >
            <PlusIcon />
          </button>
        </header>
        <div className="notes-search">
          <SearchIcon size={16} />
          <input
            value={query}
            onChange={(event) => setQuery(event.target.value)}
            placeholder={t('notes.search')}
            aria-label={t('notes.search')}
          />
        </div>
        {organization.data && (
          <NoteSpaceNavigation rows={spaceRows} counts={counts} scope={scope} onScope={setScope} />
        )}
        {organization.error && (
          <p role="alert" className="error">
            {organization.error}
          </p>
        )}
        <div className="notes-list-controls">
          <span>{t('notes.resultCount', { count: list.length })}</span>
          <select
            aria-label={t('notes.sort')}
            value={sort}
            onChange={(event) => setSort(event.target.value === 'title' ? 'title' : 'recent')}
          >
            <option value="recent">{t('notes.sortRecent')}</option>
            <option value="title">{t('notes.sortTitle')}</option>
          </select>
        </div>
        <ul className="notes">
          {list.map((entry) => (
            <li key={entry.node.id}>
              <button
                type="button"
                className={`notes__item${selectedId === entry.node.id ? ' is-active' : ''}`}
                aria-current={selectedId === entry.node.id ? 'true' : undefined}
                onClick={() => void openNote(entry.node.id, 'edit')}
              >
                <span className="notes__title">{entry.node.title || t('common.untitled')}</span>
                <span className="notes__preview">
                  {noteExcerpt(entry.note.text) || t('notes.emptyNote')}
                </span>
                <span className="notes__meta">
                  {t('notes.wordCount', { count: entry.note.wordCount })} ·{' '}
                  {new Date(entry.note.updatedAt).toLocaleDateString()}
                </span>
              </button>
            </li>
          ))}
        </ul>
        {entries.length === 0 && <p className="empty">{t('notes.emptyList')}</p>}
        {entries.length > 0 && list.length === 0 && (
          <p className="empty">{t('notesOrg.noNotes')}</p>
        )}
      </aside>

      <section className={`note-surface note-surface--${mode}`}>
        <div className="note-workspace-nav">
          <button
            type="button"
            className="btn btn--ghost btn--small"
            aria-expanded={showList}
            onClick={() => setShowList((value) => !value)}
          >
            {t('notes.title')}
          </button>
        </div>
        {selectedId ? (
          <>
            <header className="note-head">
              <div className="note-head__main">
                {mode === 'edit' ? (
                  <input
                    className="note-title"
                    value={title}
                    placeholder={t('notes.titlePlaceholder')}
                    aria-label={t('notes.titlePlaceholder')}
                    onChange={(event) => onTitleChange(event.target.value)}
                  />
                ) : (
                  <h1 className="note-title note-title--static">{title || t('common.untitled')}</h1>
                )}
                <p className="note-meta" role="status">
                  {save.pending || (dirty && !save.error)
                    ? t('notes.saving')
                    : save.error
                      ? t('notes.saveFailed')
                      : t('notes.saved')}
                  {selectedEntry && (
                    <>
                      <span aria-hidden> · </span>
                      {t('notes.wordCount', { count: selectedEntry.note.wordCount })}
                    </>
                  )}
                </p>
              </div>
              {organization.data && selectedEntry && !focused && (
                <NoteMemberships
                  key={selectedEntry.node.id}
                  nodeId={selectedEntry.node.id}
                  memberships={memberships.get(selectedEntry.node.id) ?? new Set()}
                  rows={spaceRows}
                  scope={scope}
                  onMoved={setScope}
                />
              )}
              <div className="note-head__actions">
                <button
                  type="button"
                  className="btn btn--ghost btn--small note-focus-toggle"
                  aria-pressed={focused}
                  onClick={() => setFocused((value) => !value)}
                >
                  {t(focused ? 'notesOrg.exitFocus' : 'notes.focusMode')}
                </button>
                {save.error && (
                  <button
                    type="button"
                    className="btn btn--ghost btn--small"
                    onClick={() => void flush()}
                  >
                    {t('common.retry')}
                  </button>
                )}
                <button
                  type="button"
                  className="btn btn--ghost btn--small"
                  onClick={() => void onHistory()}
                  disabled={!selectedEntry || save.pending}
                >
                  {t('notes.history')}
                </button>
                <button
                  type="button"
                  className="btn btn--ghost btn--small"
                  onClick={() => void toggleMode()}
                  data-testid="toggle-mode"
                  aria-pressed={mode === 'read'}
                >
                  {mode === 'edit' ? <BookIcon /> : <PencilIcon />}
                  {mode === 'edit' ? t('notes.readMode') : t('notes.editMode')}
                </button>
                <span className="note-head__icon-row">
                  <button
                    type="button"
                    className="icon-btn"
                    onClick={() => fileImageRef.current?.click()}
                    title={t('notes.insertImage')}
                    aria-label={t('notes.insertImage')}
                  >
                    <ImageIcon size={15} />
                  </button>
                  <button
                    type="button"
                    className="icon-btn"
                    onClick={() => fileAttachmentRef.current?.click()}
                    title={t('notes.insertAttachment')}
                    aria-label={t('notes.insertAttachment')}
                  >
                    <PaperclipIcon size={15} />
                  </button>
                  <button
                    type="button"
                    className="icon-btn"
                    onClick={() => fileImportRef.current?.click()}
                    title={t('notes.importMarkdown')}
                    aria-label={t('notes.importMarkdown')}
                  >
                    <UploadIcon size={15} />
                  </button>
                  <button
                    type="button"
                    className="icon-btn"
                    onClick={() => void onExport()}
                    title={t('notes.exportMarkdown')}
                    aria-label={t('notes.exportMarkdown')}
                  >
                    <DownloadIcon size={15} />
                  </button>
                  {onNavigate && (
                    <button
                      type="button"
                      className="icon-btn"
                      onClick={() =>
                        void flushAll().then((saved) => {
                          if (saved) onNavigate('library', selectedId ?? undefined);
                        })
                      }
                      title={t('notes.manageInLibrary')}
                      aria-label={t('notes.manageInLibrary')}
                      data-testid="manage-in-library"
                    >
                      <LibraryIcon size={15} />
                    </button>
                  )}
                  <button
                    type="button"
                    className="icon-btn icon-btn--danger"
                    onClick={() => void onDelete()}
                    title={t('notes.deleteNote')}
                    aria-label={t('notes.deleteNote')}
                  >
                    <TrashIcon size={15} />
                  </button>
                </span>
              </div>
            </header>

            {historyFor === selectedId && (
              <NoteHistory
                nodeId={historyFor}
                onClose={() => setHistoryFor(null)}
                onRestore={(markdown) => {
                  textRef.current = markdown;
                  setRevision((value) => value + 1);
                  setHistoryFor(null);
                }}
              />
            )}

            {loadedFor.current === selectedId &&
              (mode === 'edit' ? (
                <Suspense fallback={<div className="note-prose note-prose--loading" />}>
                  <BlockEditor
                    key={selectedId}
                    markdown={textRef.current}
                    candidates={candidates}
                    onChange={(markdown) => {
                      textRef.current = markdown;
                      schedule({ text: markdown });
                    }}
                    onOpenCanvas={onOpenCanvas}
                    onOpenNote={(nodeId) => void openNote(nodeId)}
                    onCreateCanvas={onCreateCanvas}
                    onPickImage={() => fileImageRef.current?.click()}
                    onPickAttachment={() => fileAttachmentRef.current?.click()}
                    handleRef={handleRef}
                  />
                </Suspense>
              ) : (
                <Suspense fallback={<div className="note-prose note-prose--loading" />}>
                  <ReadingView
                    key={revision}
                    markdown={textRef.current}
                    onOpenNote={(nodeId) => void openNote(nodeId)}
                    onOpenCanvas={onOpenCanvas}
                  />
                </Suspense>
              ))}

            {(outgoing.length > 0 ||
              backlinks.length > 0 ||
              (attachments.data?.length ?? 0) > 0) && (
              <div className="note-footer">
                {outgoing.length > 0 && (
                  <div className="note-footer__section">
                    <h3>
                      {t('notes.outgoing')} · {outgoing.length}
                    </h3>
                    <ul className="backlinks">
                      {outgoing.map((hit) => {
                        const target = entries.find((entry) => entry.node.id === hit.id);
                        return (
                          <li key={hit.id}>
                            <button
                              className="backlinks__item"
                              type="button"
                              disabled={!target}
                              onClick={() => void openNote(hit.id)}
                            >
                              {target?.node.title || hit.label || t('common.untitled')}
                              {!target && ` · ${t('notes.missingLink')}`}
                            </button>
                          </li>
                        );
                      })}
                    </ul>
                  </div>
                )}
                {backlinks.length > 0 && (
                  <div className="note-footer__section">
                    <h3>{t('notes.backlinks')}</h3>
                    <ul className="backlinks">
                      {backlinks.map((entry) => (
                        <li key={entry.node.id}>
                          <button
                            type="button"
                            className="backlinks__item"
                            onClick={() => void openNote(entry.node.id)}
                          >
                            {entry.node.title || t('common.untitled')}
                            <span className="backlinks__context">
                              {noteExcerpt(entry.note.text)}
                            </span>
                          </button>
                        </li>
                      ))}
                    </ul>
                  </div>
                )}
                {(attachments.data?.length ?? 0) > 0 && (
                  <div className="note-footer__section">
                    <h3>{t('notes.attachments')}</h3>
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
            {attach.error && <p className="error">{t('notesOrg.organizeFailed')}</p>}

            <input
              ref={fileImageRef}
              type="file"
              accept="image/*"
              hidden
              onChange={(event) => {
                void ingestFile(event.target.files?.[0] ?? null, true);
                event.target.value = '';
              }}
            />
            <input
              ref={fileAttachmentRef}
              type="file"
              hidden
              onChange={(event) => {
                void ingestFile(event.target.files?.[0] ?? null, false);
                event.target.value = '';
              }}
            />
            <input
              ref={fileImportRef}
              type="file"
              accept=".md,text/markdown,text/plain"
              hidden
              onChange={(event) => {
                void onImport(event.target.files?.[0] ?? null);
                event.target.value = '';
              }}
            />
          </>
        ) : (
          <div className="note-empty">
            <p>{t('notes.emptyBody')}</p>
            <button type="button" className="btn btn--primary" onClick={() => void onCreate()}>
              <PlusIcon size={15} /> {t('notes.newNote')}
            </button>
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
