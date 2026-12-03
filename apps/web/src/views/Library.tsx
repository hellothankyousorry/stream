import { useMemo, useState } from 'react';
import type { Space } from '@stream/core';
import { useMutation, useQuery } from '../lib/hooks';
import { LibraryIcon, NoteIcon, PlusIcon } from '../components/icons';

interface TreeNode {
  space: Space;
  children: TreeNode[];
}

function buildTree(spaces: Space[]): TreeNode[] {
  const byParent = new Map<string | null, Space[]>();
  for (const space of spaces) {
    const key = space.parentId;
    const list = byParent.get(key) ?? [];
    list.push(space);
    byParent.set(key, list);
  }
  const build = (parentId: string | null): TreeNode[] =>
    (byParent.get(parentId) ?? [])
      .sort((a, b) => (a.orderKey < b.orderKey ? -1 : 1))
      .map((space) => ({ space, children: build(space.id) }));
  return build(null);
}

function TreeNodeView({
  node,
  depth,
  selectedId,
  onSelect,
}: {
  node: TreeNode;
  depth: number;
  selectedId: string | null;
  onSelect: (id: string) => void;
}) {
  return (
    <li>
      <button
        type="button"
        className={`tree__item${selectedId === node.space.id ? ' is-active' : ''}`}
        style={{ paddingLeft: 10 + depth * 14 }}
        onClick={() => onSelect(node.space.id)}
      >
        <LibraryIcon size={15} />
        <span className="tree__name">{node.space.name}</span>
      </button>
      {node.children.length > 0 && (
        <ul className="tree">
          {node.children.map((child) => (
            <TreeNodeView
              key={child.space.id}
              node={child}
              depth={depth + 1}
              selectedId={selectedId}
              onSelect={onSelect}
            />
          ))}
        </ul>
      )}
    </li>
  );
}

