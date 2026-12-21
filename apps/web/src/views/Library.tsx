import { useEffect, useMemo, useRef, useState } from 'react';
import type { Node, Space, ViewConfig, ViewFilter } from '@stream/core';
import { useMutation, useQuery } from '../lib/hooks';
import type { Route } from '../lib/router';
import { ArrowIcon, LibraryIcon, PlusIcon, SearchIcon, TrashIcon } from '../components/icons';
import { emptyCanvasEnvelope } from '../canvas/document';
import { NodeIcon, RelationExplorer, direction } from '../library/RelationExplorer';
import {
  applySpaceView,
  indexProperties,
  filterNodes,
  nodeExcerpt,
  nodeTypes,
  origins,
  relationships,
} from '../library/model';
import { DatabaseSettings, NodeProperties, PropertyChips } from '../library/DatabaseSettings';
import { useLibraryText } from '../library/i18n';
import '../library/library.css';

interface TreeNode {
  space: Space;
  children: TreeNode[];
}

function buildTree(spaces: Space[]): TreeNode[] {
  const byParent = new Map<string | null, Space[]>();
  for (const space of spaces) {
    const list = byParent.get(space.parentId) ?? [];
    list.push(space);
    byParent.set(space.parentId, list);
  }
  const build = (parentId: string | null, ancestors: Set<string>): TreeNode[] =>
    (byParent.get(parentId) ?? [])
      .filter((space) => !ancestors.has(space.id))
      .sort((a, b) => a.orderKey.localeCompare(b.orderKey))
      .map((space) => ({ space, children: build(space.id, new Set([...ancestors, space.id])) }));
  return build(null, new Set());
}

function pathTo(spaces: Space[], spaceId: string): Space[] {
  const byId = new Map(spaces.map((s) => [s.id, s]));
  const out: Space[] = [];
  const visited = new Set<string>();
  let cursor = byId.get(spaceId);
  while (cursor && !visited.has(cursor.id)) {
    visited.add(cursor.id);
    out.unshift(cursor);
    cursor = cursor.parentId ? byId.get(cursor.parentId) : undefined;
  }
  return out;
}

