import { useState } from 'react';
import { useTranslation } from 'react-i18next';
import type { Node, Space } from '@stream/core';
import { useMutation, useQuery } from '../lib/hooks';
import { PlusIcon } from '../components/icons';

export function RetentionPane({
  folderId,
  onFolderChange,
  onOpen,
}: {
  folderId: string | null;
  onFolderChange: (id: string | null) => void;
  onOpen: (node: Node) => void;
}) {
  const { i18n } = useTranslation();
  const tr = (zh: string, en: string) => (i18n.language === 'en' ? en : zh);
  const [name, setName] = useState('');
  const spaces = useQuery((store) => store.listSpaces());
  const folders = useQuery(async (store) => {
    const all = await store.listSpaces();
    return Promise.all(
      all.map(async (space) => ({
        space,
        articles: (await store.listNodesInSpace(space.id)).filter(
          ({ node }) => node.type === 'article' && node.origin === 'world',
        ),
      })),
    );
  });
  const create = useMutation((store, input: { name: string; parentId: string | null }) =>
    store.createSpace(input),
  );
  const detach = useMutation((store, nodeId: string, parentId: string) =>
    store.detachNodeFromSpace(nodeId, parentId),
  );
  const folder = folders.data?.find((value) => value.space.id === folderId);
  const references = new Map<string, Node>();
  for (const group of folderId ? (folder ? [folder] : []) : (folders.data ?? [])) {
    for (const { node } of group.articles) references.set(node.id, node);
  }
  const path = (space: Space) => {
    const names = [space.name];
    const seen = new Set([space.id]);
    let parent = spaces.data?.find((candidate) => candidate.id === space.parentId);
    while (parent && !seen.has(parent.id)) {
      seen.add(parent.id);
      names.unshift(parent.name);
      const id = parent.parentId;
      parent = spaces.data?.find((candidate) => candidate.id === id);
    }
    return names.join(' / ');
  };
  return (
    <>
      <header className="world-list-header">
        <div className="world-list-heading">
          <h2>{tr('留存', 'Retained')}</h2>
          <span className="world-count">{references.size}</span>
        </div>
        <label className="world-retention-label">
          {tr('文件夹', 'Folder')}
          <select
            aria-label={tr('留存文件夹', 'Retention folder')}
            value={folderId ?? ''}
            onChange={(event) => onFolderChange(event.target.value || null)}
          >
            <option value="">{tr('全部文件夹', 'All folders')}</option>
            {(spaces.data ?? []).map((space) => (
              <option value={space.id} key={space.id}>
                {path(space)}
              </option>
            ))}
          </select>
        </label>
        <form
          className="world-add"
          onSubmit={async (event) => {
            event.preventDefault();
            if (!name.trim() || create.pending) return;
            const result = await create({ name: name.trim(), parentId: folderId });
            if (result) {
              setName('');
              onFolderChange(result.id);
            }
          }}
        >
          <input
            aria-label={tr('新建留存文件夹名称', 'New retention folder name')}
            placeholder={tr('新建文件夹', 'New folder')}
            value={name}
            onChange={(event) => setName(event.target.value)}
          />
          <button
            className="btn btn--primary"
            type="submit"
            disabled={!name.trim() || create.pending}
            aria-label={tr('新建留存文件夹', 'Create retention folder')}
          >
            <PlusIcon size={16} />
          </button>
        </form>
        {(create.error || detach.error || folders.error) && (
          <p className="error" role="alert">
            {create.error || detach.error || folders.error}
          </p>
        )}
      </header>
      <ul className="world-retention-list">
        {[...references.values()].map((node) => (
          <li key={node.id} className="world-entry" data-testid="retained-reference">
            <button type="button" className="world-entry-open" onClick={() => onOpen(node)}>
              <h3>{node.title}</h3>
              {node.summary && <p className="feed__summary">{node.summary}</p>}
            </button>
            {folderId && (
              <button
                type="button"
                className="btn btn--ghost"
                disabled={detach.pending}
                onClick={() => void detach(node.id, folderId)}
              >
                {tr('移出文件夹', 'Remove from folder')}
              </button>
            )}
          </li>
        ))}
        {!references.size && (
          <li className="world-empty">
            {tr(
              '此处没有文章引用。阅读时选择文件夹并留存。',
              'No retained articles. Choose a folder when reading to retain an article.',
            )}
          </li>
        )}
      </ul>
    </>
  );
}