export function LibraryView() {
  const spaces = useQuery((store) => store.listSpaces());
  const [selectedSpaceId, setSelectedSpaceId] = useState<string | null>(null);
  const [selectedNodeId, setSelectedNodeId] = useState<string | null>(null);
  const [newSpaceName, setNewSpaceName] = useState('');
  const [attachTo, setAttachTo] = useState('');

  const tree = useMemo(() => buildTree(spaces.data ?? []), [spaces.data]);
  const activeSpaceId = selectedSpaceId ?? spaces.data?.[0]?.id ?? null;

  const nodes = useQuery(
    (store) => (activeSpaceId ? store.listNodesInSpace(activeSpaceId) : Promise.resolve([])),
    [activeSpaceId],
  );
  const nodeSpaces = useQuery(
    (store) => (selectedNodeId ? store.listSpacesOfNode(selectedNodeId) : Promise.resolve([])),
    [selectedNodeId],
  );

  const createSpace = useMutation((store, name: string) =>
    store.createSpace({ name, parentId: activeSpaceId }),
  );
  const createNote = useMutation((store, spaceId: string) =>
    store.createNote({ title: '未命名笔记', spaceId }),
  );
  const attach = useMutation((store, nodeId: string, spaceId: string) =>
    store.attachNodeToSpace(nodeId, spaceId),
  );
  const detach = useMutation((store, nodeId: string, spaceId: string) =>
    store.detachNodeFromSpace(nodeId, spaceId),
  );
  const removeSpace = useMutation((store, id: string) => store.deleteSpace(id));

  const entries = nodes.data ?? [];
  const selectedEntry = entries.find((entry) => entry.node.id === selectedNodeId) ?? null;
  const activeSpace = (spaces.data ?? []).find((space) => space.id === activeSpaceId) ?? null;

  return (
    <div className="page page--triple">
      <aside className="sidebar">
        <header className="sidebar__header">
          <h1>书房</h1>
        </header>
        <p className="hint sidebar__hint">
          空间可以嵌套，一条内容可以同时属于多个空间。归属不是复制。
        </p>
        <ul className="tree">
          {tree.map((node) => (
            <TreeNodeView
              key={node.space.id}
              node={node}
              depth={0}
              selectedId={activeSpaceId}
              onSelect={(id) => {
                setSelectedSpaceId(id);
                setSelectedNodeId(null);
              }}
            />
          ))}
        </ul>
        <form
          className="inline-form"
          onSubmit={async (event) => {
            event.preventDefault();
            if (newSpaceName.trim() === '') return;
            await createSpace(newSpaceName.trim());
            setNewSpaceName('');
          }}
        >
          <input
            value={newSpaceName}
            onChange={(event) => setNewSpaceName(event.target.value)}
            placeholder={activeSpace ? `在「${activeSpace.name}」下新建子空间` : '新建空间'}
          />
          <button type="submit" className="icon-btn" aria-label="新建空间">
            <PlusIcon size={16} />
          </button>
        </form>
      </aside>

      <section className="panel panel--flush">
        <header className="panel__header panel__header--padded">
          <div>
            <h2>{activeSpace?.name ?? '空间'}</h2>
            <p className="muted">{activeSpace?.description || '这个空间还没有描述'}</p>
          </div>
          <div className="panel__tools">
            <button
              type="button"
              className="btn btn--primary"
              disabled={!activeSpaceId}
              onClick={async () => {
                if (!activeSpaceId) return;
                const entry = await createNote(activeSpaceId);
                if (entry) setSelectedNodeId(entry.node.id);
              }}
            >
              <PlusIcon size={16} /> 新建笔记
            </button>
            {activeSpace && (
              <button
                type="button"
                className="btn btn--ghost"
                onClick={() => void removeSpace(activeSpace.id)}
              >
                删除空间
              </button>
            )}
          </div>
        </header>

        <ul className="nodes">
          {entries.map((entry) => (
            <li key={entry.membership.id}>
              <button
                type="button"
                className={`node${selectedNodeId === entry.node.id ? ' is-active' : ''}`}
                onClick={() => setSelectedNodeId(entry.node.id)}
              >
                <NoteIcon size={16} />
                <span className="node__title">{entry.node.title || '未命名'}</span>
                <span className="node__kind">{entry.node.type}</span>
              </button>
            </li>
          ))}
        </ul>
        {entries.length === 0 && <p className="empty">这个空间还是空的。</p>}
      </section>

      <aside className="inspector">
        {selectedEntry ? (
          <>
            <h2 className="inspector__title">{selectedEntry.node.title || '未命名'}</h2>
            <p className="muted">
              类型 {selectedEntry.node.type} · 来源 {selectedEntry.node.origin}
            </p>

            <h3 className="inspector__section">所在空间</h3>
            <ul className="chip-list">
              {(nodeSpaces.data ?? []).map((space) => (
                <li key={space.id} className="chip">
                  {space.name}
                  {space.id !== activeSpaceId && (
                    <button
                      type="button"
                      className="chip__remove"
                      aria-label={`从 ${space.name} 移除`}
                      onClick={() => void detach(selectedEntry.node.id, space.id)}
                    >
                      ×
                    </button>
                  )}
                </li>
              ))}
            </ul>

            <h3 className="inspector__section">加入另一个空间</h3>
            <div className="inline-form">
              <select value={attachTo} onChange={(event) => setAttachTo(event.target.value)}>
                <option value="">选择空间…</option>
                {(spaces.data ?? [])
                  .filter(
                    (space) => !(nodeSpaces.data ?? []).some((known) => known.id === space.id),
                  )
                  .map((space) => (
                    <option key={space.id} value={space.id}>
                      {space.name}
                    </option>
                  ))}
              </select>
              <button
                type="button"
                className="btn btn--ghost"
                disabled={attachTo === ''}
                onClick={async () => {
                  if (attachTo === '') return;
                  await attach(selectedEntry.node.id, attachTo);
                  setAttachTo('');
                }}
              >
                加入
              </button>
            </div>
            <p className="hint">加入不会复制内容：同一条笔记在两个空间里是同一个对象。</p>
          </>
        ) : (
          <p className="empty">选择左侧的一条内容查看归属与关系。</p>
        )}
      </aside>
    </div>
  );
}
