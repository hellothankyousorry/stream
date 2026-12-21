import { useEffect, useRef, useState } from 'react';
import { useTranslation } from 'react-i18next';
import type { Route } from '../lib/router';
import { useMutation, useQuery } from '../lib/hooks';
import { ArrowIcon, CheckIcon } from '../components/icons';
import './home.css';

export function HomeView({
  active,
  onNavigate,
}: {
  active: boolean;
  onNavigate: (route: Route, arg?: string) => void;
}) {
  const { t, i18n } = useTranslation();
  const [draft, setDraft] = useState('');
  const [savedId, setSavedId] = useState<string | null>(null);
  const composer = useRef<HTMLTextAreaElement>(null);
  const composing = useRef(false);
  const submitting = useRef(false);
  const pendingNote = useRef<{ id: string; text: string } | null>(null);
  const notes = useQuery(async (store) => (await store.listNotes()).slice(0, 8));

  const capture = useMutation(async (store, text: string) => {
    const title = text.split('\n')[0]?.trim().slice(0, 60) || t('common.untitled');
    const pending = pendingNote.current;
    if (pending && (await store.getNode(pending.id))) {
      if (pending.text !== text) {
        await store.updateNote(pending.id, { title, text });
        pendingNote.current = { id: pending.id, text };
      }
      return pending.id;
    }
    const entry = await store.createNote({ title, text });
    // A persistence failure can happen after the note exists in the local SQLite
    // image. Retrying that draft must persist the same note rather than create a duplicate.
    pendingNote.current = { id: entry.node.id, text };
    return entry.node.id;
  });

  useEffect(() => {
    if (active) composer.current?.focus();
  }, [active]);

  async function submit() {
    if (!draft.trim() || submitting.current) return;
    submitting.current = true;
    setSavedId(null);
    // Markdown spacing is part of the user's text, including indentation.
    const text = draft;
    try {
      const saved = await capture(text);
      if (saved) {
        setDraft((current) => (current === text ? '' : current));
        pendingNote.current = null;
        setSavedId(saved);
      }
    } finally {
      submitting.current = false;
    }
  }

  const recent = notes.data ?? [];
  const locale = i18n.language === 'en' ? 'en' : 'zh-CN';
  const date = new Intl.DateTimeFormat(locale, { dateStyle: 'medium', timeStyle: 'short' });

  return (
    <div className="page home-page">
      <section className="home-composer" aria-label={t('home.capture')}>
        <textarea
          ref={composer}
          value={draft}
          onChange={(event) => setDraft(event.target.value)}
          onCompositionStart={() => {
            composing.current = true;
          }}
          onCompositionEnd={() => {
            composing.current = false;
          }}
          onKeyDown={(event) => {
            if (
              event.key !== 'Enter' ||
              event.shiftKey ||
              composing.current ||
              event.nativeEvent.isComposing ||
              event.keyCode === 229
            )
              return;
            event.preventDefault();
            void submit();
          }}
          aria-label={t('home.captureBody')}
          placeholder={t('home.placeholder')}
          rows={4}
        />
        <div className="home-composer__actions">
          <span className="hint">{t('home.keys')}</span>
          <button
            type="button"
            className="btn btn--primary home-composer__send"
            onClick={() => {
              void submit();
              composer.current?.focus();
            }}
            disabled={!draft.trim() || capture.pending}
          >
            {capture.pending ? t('home.saving') : t('home.send')}
            <ArrowIcon size={16} aria-hidden />
          </button>
        </div>
        {capture.error && (
          <p className="error" role="alert">
            {t('home.failed')}
          </p>
        )}
        {savedId && (
          <div className="home-composer__feedback">
            <span role="status">
              <CheckIcon size={16} aria-hidden /> {t('home.saved')}
            </span>
            <button type="button" className="link" onClick={() => onNavigate('notes', savedId)}>
              {t('home.openSaved')} <ArrowIcon size={14} aria-hidden />
            </button>
          </div>
        )}
      </section>

      <section className="home-recent" aria-labelledby="recent-notes-heading">
        <header className="home-recent__header">
          <h2 id="recent-notes-heading">{t('home.recent')}</h2>
          <button type="button" className="link" onClick={() => onNavigate('notes')}>
            {t('home.allNotes')} <ArrowIcon size={14} aria-hidden />
          </button>
        </header>
        {notes.loading && !recent.length && <p className="muted">{t('common.loading')}</p>}
        {notes.error && (
          <p className="error" role="alert">
            {t('home.loadFailed')}
          </p>
        )}
        {!notes.loading && !notes.error && !recent.length && (
          <p className="empty">{t('home.empty')}</p>
        )}
        <ul className="home-recent__list">
          {recent.map(({ node, note }) => (
            <li key={node.id}>
              <button
                type="button"
                className="home-record"
                onClick={() => onNavigate('notes', node.id)}
              >
                <div className="home-record__head">
                  <strong>{node.title || t('common.untitled')}</strong>
                  <time dateTime={new Date(note.updatedAt).toISOString()}>
                    {date.format(note.updatedAt)}
                  </time>
                </div>
                {note.text && note.text !== node.title && (
                  <span className="home-record__body">
                    {note.text.startsWith(node.title + '\n')
                      ? note.text.slice(node.title.length + 1)
                      : note.text}
                  </span>
                )}
                <span className="home-record__open">
                  {t('home.organize')} <ArrowIcon size={14} aria-hidden />
                </span>
              </button>
            </li>
          ))}
        </ul>
      </section>
    </div>
  );
}
