import { useEffect, useMemo, useState } from 'react';
import type { Node, Space } from '@stream/core';
import { useMutation, useQuery } from '../lib/hooks';
import type { Route } from '../lib/router';
import {
  ArrowIcon,
  LibraryIcon,
  NoteIcon,
  PlusIcon,
  TrashIcon,
  WorldIcon,
} from '../components/icons';

/**
 * Library — the unified personal knowledge space (Work Package 5).
 *
 * Space tree + breadcrumb + node list + inspector, built from Design System v1.
 * A node lives in several spaces via Membership; opening a note or an article
 * deep-links into the Notes / World surface rather than copying content.
 */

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

/** Breadcrumb path from root to the active space. */
function pathTo(spaces: Space[], spaceId: string): Space[] {
  const byId = new Map(spaces.map((s) => [s.id, s]));
  const out: Space[] = [];
  let cursor: Space | undefined = byId.get(spaceId);
  while (cursor) {
    out.unshift(cursor);
    cursor = cursor.parentId ? byId.get(cursor.parentId) : undefined;
  }
  return out;
}

function typeIcon(type: Node['type']) {
  if (type === 'note') return <NoteIcon size={15} />;
  if (type === 'article') return <WorldIcon size={15} />;
  return <LibraryIcon size={15} />;
}

function typeLabel(type: Node['type']): string {
  if (type === 'note') return '笔记';
  if (type === 'article') return '文章';
  if (type === 'canvas') return '白板';
  if (type === 'attachment') return '附件';
  if (type === 'resource') return '资源';
  return '合集';
}

