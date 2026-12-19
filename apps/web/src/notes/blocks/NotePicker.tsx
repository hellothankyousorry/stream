/**
 * "Link to a note" picker.
 *
 * A note is linked by id (`stream://note/<id>`), never by title, so the list has
 * to be searchable: a user who renamed a note still finds it by what it says
 * now, and the link keeps working after the next rename.
 */
import { useEffect, useMemo, useRef, useState } from 'react';
import { useTranslation } from 'react-i18next';
import type { NoteCandidateView } from './BlockEditor';
import { SearchIcon } from '../../components/icons';

export function NotePicker({
  candidates,
  onPick,
  onClose,
}: {
  candidates: ReadonlyArray<NoteCandidateView>;
  onPick: (candidate: NoteCandidateView) => void;
  onClose: () => void;
}) {
  const { t } = useTranslation();
  const [query, setQuery] = useState('');
  const [index, setIndex] = useState(0);
  const inputRef = useRef<HTMLInputElement | null>(null);

  useEffect(() => {
    inputRef.current?.focus();
  }, []);

  const matches = useMemo(() => {
    const needle = query.trim().toLowerCase();
    if (!needle) return candidates.slice(0, 20);
    return candidates
      .filter((candidate) => candidate.title.toLowerCase().includes(needle))
      .slice(0, 20);
  }, [candidates, query]);

  useEffect(() => {
    setIndex(0);
  }, [query]);

  const pick = (candidate: NoteCandidateView | undefined) => {
    if (candidate) onPick(candidate);
  };

  return (
    <div
      className="note-picker__backdrop"
      role="presentation"
      onMouseDown={(event) => {
        if (event.target === event.currentTarget) onClose();
      }}
    >
      <div className="note-picker" role="dialog" aria-label={t('editor.notePicker.title')}>
        <div className="note-picker__search">
          <SearchIcon size={15} />
          <input
            ref={inputRef}
            value={query}
            placeholder={t('editor.notePicker.search')}
            aria-label={t('editor.notePicker.search')}
            onChange={(event) => setQuery(event.target.value)}
            onKeyDown={(event) => {
              if (event.nativeEvent.isComposing) return;
              if (event.key === 'Escape') {
                event.preventDefault();
                onClose();
              }
              if (event.key === 'ArrowDown') {
                event.preventDefault();
                setIndex((value) => Math.min(value + 1, Math.max(0, matches.length - 1)));
              }
              if (event.key === 'ArrowUp') {
                event.preventDefault();
                setIndex((value) => Math.max(0, value - 1));
              }
              if (event.key === 'Enter') {
                event.preventDefault();
                pick(matches[index]);
              }
            }}
          />
        </div>
        <ul className="note-picker__list" role="listbox">
          {matches.map((candidate, position) => (
            <li key={candidate.id}>
              <button
                type="button"
                role="option"
                aria-selected={position === index}
                className={`note-picker__item${position === index ? ' is-active' : ''}`}
                onMouseEnter={() => setIndex(position)}
                onMouseDown={(event) => {
                  event.preventDefault();
                  pick(candidate);
                }}
              >
                {candidate.title || t('common.untitled')}
              </button>
            </li>
          ))}
        </ul>
        {matches.length === 0 && <p className="empty">{t('editor.notePicker.empty')}</p>}
      </div>
    </div>
  );
}
