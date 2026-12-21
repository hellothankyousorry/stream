import { useState } from 'react';
import type { Space } from '@stream/core';
import { useTranslation } from 'react-i18next';
import { useMutation } from '../lib/hooks';
import { PlusIcon } from '../components/icons';

export type NoteSpace = { space: Space; path: string; depth: number };

/** Render the existing Space hierarchy, tolerating temporarily missing parents. */
export function noteSpaceRows(spaces: Space[]): NoteSpace[] {
  const remaining = new Map(spaces.map((space) => [space.id, space]));
  const children = new Map<string | null, Space[]>();
  for (const space of spaces) {
    const siblings = children.get(space.parentId) ?? [];
    siblings.push(space);
    children.set(space.parentId, siblings);
  }
  const rows: NoteSpace[] = [];
  const walk = (space: Space, parentPath: string, depth: number) => {
    if (!remaining.delete(space.id)) return;
    const path = parentPath ? `${parentPath} / ${space.name}` : space.name;
    rows.push({ space, path, depth });
    for (const child of children.get(space.id) ?? []) walk(child, path, depth + 1);
  };
  const ids = new Set(remaining.keys());
  for (const space of spaces) if (!space.parentId || !ids.has(space.parentId)) walk(space, '', 0);
  for (const space of remaining.values()) walk(space, '', 0);
  return rows;
}

export function NoteSpaceNavigation({
  rows,
  counts,
  scope,
  onScope,
}: {
  rows: NoteSpace[];
  counts: ReadonlyMap<string, number>;
  scope: string;
  onScope: (scope: string) => void;
}) {
  const { t } = useTranslation();
  const [creating, setCreating] = useState(false);
  const [name, setName] = useState('');
  const create = useMutation((store, value: string, parentId: string | null) =>
    store.createSpace({ name: value, parentId }),
  );
  const parent = rows.find((row) => row.space.id === scope)?.space.id ?? null;
  const item = (id: string, label: string, depth = 0) => (
    <button
      key={id}
      type="button"
      className="note-scope"
      aria-current={scope === id ? 'true' : undefined}
      style={{ paddingInlineStart: `calc(var(--space-2) + ${depth} * var(--space-3))` }}
      onClick={() => onScope(id)}
    >
      <span>{label}</span>
      <span className="note-scope__count">{counts.get(id) ?? 0}</span>
    </button>
  );
  return (
    <nav className="note-organization" aria-label={t('notesOrg.spaces')}>
      {item('all', t('notesOrg.all'))}
      {item('unfiled', t('notesOrg.unfiled'))}
      <details open className="note-space-tree">
        <summary>{t('notesOrg.spaces')}</summary>
        <div>{rows.map(({ space, depth }) => item(space.id, space.name, depth))}</div>
      </details>
      <button
        type="button"
        className="btn btn--ghost btn--small note-space-create"
        aria-expanded={creating}
        onClick={() => setCreating((value) => !value)}
      >
        <PlusIcon size={14} />
        {t('notesOrg.newSpace')}
      </button>
      {creating && (
        <form
          onSubmit={(event) => {
            event.preventDefault();
            if (!name.trim()) return;
            void create(name.trim(), parent).then((space) => {
              if (!space) return;
              setName('');
              setCreating(false);
              onScope(space.id);
            });
          }}
        >
          <input
            autoFocus
            aria-label={t('notesOrg.spaceName')}
            placeholder={t('notesOrg.spaceName')}
            value={name}
            onChange={(event) => setName(event.target.value)}
          />
          <button
            className="btn btn--ghost btn--small"
            type="submit"
            disabled={!name.trim() || create.pending}
          >
            {t('notesOrg.createSpace')}
          </button>
          {create.error && (
            <p role="alert" className="error">
              {create.error}
            </p>
          )}
        </form>
      )}
    </nav>
  );
}

export function NoteMemberships({
  nodeId,
  rows,
  memberships,
  scope,
  onMoved,
}: {
  nodeId: string;
  rows: NoteSpace[];
  memberships: ReadonlySet<string>;
  scope: string;
  onMoved: (spaceId: string) => void;
}) {
  const { t } = useTranslation();
  const [destination, setDestination] = useState('');
  const [source, setSource] = useState('');
  const update = useMutation(async (store, target: string, from: string) => {
    // Keep the source until the desired destination has been attached.
    if (target) await store.attachNodeToSpace(nodeId, target);
    if (from && from !== target) await store.detachNodeFromSpace(nodeId, from);
    return true;
  });
  const memberRows = rows.filter(({ space }) => memberships.has(space.id));
  const from = memberships.has(source) ? source : memberships.has(scope) ? scope : '';
  const target = rows.some(({ space }) => space.id === destination) ? destination : '';
  const move = (sourceId: string) => {
    void update(target, sourceId).then((saved) => {
      if (!saved) return;
      setDestination('');
      setSource('');
      if (sourceId && sourceId === scope) onMoved(target);
    });
  };
  return (
    <details className="note-memberships">
      <summary>
        {t('notesOrg.organize')}{' '}
        <span>
          {memberRows.length
            ? memberRows.map(({ path }) => path).join(' · ')
            : t('notesOrg.noSpace')}
        </span>
      </summary>
      <div className="note-memberships__panel">
        {memberRows.map(({ space, path }) => (
          <div key={space.id} className="note-memberships__member">
            <span>{path}</span>
            <button
              type="button"
              className="btn btn--ghost btn--small"
              disabled={update.pending}
              onClick={() => void update('', space.id)}
            >
              {t('notesOrg.remove', { name: space.name })}
            </button>
          </div>
        ))}
        <select
          aria-label={t('notesOrg.chooseSpace')}
          value={target}
          onChange={(event) => setDestination(event.target.value)}
        >
          <option value="">{t('notesOrg.chooseSpace')}</option>
          {rows
            .filter(({ space }) => space.container.acceptsNodes)
            .map(({ space, path }) => (
              <option key={space.id} value={space.id}>
                {path}
              </option>
            ))}
        </select>
        <div className="note-memberships__actions">
          <button
            type="button"
            className="btn btn--ghost btn--small"
            disabled={!target || memberships.has(target) || update.pending}
            onClick={() => move('')}
          >
            {t('notesOrg.add')}
          </button>
          {memberRows.length > 0 && (
            <>
              <select
                aria-label={t('notesOrg.organize')}
                value={from}
                onChange={(event) => setSource(event.target.value)}
              >
                <option value="">{t('notesOrg.organize')}</option>
                {memberRows.map(({ space, path }) => (
                  <option key={space.id} value={space.id}>
                    {path}
                  </option>
                ))}
              </select>
              <button
                type="button"
                className="btn btn--ghost btn--small"
                disabled={!from || !target || target === from || update.pending}
                onClick={() => move(from)}
              >
                {t('notesOrg.moveFrom', {
                  name: memberRows.find(({ space }) => space.id === from)?.space.name ?? '…',
                })}
              </button>
            </>
          )}
        </div>
        {update.error && (
          <p role="alert" className="error">
            {t('notesOrg.organizeFailed')}
          </p>
        )}
      </div>
    </details>
  );
}