export function LibraryView({
  onNavigate,
  initialNodeId,
}: {
  onNavigate: (route: Route, arg?: string) => void;
  initialNodeId?: string | null;
}) {
  const spaces = useQuery((store) => store.listSpaces());
  const [selectedSpaceId, setSelectedSpaceId] = useState<string | null>(null);
  const [selectedNodeId, setSelectedNodeId] = useState<string | null>(initialNodeId ?? null);
  const [newSpaceName, setNewSpaceName] = useState('');
  const [editingSpaceId, setEditingSpaceId] = useState<string | null>(null);
  const [editingName, setEditingName] = useState('');
  const [movingNodeId, setMovingNodeId] = useState<string | null>(null);

  const tree = useMemo(() => buildTree(spaces.data ?? []), [spaces.data]);
  const allSpaces = spaces.data ?? [];
  const activeSpaceId = selectedSpaceId ?? tree[0]?.space.id ?? null;

  // Selecting a node: fetch its memberships for the inspector.
  const nodes = useQuery(
    (store) => (activeSpaceId ? store.listNodesInSpace(activeSpaceId) : Promise.resolve([])),
    [activeSpaceId],
  );
  const nodeSpaces = useQuery(
    (store) => (selectedNodeId ? store.listSpacesOfNode(selectedNodeId) : Promise.resolve([])),
    [selectedNodeId],
  );

  const createSpace = useMutation((store, name: string, parentId: string | null) =>
    store.createSpace({ name, parentId }),
  );
  const renameSpace = useMutation((store, id: string, name: string) => store.renameSpace(id, name));
  const moveSpace = useMutation((store, id: string, parentId: string | null) =>
    store.moveSpace(id, parentId),
  );
  const deleteSpace = useMutation((store, id: string) => store.deleteSpace(id));
  const createNote = useMutation((store, spaceId: string) =>
    store.createNote({ title: '未命名笔记', spaceId }),
  );
  const attach = useMutation((store, nodeId: string, spaceId: string) =>
    store.attachNodeToSpace(nodeId, spaceId),
  );
  const detach = useMutation((store, nodeId: string, spaceId: string) =>
    store.detachNodeFromSpace(nodeId, spaceId),
  );

  const entries = nodes.data ?? [];
  const selectedEntry = entries.find((entry) => entry.node.id === selectedNodeId) ?? null;
  const activeSpace = allSpaces.find((space) => space.id === activeSpaceId) ?? null;
  const breadcrumb = activeSpaceId ? pathTo(allSpaces, activeSpaceId) : [];

  // The list of spaces a node is NOT yet in, for the "add to space" control.
  const attachable = allSpaces.filter(
    (space) => !(nodeSpaces.data ?? []).some((known) => known.id === space.id),
  );

  // When the current space disappears (deleted), reset selection.
  useEffect(() => {
    if (selectedSpaceId && !allSpaces.some((s) => s.id === selectedSpaceId)) {
      setSelectedSpaceId(null);
      setSelectedNodeId(null);
    }
  }, [allSpaces, selectedSpaceId]);

  // Deep link `#/library/<nodeId>` (e.g. "manage this note's spaces" from Notes):
  // auto-select the node's first space so its memberships are visible.
  const nodeSpaceList = nodeSpaces.data ?? [];
  useEffect(() => {
    if (selectedNodeId && !selectedSpaceId && nodeSpaceList.length > 0) {
      setSelectedSpaceId(nodeSpaceList[0]!.id);
    }
  }, [selectedNodeId, selectedSpaceId, nodeSpaceList]);

  const openNode = (node: Node) => {
    if (node.type === 'note') {
      onNavigate('notes', node.id);
    } else if (node.type === 'article' && node.originRef) {
      onNavigate('world', node.originRef);
    }
    // Other types have no dedicated surface yet; selecting shows the inspector.
  };

  const submitNewSpace = async () => {
    const name = newSpaceName.trim();
    if (name === '') return;
    await createSpace(name, activeSpaceId);
    setNewSpaceName('');
  };

  const startRename = (space: Space) => {
    setEditingSpaceId(space.id);
    setEditingName(space.name);
  };

  const commitRename = async () => {
    if (editingSpaceId === null) return;
    const name = editingName.trim();
    if (name !== '') await renameSpace(editingSpaceId, name);
    setEditingSpaceId(null);
    setEditingName('');
  };

  return (
    <div className="page page--triple">
      {/* ------------------------------------------------ Space tree ----- */}
      <aside className="sidebar">
        <header className="sidebar__header">
          <h1>书房</h1>
          <span className="badge">{allSpaces.length}</span>
        </header>
        <p className="hint sidebar__hint">空间可嵌套，一条内容可属于多个空间。归属不是复制。</p>

        <nav aria-label="空间树">
          <ul className="tree">
            {tree.map((node) => (
              <SpaceTreeItem
                key={node.space.id}
                node={node}
                depth={0}
                selectedId={activeSpaceId}
                editingId={editingSpaceId}
                editingName={editingName}
                onSelect={(id) => {
                  setSelectedSpaceId(id);
                  setSelectedNodeId(null);
                }}
                onStartRename={startRename}
                onChangeEditingName={setEditingName}
                onCommitRename={commitRename}
                onDelete={(id) => {
                  if (window.confirm('删除这个空间及其子空间？其中的内容不会被删除。')) {
                    void deleteSpace(id);
                  }
                }}
                onMove={async (id, parentId) => {
                  try {
                    await moveSpace(id, parentId);
                  } catch (error) {
                    window.alert(error instanceof Error ? error.message : String(error));
                  }
                }}
                spaces={allSpaces}
              />
            ))}
          </ul>
        </nav>

        {allSpaces.length === 0 && <p className="empty">还没有空间。在下面新建一个开始整理。</p>}

        <form
          className="inline-form"
          onSubmit={(event) => {
            event.preventDefault();
            void submitNewSpace();
          }}
        >
          <input
            data-testid="new-space-input"
            value={newSpaceName}
            onChange={(event) => setNewSpaceName(event.target.value)}
            placeholder={activeSpace ? `在「${activeSpace.name}」下新建` : '新建空间'}
            aria-label="新建空间名称"
          />
          <button
            type="submit"
            className="icon-btn"
            aria-label="新建空间"
            data-testid="new-space-submit"
          >
            <PlusIcon size={16} />
          </button>
        </form>
      </aside>

      {/* ------------------------------------------------ Node list ------ */}
      <section className="panel panel--flush">
        <header className="panel__header panel__header--padded">
          <div>
            <nav className="breadcrumb" aria-label="空间路径">
              {breadcrumb.length === 0 ? (
                <span className="muted">根</span>
              ) : (
                breadcrumb.map((space, index) => (
                  <span key={space.id} className="breadcrumb__item">
                    {index > 0 && <ArrowIcon size={11} className="breadcrumb__sep" />}
                    <button
                      type="button"
                      className="breadcrumb__link"
                      onClick={() => {
                        setSelectedSpaceId(space.id);
                        setSelectedNodeId(null);
                      }}
                    >
                      {space.name}
                    </button>
                  </span>
                ))
              )}
            </nav>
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
              data-testid="new-note"
            >
              <PlusIcon size={16} /> 新建笔记
            </button>
          </div>
        </header>

        <ul className="nodes" data-testid="node-list">
          {entries.map((entry) => (
            <li key={entry.membership.id}>
              <button
                type="button"
                className={`node${selectedNodeId === entry.node.id ? ' is-active' : ''}`}
                onClick={() => setSelectedNodeId(entry.node.id)}
                onDoubleClick={() => openNode(entry.node)}
                data-testid="node-row"
              >
                {typeIcon(entry.node.type)}
                <span className="node__title">{entry.node.title || '未命名'}</span>
                <span className="node__kind">{typeLabel(entry.node.type)}</span>
                {entry.node.type === 'article' && (
                  <span className="node__origin" title={entry.node.originRef ?? undefined}>
                    来自世界
                  </span>
                )}
              </button>
            </li>
          ))}
        </ul>
        {entries.length === 0 && (
          <div className="empty empty--boxed">
            <p>这个空间还是空的。</p>
            <p className="hint">新建一条笔记，或从世界把文章加进来。</p>
          </div>
        )}
      </section>

      {/* ------------------------------------------------ Inspector ----- */}
      <aside className="inspector">
        {selectedEntry ? (
          <>
            <h2 className="inspector__title">{selectedEntry.node.title || '未命名'}</h2>
            <p className="muted">
              {typeLabel(selectedEntry.node.type)} · 来源{' '}
              {selectedEntry.node.origin === 'world'
                ? '世界'
                : selectedEntry.node.origin === 'notes'
                  ? '笔记'
                  : '书房'}
            </p>

            <button
              type="button"
              className="btn btn--primary"
              onClick={() => openNode(selectedEntry.node)}
              disabled={selectedEntry.node.type !== 'note' && selectedEntry.node.type !== 'article'}
              data-testid="open-node"
            >
              {selectedEntry.node.type === 'article' ? '在世界中打开' : '打开'}
            </button>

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
            {attachable.length === 0 ? (
              <p className="hint">已加入所有空间。</p>
            ) : (
              <div className="stack">
                <select
                  className="ds-select"
                  value={movingNodeId ?? ''}
                  onChange={(event) => setMovingNodeId(event.target.value)}
                  aria-label="选择要加入的空间"
                >
                  <option value="">选择空间…</option>
                  {attachable.map((space) => (
                    <option key={space.id} value={space.id}>
                      {space.name}
                    </option>
                  ))}
                </select>
                <button
                  type="button"
                  className="btn btn--ghost"
                  disabled={movingNodeId === null || movingNodeId === ''}
                  onClick={async () => {
                    if (!movingNodeId) return;
                    await attach(selectedEntry.node.id, movingNodeId);
                    setMovingNodeId(null);
                  }}
                >
                  <PlusIcon size={14} /> 加入
                </button>
              </div>
            )}
            <p className="hint">加入不会复制内容：同一条笔记在两个空间里是同一个对象。</p>
          </>
        ) : (
          <div className="empty">
            <p>选择左侧的一条内容查看归属。</p>
            <p className="hint">双击可打开笔记或文章。</p>
          </div>
        )}
      </aside>
    </div>
  );
}