export function LibraryView({
  onNavigate,
  initialNodeId,
}: {
  onNavigate: (route: Route, arg?: string) => void;
  initialNodeId?: string | null;
}) {
  const { tr, english, typeName, originName, title } = useLibraryText();
  const spaces = useQuery((store) => store.listSpaces());
  const notes = useQuery((store) => store.listNotes({ all: true }));
  const [selectedSpaceId, setSelectedSpaceId] = useState<string | null>(null);
  const [selectedNodeId, setSelectedNodeId] = useState<string | null>(initialNodeId ?? null);
  const [inspectorOpen, setInspectorOpen] = useState(Boolean(initialNodeId));
  const [sidebarOpen, setSidebarOpen] = useState(true);
  const [immersive, setImmersive] = useState(false);
  const [newSpaceName, setNewSpaceName] = useState('');
  const [editingSpaceId, setEditingSpaceId] = useState<string | null>(null);
  const [editingName, setEditingName] = useState('');
  const [spaceActionsId, setSpaceActionsId] = useState<string | null>(null);
  const [attachSpaceId, setAttachSpaceId] = useState('');
  const [existingNodeId, setExistingNodeId] = useState('');
  const [relationTarget, setRelationTarget] = useState('');
  const [showRelationForm, setShowRelationForm] = useState(false);

  const [includeChildren, setIncludeChildren] = useState(false);
  const [query, setQuery] = useState('');
  const definitions = useQuery((store) => store.listFieldDefinitions());
  const values = useQuery((store) => store.listFieldValues());
  const templates = useQuery((store) => store.listTemplates());
  const fields = definitions.data ?? [];
  const propertyIndex = useMemo(() => indexProperties(values.data ?? []), [values.data]);

  const tree = useMemo(() => buildTree(spaces.data ?? []), [spaces.data]);
  const allSpaces = spaces.data ?? [];
  const activeSpaceId = selectedSpaceId ?? tree[0]?.space.id ?? null;
  const activeSpace = allSpaces.find((space) => space.id === activeSpaceId) ?? null;
  const breadcrumb = activeSpaceId ? pathTo(allSpaces, activeSpaceId) : [];
  const childSpaces = allSpaces.filter((space) => space.parentId === activeSpaceId);
  const preferredMode = activeSpace?.view.mode;
  const mode = preferredMode === 'gallery' || preferredMode === 'graph' ? preferredMode : 'list';
  const activeFields = fields.filter(
    (field) => field.spaceId === activeSpaceId || field.spaceId === null,
  );
  const type = activeSpace?.view.filters.find(
    (filter) => filter.field === 'type' && filter.operator === 'eq',
  )?.value;
  const origin = activeSpace?.view.filters.find(
    (filter) => filter.field === 'origin' && filter.operator === 'eq',
  )?.value;
  const primarySort = activeSpace?.view.sorts[0];
  const sort = !primarySort
    ? 'membership'
    : primarySort.field === 'updatedAt' && primarySort.direction === 'desc'
      ? 'recent'
      : primarySort.field === 'title' && primarySort.direction === 'asc'
        ? 'title'
        : `${primarySort.field}:${primarySort.direction}`;

  // The existing membership query is the source for every view. The broader scope
  // deduplicates by node id so a multiply placed item remains one item.
  const content = useQuery(async (store) => {
    const members = await Promise.all(
      (await store.listSpaces()).map(async (space) => ({
        spaceId: space.id,
        entries: await store.listNodesInSpace(space.id),
      })),
    );
    return members;
  });
  const index = useMemo(() => {
    const map = new Map<string, Node>();
    for (const group of content.data ?? [])
      for (const { node } of group.entries) map.set(node.id, node);
    for (const entry of notes.data ?? []) map.set(entry.node.id, entry.node);
    return map;
  }, [content.data, notes.data]);
  const scope = new Set(activeSpaceId ? [activeSpaceId] : []);
  if (includeChildren && activeSpaceId) {
    for (const space of allSpaces) {
      if (pathTo(allSpaces, space.id).some((parent) => parent.id === activeSpaceId))
        scope.add(space.id);
    }
  }
  const scoped = new Map<string, Node>();
  for (const group of content.data ?? []) {
    if (scope.has(group.spaceId)) for (const { node } of group.entries) scoped.set(node.id, node);
  }
  const noteIndex = new Map((notes.data ?? []).map((entry) => [entry.node.id, entry]));
  const matching = filterNodes([...scoped.values()], noteIndex, query, '', '', 'membership');
  const entries = activeSpace
    ? applySpaceView(matching, activeSpace.view, activeFields, propertyIndex)
    : matching;
  const focusId = selectedNodeId;
  const details = useQuery(
    async (store) => {
      if (!focusId) return null;
      const node = await store.getNode(focusId);
      const memberships = await store.listSpacesOfNode(focusId);
      const relations = await store.listRelations(focusId);
      const links = relationships(focusId, await store.listNotes({ all: true }), relations);
      const related = await Promise.all(
        links.map(async (link) => ({
          ...link,
          node: await store.getNode(link.nodeId),
        })),
      );
      return { id: focusId, node, memberships, related, relations };
    },
    [focusId],
  );
  const current = details.data?.id === focusId ? details.data : null;
  const selected = current?.node ?? (focusId ? index.get(focusId) : null) ?? null;
  const nodeSpaces = current?.memberships ?? [];
  const related = current?.related ?? [];
  const attachable = allSpaces.filter(
    (space) => !nodeSpaces.some((known) => known.id === space.id),
  );
  const relationTargets = [...index.values()].filter(
    (node) =>
      node.id !== focusId && !related.some((link) => link.nodeId === node.id && link.outgoing),
  );

  const saveView = useMutation((store, id: string, patch: Partial<ViewConfig>) =>
    store.updateSpaceView(id, patch),
  );
  const saveFilter = useMutation(
    async (store, id: string, field: string, filter: ViewFilter | null) => {
      const space = await store.getSpace(id);
      if (!space) throw new Error('空间不存在');
      const filters = space.view.filters.filter((item) => item.field !== field);
      if (filter) filters.push(filter);
      await store.updateSpaceView(id, { filters });
    },
  );
  const setFilter = (field: string, filter: ViewFilter | null) =>
    activeSpaceId ? saveFilter(activeSpaceId, field, filter) : Promise.resolve(undefined);
  const changeSort = (value: string) => {
    if (!activeSpaceId) return;
    if (value === 'membership') {
      void saveView(activeSpaceId, { sorts: [] });
      return;
    }
    if (value === 'recent') {
      void saveView(activeSpaceId, { sorts: [{ field: 'updatedAt', direction: 'desc' }] });
      return;
    }
    if (value === 'title') {
      void saveView(activeSpaceId, { sorts: [{ field: 'title', direction: 'asc' }] });
      return;
    }
    const [field, direction] = value.split(':');
    if (field && (direction === 'asc' || direction === 'desc'))
      void saveView(activeSpaceId, { sorts: [{ field, direction }] });
  };

  const createSpace = useMutation((store, name: string, parentId: string | null) =>
    store.createSpace({ name, parentId }),
  );
  const renameSpace = useMutation((store, id: string, name: string) => store.renameSpace(id, name));
  const moveSpace = useMutation((store, id: string, parentId: string | null) =>
    store.moveSpace(id, parentId),
  );
  const deleteSpace = useMutation((store, id: string) => store.deleteSpace(id));
  const createNote = useMutation((store, spaceId: string) =>
    store.createNote({ title: tr('未命名笔记', 'Untitled note'), spaceId }),
  );
  const createCanvas = useMutation(async (store, spaceId: string) => {
    const entry = await store.createCanvas({
      title: tr('白板', 'Whiteboard'),
      document: { ...emptyCanvasEnvelope() },
    });
    await store.attachNodeToSpace(entry.node.id, spaceId);
    return entry;
  });
  const attach = useMutation((store, nodeId: string, spaceId: string) =>
    store.attachNodeToSpace(nodeId, spaceId),
  );
  const detach = useMutation((store, nodeId: string, spaceId: string) =>
    store.detachNodeFromSpace(nodeId, spaceId),
  );
  const createRelation = useMutation((store, fromNodeId: string, toNodeId: string) =>
    store.createRelation({ fromNodeId, toNodeId }),
  );
  const error =
    spaces.error ||
    notes.error ||
    content.error ||
    details.error ||
    definitions.error ||
    values.error ||
    templates.error ||
    saveView.error ||
    saveFilter.error ||
    createSpace.error ||
    renameSpace.error ||
    moveSpace.error ||
    deleteSpace.error ||
    createNote.error ||
    createCanvas.error ||
    attach.error ||
    detach.error ||
    createRelation.error;

  useEffect(() => {
    if (spaces.data && selectedSpaceId && !spaces.data.some((s) => s.id === selectedSpaceId)) {
      setSelectedSpaceId(null);
      setSelectedNodeId(null);
    }
  }, [spaces.data, selectedSpaceId]);

  useEffect(() => {
    if (
      initialNodeId &&
      current?.id === initialNodeId &&
      !selectedSpaceId &&
      current.memberships[0]
    ) {
      setSelectedSpaceId(current.memberships[0].id);
    }
  }, [initialNodeId, current, selectedSpaceId]);

  const selectNode = (id: string | null, showInspector = true) => {
    setSelectedNodeId(id);
    setInspectorOpen(Boolean(id) && showInspector);
    setAttachSpaceId('');
    setRelationTarget('');
    setShowRelationForm(false);
  };
  const selectSpace = (id: string) => {
    setSelectedSpaceId(id);
    setExistingNodeId('');
    selectNode(null);
  };
  const openNode = (node: Node) => {
    if (node.type === 'note') onNavigate('notes', node.id);
    else if (node.type === 'article' && node.originRef) onNavigate('world', node.originRef);
    else if (node.type === 'canvas') onNavigate('canvas', node.id);
  };
  const submitNewSpace = async () => {
    const name = newSpaceName.trim();
    if (name && (await createSpace(name, activeSpaceId))) setNewSpaceName('');
  };
  const startRename = (space: Space) => {
    setEditingSpaceId(space.id);
    setEditingName(space.name);
  };
  const commitRename = async () => {
    if (editingSpaceId === null) return;
    const id = editingSpaceId;
    const name = editingName.trim();
    setEditingSpaceId(null);
    if (name) await renameSpace(id, name);
  };

  return (
    <div
      className="page page--triple library-page"
      data-sidebar-open={sidebarOpen && !immersive}
      data-inspector-open={Boolean(selected && inspectorOpen && !immersive)}
      data-immersive={immersive}
      data-view={mode}
      onKeyDown={(event) => {
        if (event.key === 'Escape' && immersive) {
          event.stopPropagation();
          setImmersive(false);
        }
      }}
    >
      <aside className="sidebar library-sidebar">
        <header className="sidebar__header">
          <h1>{tr('书房', 'Library')}</h1>
          <span className="library-space-count">
            {allSpaces.length} {tr('个空间', 'spaces')}
          </span>
        </header>
        <nav aria-label={tr('空间树', 'Space tree')}>
          <ul className="tree">
            {tree.map((node) => (
              <SpaceTreeItem
                key={node.space.id}
                node={node}
                depth={0}
                selectedId={activeSpaceId}
                editingId={editingSpaceId}
                editingName={editingName}
                actionsId={spaceActionsId}
                onToggleActions={(id) =>
                  setSpaceActionsId((previous) => (previous === id ? null : id))
                }
                onCancelRename={() => setEditingSpaceId(null)}
                onSelect={selectSpace}
                onStartRename={startRename}
                onChangeEditingName={setEditingName}
                onCommitRename={commitRename}
                onDelete={(id) => {
                  if (
                    window.confirm(
                      tr(
                        '删除这个空间及其子空间？其中的内容不会被删除。',
                        'Delete this space and its subspaces? Their contents will remain.',
                      ),
                    )
                  )
                    void deleteSpace(id);
                }}
                onMove={moveSpace}
                spaces={allSpaces}
              />
            ))}
          </ul>
        </nav>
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
            placeholder={
              activeSpace
                ? tr(`在「${activeSpace.name}」下新建`, `New under ${activeSpace.name}`)
                : tr('新建空间', 'New space')
            }
            aria-label={tr('新建空间名称', 'New space name')}
          />
          <button
            type="submit"
            className="icon-btn"
            aria-label={tr('新建空间', 'New space')}
            data-testid="new-space-submit"
            disabled={createSpace.pending}
          >
            <PlusIcon size={16} />
          </button>
        </form>
      </aside>

      <section className="library-workspace">
        <header className="library-heading">
          <div className="library-workspace-bar">
            <button
              type="button"
              className="btn btn--ghost library-pane-toggle"
              aria-pressed={sidebarOpen && !immersive}
              onClick={() => {
                if (immersive) setImmersive(false);
                else setSidebarOpen(!sidebarOpen);
              }}
            >
              <LibraryIcon size={15} /> {tr('空间', 'Spaces')}
            </button>
            <button
              type="button"
              className="btn btn--ghost library-pane-toggle"
              aria-pressed={immersive}
              onClick={() => setImmersive(!immersive)}
            >
              {immersive ? tr('退出沉浸', 'Exit focus mode') : tr('沉浸模式', 'Focus mode')}
            </button>
            {selected && (
              <button
                className="btn btn--ghost library-pane-toggle"
                type="button"
                aria-pressed={inspectorOpen && !immersive}
                onClick={() => {
                  if (immersive) {
                    setImmersive(false);
                    setInspectorOpen(true);
                  } else setInspectorOpen(!inspectorOpen);
                }}
              >
                {tr('查看属性', 'Properties')}
              </button>
            )}
          </div>
          <nav className="breadcrumb" aria-label={tr('空间路径', 'Space path')}>
            {breadcrumb.map((space, index) => (
              <span key={space.id} className="breadcrumb__item">
                {index > 0 && <ArrowIcon size={11} className="breadcrumb__sep" />}
                <button
                  type="button"
                  className="breadcrumb__link"
                  onClick={() => selectSpace(space.id)}
                >
                  {space.name}
                </button>
              </span>
            ))}
          </nav>
          <div className="library-heading__line">
            <div>
              <h2>
                {activeSpace?.name === '书房'
                  ? tr('根空间', 'Root space')
                  : activeSpace?.name || tr('空间', 'Space')}
              </h2>
              <p>
                {scoped.size} {tr('条内容', 'items')} · {childSpaces.length}{' '}
                {tr('个子空间', 'subspaces')}
              </p>
            </div>
            <div className="library-actions">
              <button
                type="button"
                className="btn"
                disabled={!activeSpaceId || createCanvas.pending}
                onClick={async () => {
                  if (!activeSpaceId) return;
                  const entry = await createCanvas(activeSpaceId);
                  if (entry) {
                    selectNode(entry.node.id);
                    onNavigate('canvas', entry.node.id);
                  }
                }}
              >
                <PlusIcon size={15} /> {tr('白板', 'Whiteboard')}
              </button>
              <button
                type="button"
                className="btn btn--primary"
                disabled={!activeSpaceId || createNote.pending}
                data-testid="new-note"
                onClick={async () => {
                  if (activeSpaceId) {
                    const entry = await createNote(activeSpaceId);
                    if (entry) selectNode(entry.node.id);
                  }
                }}
              >
                <PlusIcon size={15} /> {tr('新建笔记', 'New note')}
              </button>
            </div>
          </div>
          {activeSpace?.description && <p>{activeSpace.description}</p>}
        </header>
        {childSpaces.length > 0 && (
          <div className="library-subspaces" aria-label={tr('子空间', 'Subspaces')}>
            {childSpaces.map((space) => (
              <button key={space.id} type="button" onClick={() => selectSpace(space.id)}>
                <LibraryIcon size={18} />
                <span>{space.name}</span>
                <small>
                  {content.data?.find((group) => group.spaceId === space.id)?.entries.length ?? 0}{' '}
                  {tr('条', 'items')}
                </small>
                <ArrowIcon size={13} />
              </button>
            ))}
          </div>
        )}
        <div className="library-controls">
          <div
            className="library-view-tabs"
            role="group"
            aria-label={tr('内容视图', 'Content views')}
          >
            {(['list', 'gallery', 'graph'] as const).map((view) => (
              <button
                type="button"
                key={view}
                aria-pressed={mode === view}
                disabled={saveView.pending || !activeSpaceId}
                onClick={() => {
                  if (activeSpaceId) {
                    if (view === 'graph') setInspectorOpen(false);
                    void saveView(activeSpaceId, { mode: view });
                  }
                }}
              >
                {view === 'list'
                  ? tr('列表', 'List')
                  : view === 'gallery'
                    ? tr('卡片', 'Cards')
                    : tr('图谱', 'Graph')}
              </button>
            ))}
          </div>
          <label className="library-search">
            <SearchIcon size={16} />
            <input
              aria-label={tr('搜索空间内容', 'Search space contents')}
              placeholder={tr('搜索内容', 'Search')}
              value={query}
              onChange={(event) => setQuery(event.target.value)}
            />
          </label>
          <div className="library-filters">
            <select
              aria-label={tr('类型筛选', 'Filter by type')}
              value={typeof type === 'string' ? type : ''}
              disabled={saveFilter.pending || !activeSpaceId}
              onChange={(event) =>
                void setFilter(
                  'type',
                  event.target.value
                    ? { field: 'type', operator: 'eq', value: event.target.value }
                    : null,
                )
              }
            >
              <option value="">{tr('全部类型', 'All types')}</option>
              {Object.keys(nodeTypes).map((id) => (
                <option key={id} value={id}>
                  {typeName(id as Node['type'])}
                </option>
              ))}
            </select>
            <select
              aria-label={tr('来源筛选', 'Filter by source')}
              value={typeof origin === 'string' ? origin : ''}
              disabled={saveFilter.pending || !activeSpaceId}
              onChange={(event) =>
                void setFilter(
                  'origin',
                  event.target.value
                    ? { field: 'origin', operator: 'eq', value: event.target.value }
                    : null,
                )
              }
            >
              <option value="">{tr('全部来源', 'All sources')}</option>
              {Object.keys(origins).map((id) => (
                <option key={id} value={id}>
                  {originName(id as Node['origin'])}
                </option>
              ))}
            </select>
            <select
              aria-label={tr('排序', 'Sort')}
              value={sort}
              disabled={saveView.pending || !activeSpaceId}
              onChange={(event) => changeSort(event.target.value)}
            >
              <option value="membership">{tr('归属顺序', 'Membership order')}</option>
              <option value="recent">{tr('最近更新', 'Recently updated')}</option>
              <option value="title">{tr('标题', 'Title')}</option>
              <option value="title:desc">{tr('标题（降序）', 'Title (descending)')}</option>
              <option value="updatedAt:asc">{tr('最早更新', 'Oldest updated')}</option>
              {activeFields.flatMap((field) => [
                <option key={field.id + ':asc'} value={field.id + ':asc'}>
                  {field.label}
                  {tr('（升序）', ' (ascending)')}
                </option>,
                <option key={field.id + ':desc'} value={field.id + ':desc'}>
                  {field.label}
                  {tr('（降序）', ' (descending)')}
                </option>,
              ])}
            </select>
            <label>
              <input
                type="checkbox"
                checked={includeChildren}
                onChange={(event) => setIncludeChildren(event.target.checked)}
              />{' '}
              {tr('含子空间', 'Include subspaces')}
            </label>
          </div>
        </div>
        <div className="library-aux">
          {activeSpace && (
            <DatabaseSettings
              key={activeSpace.id}
              space={activeSpace}
              fields={activeFields}
              templates={templates.data ?? []}
              nodes={index}
              onFilter={setFilter}
            />
          )}
          {activeSpaceId && (
            <details className="library-add-existing">
              <summary>{tr('加入已有内容', 'Add existing item')}</summary>
              <div className="library-actions">
                <select
                  className="ds-select"
                  aria-label={tr('选择已有内容', 'Choose existing item')}
                  value={existingNodeId}
                  onChange={(event) => setExistingNodeId(event.target.value)}
                >
                  <option value="">{tr('选择内容…', 'Choose an item…')}</option>
                  {[...index.values()]
                    .filter(
                      (node) =>
                        !content.data
                          ?.find((group) => group.spaceId === activeSpaceId)
                          ?.entries.some((entry) => entry.node.id === node.id),
                    )
                    .map((node) => (
                      <option key={node.id} value={node.id}>
                        {title(node)} · {typeName(node.type)}
                      </option>
                    ))}
                </select>
                <button
                  type="button"
                  className="btn"
                  disabled={!existingNodeId || attach.pending}
                  onClick={async () => {
                    if (existingNodeId && (await attach(existingNodeId, activeSpaceId))) {
                      selectNode(existingNodeId);
                      setExistingNodeId('');
                    }
                  }}
                >
                  {tr('加入空间', 'Add to space')}
                </button>
              </div>
            </details>
          )}
        </div>
        {error && (
          <p role="alert" className="library-error">
            {error}
          </p>
        )}
        <div className="library-results">
          <div className="library-results__header">
            <span>{tr('内容', 'Contents')}</span>
            <span>
              {entries.length} / {scoped.size}
            </span>
          </div>
          {mode === 'graph' ? (
            <RelationExplorer
              nodes={entries}
              membershipIds={new Set(scoped.keys())}
              focus={selected}
              notes={notes.data ?? []}
              related={related}
              focusRelations={current?.relations ?? []}
              focusLoading={Boolean(selected && details.loading)}
              onSelect={(id) => selectNode(id, false)}
            />
          ) : (
            <ul
              className={mode === 'gallery' ? 'library-gallery' : 'library-list'}
              data-testid="node-list"
            >
              {entries.map((node) => (
                <li key={node.id}>
                  <button
                    type="button"
                    className="library-node"
                    data-type={node.type}
                    aria-pressed={selectedNodeId === node.id}
                    onClick={() => selectNode(node.id)}
                    onDoubleClick={() => openNode(node)}
                    data-testid="node-row"
                  >
                    <span className="library-node__icon">
                      <NodeIcon type={node.type} />
                    </span>
                    <span className="library-node__text">
                      <strong>{title(node)}</strong>
                      {nodeExcerpt(node, noteIndex.get(node.id)) && (
                        <small>{nodeExcerpt(node, noteIndex.get(node.id))}</small>
                      )}
                    </span>
                    <PropertyChips
                      fields={activeFields}
                      values={propertyIndex.get(node.id)}
                      nodes={index}
                    />
                    <span className="library-node__meta">
                      {typeName(node.type)} · {originName(node.origin)}
                    </span>
                  </button>
                </li>
              ))}
            </ul>
          )}
          {entries.length === 0 && mode !== 'graph' && (
            <div className="library-empty">
              <LibraryIcon size={28} />
              <p>
                {scoped.size
                  ? tr('没有匹配的内容', 'No matching content')
                  : tr('这个空间还没有内容', 'This space is empty')}
              </p>
              <span>
                {scoped.size
                  ? tr('调整筛选条件或搜索词。', 'Adjust filters or search.')
                  : tr(
                      '新建笔记、白板，或从世界加入文章。',
                      'Create a note or board, or save an article from World.',
                    )}
              </span>
            </div>
          )}
        </div>
      </section>

      <aside
        className={`inspector library-inspector${selected && inspectorOpen ? ' library-inspector--selected' : ''}`}
      >
        {selected ? (
          <>
            <header className="library-inspector__header">
              <span className="library-node__icon" data-type={selected.type}>
                <NodeIcon type={selected.type} size={22} />
              </span>
              <button
                type="button"
                className="icon-btn"
                aria-label={tr('关闭属性', 'Close properties')}
                onClick={() => setInspectorOpen(false)}
              >
                ×
              </button>
            </header>
            <h2 className="inspector__title">{title(selected)}</h2>
            <p className="muted">
              {typeName(selected.type)} · {tr('来源', 'Source')} {originName(selected.origin)}
            </p>
            <button
              type="button"
              className="btn btn--primary"
              onClick={() => openNode(selected)}
              disabled={
                selected.type !== 'note' &&
                selected.type !== 'canvas' &&
                !(selected.type === 'article' && selected.originRef)
              }
              data-testid="open-node"
            >
              {selected.type === 'article'
                ? tr('在世界中打开', 'Open in World')
                : selected.type === 'canvas'
                  ? tr('编辑白板', 'Edit whiteboard')
                  : tr('打开', 'Open')}
            </button>
            <h3 className="inspector__section">{tr('属性', 'Properties')}</h3>
            <dl className="library-properties">
              <dt>{tr('类型', 'Type')}</dt>
              <dd>{typeName(selected.type)}</dd>
              <dt>{tr('来源', 'Source')}</dt>
              <dd>{originName(selected.origin)}</dd>
              <dt>{tr('创建', 'Created')}</dt>
              <dd>{new Date(selected.createdAt).toLocaleDateString(english ? 'en' : 'zh-CN')}</dd>
              <dt>{tr('更新', 'Updated')}</dt>
              <dd>{new Date(selected.updatedAt).toLocaleDateString(english ? 'en' : 'zh-CN')}</dd>
            </dl>
            {nodeExcerpt(selected, noteIndex.get(selected.id)) && (
              <p className="library-preview">{nodeExcerpt(selected, noteIndex.get(selected.id))}</p>
            )}
            <NodeProperties
              node={selected}
              fields={fields}
              spaces={nodeSpaces}
              values={propertyIndex.get(selected.id)}
              nodes={index}
            />
            <h3 className="inspector__section">
              {tr('所在空间', 'Spaces')} <span>{nodeSpaces.length}</span>
            </h3>
            <ul className="chip-list">
              {nodeSpaces.map((space) => (
                <li key={space.id} className="chip">
                  <button
                    className="library-chip-link"
                    type="button"
                    onClick={() => {
                      setSelectedSpaceId(space.id);
                      selectNode(selected.id);
                    }}
                  >
                    {space.name}
                  </button>
                  {space.id !== activeSpaceId && (
                    <button
                      type="button"
                      className="chip__remove"
                      aria-label={tr(`从 ${space.name} 移除`, `Remove from ${space.name}`)}
                      onClick={() => void detach(selected.id, space.id)}
                    >
                      ×
                    </button>
                  )}
                </li>
              ))}
            </ul>
            <div className="stack">
              <select
                className="ds-select"
                value={attachSpaceId}
                aria-label={tr('选择要加入的空间', 'Choose destination space')}
                onChange={(event) => setAttachSpaceId(event.target.value)}
              >
                <option value="">{tr('加入另一个空间…', 'Add to another space…')}</option>
                {attachable.map((space) => (
                  <option key={space.id} value={space.id}>
                    {space.name}
                  </option>
                ))}
              </select>
              <button
                type="button"
                className="btn btn--ghost"
                disabled={!attachSpaceId || attach.pending}
                onClick={async () => {
                  if (attachSpaceId && (await attach(selected.id, attachSpaceId)))
                    setAttachSpaceId('');
                }}
              >
                <PlusIcon size={14} /> {tr('加入', 'Add')}
              </button>
            </div>
            <h3 className="inspector__section">
              {tr('关系', 'Relations')} <span>{related.length}</span>
            </h3>
            <ul className="library-related">
              {related.map((entry) => (
                <li key={entry.nodeId}>
                  <button
                    type="button"
                    disabled={!entry.node}
                    onClick={() => selectNode(entry.nodeId)}
                  >
                    {entry.node && <NodeIcon type={entry.node.type} size={15} />}
                    <span>
                      {entry.node ? title(entry.node) : tr('不可用的节点', 'Unavailable node')}
                    </span>
                    <small>{direction(entry, tr)}</small>
                  </button>
                </li>
              ))}
            </ul>
            {showRelationForm ? (
              <div className="stack">
                <select
                  className="ds-select"
                  aria-label={tr('关联对象', 'Relation target')}
                  value={relationTarget}
                  onChange={(event) => setRelationTarget(event.target.value)}
                >
                  <option value="">{tr('选择关联内容…', 'Choose related item…')}</option>
                  {relationTargets.map((node) => (
                    <option key={node.id} value={node.id}>
                      {title(node)} · {typeName(node.type)}
                    </option>
                  ))}
                </select>
                <button
                  type="button"
                  className="btn btn--ghost"
                  disabled={!relationTarget || createRelation.pending}
                  onClick={async () => {
                    if (relationTarget && (await createRelation(selected.id, relationTarget))) {
                      setRelationTarget('');
                      setShowRelationForm(false);
                    }
                  }}
                >
                  {tr('建立关联', 'Create relation')}
                </button>
              </div>
            ) : (
              <button
                type="button"
                className="btn btn--ghost"
                onClick={() => setShowRelationForm(true)}
              >
                <PlusIcon size={14} /> {tr('添加关联', 'Add relation')}
              </button>
            )}
          </>
        ) : (
          <div className="library-inspector__empty">
            <LibraryIcon size={25} />
            <h2>{tr('内容属性', 'Item properties')}</h2>
            <p>
              {tr(
                '选择内容，查看来源、归属与关系。',
                'Select an item to inspect its source, spaces and links.',
              )}
            </p>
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
  actionsId,
  onToggleActions,
  onCancelRename,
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
  actionsId: string | null;
  onToggleActions: (id: string) => void;
  onCancelRename: () => void;
  spaces: Space[];
  onSelect: (id: string) => void;
  onStartRename: (space: Space) => void;
  onChangeEditingName: (value: string) => void;
  onCommitRename: () => void;
  onDelete: (id: string) => void;
  onMove: (id: string, parentId: string | null) => void;
}) {
  const { tr } = useLibraryText();
  const isEditing = editingId === node.space.id;
  const showActions = actionsId === node.space.id;
  const actionRegionId = `space-actions-${node.space.id}`;
  const actionTrigger = useRef<HTMLButtonElement>(null);
  const restoreAfterRename = useRef(false);
  useEffect(() => {
    if (!isEditing && restoreAfterRename.current) {
      restoreAfterRename.current = false;
      actionTrigger.current?.focus();
    }
  }, [isEditing]);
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
        className={`tree__item library-space-row${selectedId === node.space.id ? ' is-active' : ''}`}
        style={{ paddingLeft: 8 + Math.min(depth, 5) * 10 }}
      >
        <div className="library-space-row__main">
          {isEditing ? (
            <input
              className="tree__rename"
              value={editingName}
              autoFocus
              onChange={(event) => onChangeEditingName(event.target.value)}
              onKeyDown={(event) => {
                if (event.key === 'Enter') {
                  event.preventDefault();
                  restoreAfterRename.current = true;
                  onCommitRename();
                }
                if (event.key === 'Escape') {
                  event.preventDefault();
                  event.stopPropagation();
                  restoreAfterRename.current = true;
                  onCancelRename();
                }
              }}
              onBlur={onCommitRename}
              aria-label={tr('重命名空间', 'Rename space')}
            />
          ) : (
            <button
              type="button"
              className="tree__hit"
              aria-current={selectedId === node.space.id ? 'page' : undefined}
              onClick={() => onSelect(node.space.id)}
              data-testid="space-item"
              title={node.space.name}
            >
              <LibraryIcon size={15} />
              <span className="tree__name">{node.space.name}</span>
            </button>
          )}
          <button
            type="button"
            ref={actionTrigger}
            className="icon-btn library-space-row__disclosure"
            aria-label={tr(`空间操作 ${node.space.name}`, `Space actions for ${node.space.name}`)}
            aria-controls={actionRegionId}
            aria-expanded={showActions && !isEditing}
            disabled={isEditing}
            onClick={() => onToggleActions(node.space.id)}
          >
            <span aria-hidden="true">⋯</span>
          </button>
        </div>
        <div
          className="library-space-row__actions"
          id={actionRegionId}
          hidden={!showActions || isEditing}
        >
          <button
            type="button"
            className="icon-btn icon-btn--xs"
            title={tr('重命名', 'Rename')}
            aria-label={tr(`重命名 ${node.space.name}`, `Rename ${node.space.name}`)}
            onClick={() => onStartRename(node.space)}
          >
            <span aria-hidden>✎</span>
          </button>
          <select
            className="tree__move"
            value=""
            aria-label={tr(`移动 ${node.space.name}`, `Move ${node.space.name}`)}
            onChange={(event) => {
              if (event.target.value === '') return;
              onMove(node.space.id, event.target.value === '__root' ? null : event.target.value);
            }}
          >
            <option value="">{tr('移动…', 'Move…')}</option>
            <option value="__root">{tr('根', 'Root')}</option>
            {moveTargets.map((space) => (
              <option key={space.id} value={space.id}>
                {space.name}
              </option>
            ))}
          </select>
          <button
            type="button"
            className="icon-btn icon-btn--xs editor__danger"
            title={tr('删除空间', 'Delete space')}
            aria-label={tr(`删除 ${node.space.name}`, `Delete ${node.space.name}`)}
            onClick={() => onDelete(node.space.id)}
          >
            <TrashIcon size={13} />
          </button>
        </div>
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
              actionsId={actionsId}
              onToggleActions={onToggleActions}
              onCancelRename={onCancelRename}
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
