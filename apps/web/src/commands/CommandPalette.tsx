import { useEffect, useId, useRef, useState } from 'react';
import type { SearchHit } from '@stream/core';
import { SEARCH_CAPABILITY } from '@stream/db';
import { useTranslation } from 'react-i18next';
import { SearchIcon, NoteIcon } from '../components/icons';
import { useStore } from '../lib/hooks';
import type { CommandRegistry } from './registry.js';
import type { CommandContext } from './types.js';
import './palette.css';

type Result =
  | { id: string; title: string; kind: 'command' }
  | { id: string; title: string; kind: 'note'; hit: SearchHit };

const LIMIT = 30;
const DEBOUNCE_MS = 160;

export function CommandPalette({
  registry,
  context,
  onClose,
}: {
  registry: CommandRegistry;
  context: CommandContext;
  onClose: () => void;
}) {
  const { t } = useTranslation();
  const { store, revision } = useStore();
  const dialog = useRef<HTMLDialogElement>(null);
  const input = useRef<HTMLInputElement>(null);
  const composing = useRef(false);
  const busy = useRef(false);
  const id = useId();
  const [query, setQuery] = useState('');
  const [active, setActive] = useState(0);
  const [search, setSearch] = useState<{ term: string; hits: SearchHit[]; failed: boolean }>();
  const term = query.trim();
  const canSearch = (['C1', 'C2', 'C3'] as const).some(
    (capability) => capability === SEARCH_CAPABILITY,
  );
  const settled = search?.term === term ? search : undefined;

  useEffect(() => {
    const element = dialog.current;
    if (!element) return;
    element.showModal();
    input.current?.focus();
    return () => element.close();
  }, []);

  useEffect(() => {
    if (!term || !canSearch) return;
    let cancelled = false;
    const timer = window.setTimeout(() => {
      void store.searchNotes(term, { limit: LIMIT }).then(
        (hits) => {
          if (!cancelled) setSearch({ term, hits, failed: false });
        },
        () => {
          if (!cancelled) setSearch({ term, hits: [], failed: true });
        },
      );
    }, DEBOUNCE_MS);
    return () => {
      cancelled = true;
      window.clearTimeout(timer);
    };
  }, [store, revision, term, canSearch]);

  const commands: Result[] = registry
    .available(context)
    .filter((command) => command.id !== 'ui.palette.open')
    .filter((command) => t(command.titleKey).toLocaleLowerCase().includes(term.toLocaleLowerCase()))
    .map((command) => ({ kind: 'command', id: command.id, title: t(command.titleKey) }));
  const notes: Result[] = (term ? (settled?.hits ?? []) : []).map((hit) => ({
    kind: 'note',
    id: hit.nodeId,
    title: hit.title || t('common.untitled'),
    hit,
  }));
  const results = [...commands, ...notes];
  const selected = Math.min(active, Math.max(0, results.length - 1));

  function choose(result: Result | undefined) {
    if (!result || busy.current) return;
    busy.current = true;
    onClose();
    if (result.kind === 'note') context.navigate('notes', result.id);
    else void registry.dispatch(result.id, context);
  }

  function move(delta: number) {
    if (!results.length) return;
    const next = (selected + delta + results.length) % results.length;
    setActive(next);
    document.getElementById(`${id}-${next}`)?.scrollIntoView({ block: 'nearest' });
  }

  function renderResult(result: Result, index: number) {
    return (
      <div
        key={`${result.kind}:${result.id}`}
        id={`${id}-${index}`}
        role="option"
        aria-selected={index === selected}
        className="palette__result"
        onMouseDown={(event) => event.preventDefault()}
        onClick={() => choose(result)}
      >
        {result.kind === 'note' && <NoteIcon size={18} aria-hidden />}
        <div className="palette__result-text">
          <span className="palette__title">{result.title}</span>
          {result.kind === 'note' && result.hit.snippet && (
            <span className="palette__snippet">{result.hit.snippet}</span>
          )}
        </div>
        {result.kind === 'note' && (
          <small className="palette__match">{t(`palette.match.${result.hit.matchedIn}`)}</small>
        )}
      </div>
    );
  }

  return (
    <dialog
      ref={dialog}
      className="palette"
      aria-label={t('palette.title')}
      onCancel={(event) => {
        event.preventDefault();
        if (!composing.current) onClose();
      }}
      onClick={(event) => {
        if (event.target === dialog.current) onClose();
      }}
    >
      <div className="palette__body">
        <div className="palette__input-row">
          <SearchIcon size={22} aria-hidden />
          <input
            ref={input}
            role="combobox"
            aria-label={t('palette.title')}
            aria-expanded="true"
            aria-controls={`${id}-results`}
            aria-autocomplete="list"
            aria-activedescendant={results.length ? `${id}-${selected}` : undefined}
            placeholder={t('palette.placeholder')}
            value={query}
            onChange={(event) => {
              setQuery(event.target.value);
              setActive(0);
              if (event.target.value.trim() !== term) setSearch(undefined);
            }}
            onCompositionStart={() => {
              composing.current = true;
            }}
            onCompositionEnd={() => {
              composing.current = false;
            }}
            onKeyDown={(event) => {
              if (composing.current || event.nativeEvent.isComposing || event.keyCode === 229) {
                event.stopPropagation();
                return;
              }
              if (event.key === 'ArrowDown' || event.key === 'ArrowUp') {
                event.preventDefault();
                move(event.key === 'ArrowDown' ? 1 : -1);
              } else if (event.key === 'Enter') {
                event.preventDefault();
                choose(results[selected]);
              }
            }}
          />
          <button
            type="button"
            className="palette__escape"
            onClick={onClose}
            aria-label={t('common.close')}
          >
            Esc
          </button>
        </div>
        <div
          className="palette__results"
          role="listbox"
          id={`${id}-results`}
          aria-label={t('palette.results')}
        >
          {commands.length > 0 && (
            <div role="group" aria-label={t('palette.commands')}>
              <div className="palette__group" aria-hidden>
                {t('palette.commands')}
              </div>
              {commands.map(renderResult)}
            </div>
          )}
          {notes.length > 0 && (
            <div role="group" aria-label={t('palette.notes')}>
              <div className="palette__group" aria-hidden>
                {t('palette.notes')}
              </div>
              {notes.map((note, index) => renderResult(note, commands.length + index))}
            </div>
          )}
        </div>
        <div className="palette__status" role="status">
          {term && canSearch && !settled && t('palette.searching')}
          {settled?.failed && t('palette.failed')}
          {term && settled && !settled.failed && !results.length && t('palette.empty')}
          {notes.length === LIMIT && t('palette.refine')}
          {!term && t('palette.keys')}
        </div>
      </div>
    </dialog>
  );
}