/** A single space row in the tree, with rename/delete/move affordances. */
function SpaceTreeItem({
  node,
  depth,
  selectedId,
  editingId,
  editingName,
  spaces,
  onSelect,
  onStartRename,
  onChangeEditingName,
  onCommitRename,
  onDelete,
  onMove,
}: {
  node: TreeNode;
  depth: number;
  selectedId: string | null;
  editingId: string | null;
  editingName: string;
  spaces: Space[];
  onSelect: (id: string) => void;
  onStartRename: (space: Space) => void;
  onChangeEditingName: (value: string) => void;
  onCommitRename: () => void;
  onDelete: (id: string) => void;
  onMove: (id: string, parentId: string | null) => void;
}) {
  const isEditing = editingId === node.space.id;
  // Spaces that are NOT this space or a descendant (to avoid cycle).
  const moveTargets = spaces.filter((space) => {
    if (space.id === node.space.id) return false;
    // Walk this node's descendants and exclude them.
    const isDescendant = (n: TreeNode): boolean =>
      n.children.some((child) => child.space.id === space.id || isDescendant(child));
    return !isDescendant(node);
  });

  return (
    <li>
      <div
        className={`tree__item${selectedId === node.space.id ? ' is-active' : ''}`}
        style={{ paddingLeft: 10 + depth * 14 }}
      >
        <button
          type="button"
          className="tree__hit"
          onClick={() => onSelect(node.space.id)}
          data-testid="space-item"
        >
          <LibraryIcon size={15} />
          {isEditing ? (
            <input
              className="tree__rename"
              value={editingName}
              autoFocus
              onChange={(event) => onChangeEditingName(event.target.value)}
              onKeyDown={(event) => {
                if (event.key === 'Enter') onCommitRename();
                if (event.key === 'Escape') onCommitRename();
              }}
              onBlur={onCommitRename}
              onClick={(event) => event.stopPropagation()}
              aria-label="重命名空间"
            />
          ) : (
            <span className="tree__name">{node.space.name}</span>
          )}
        </button>
        {!isEditing && (
          <span className="tree__actions">
            <button
              type="button"
              className="icon-btn icon-btn--xs"
              title="重命名"
              aria-label={`重命名 ${node.space.name}`}
              onClick={() => onStartRename(node.space)}
            >
              <span aria-hidden>✎</span>
            </button>
            <select
              className="tree__move"
              value=""
              aria-label={`移动 ${node.space.name}`}
              onChange={(event) => {
                if (event.target.value === '') return;
                onMove(node.space.id, event.target.value === '__root' ? null : event.target.value);
              }}
            >
              <option value="">移动…</option>
              <option value="__root">根</option>
              {moveTargets.map((space) => (
                <option key={space.id} value={space.id}>
                  {space.name}
                </option>
              ))}
            </select>
            <button
              type="button"
              className="icon-btn icon-btn--xs editor__danger"
              title="删除空间"
              aria-label={`删除 ${node.space.name}`}
              onClick={() => onDelete(node.space.id)}
            >
              <TrashIcon size={13} />
            </button>
          </span>
        )}
      </div>
      {node.children.length > 0 && (
        <ul className="tree">
          {node.children.map((child) => (
            <SpaceTreeItem
              key={child.space.id}
              node={child}
              depth={depth + 1}
              selectedId={selectedId}
              editingId={editingId}
              editingName={editingName}
              spaces={spaces}
              onSelect={onSelect}
              onStartRename={onStartRename}
              onChangeEditingName={onChangeEditingName}
              onCommitRename={onCommitRename}
              onDelete={onDelete}
              onMove={onMove}
            />
          ))}
        </ul>
      )}
    </li>
  );
}
