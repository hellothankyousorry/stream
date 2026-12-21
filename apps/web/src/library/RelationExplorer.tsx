import { useEffect, useId, useMemo, useRef, useState } from 'react';
import type { Node, NoteEntry, Relation } from '@stream/core';
import { LibraryIcon, NoteIcon, WorldIcon } from '../components/icons';
import { useQuery } from '../lib/hooks';
import type { Relationship } from './model';
import {
  GRAPH_NODE_LIMIT,
  graphProjection,
  layoutGraph,
  linkPath,
  expandSecondHop,
  EMPTY_SECOND_HOP,
} from './graph-model';
import { relationKind, useLibraryText } from './i18n';
import type { LibraryTranslate } from './i18n';

export function NodeIcon({ type, size = 18 }: { type: Node['type']; size?: number }) {
  if (type === 'note') return <NoteIcon size={size} />;
  if (type === 'article') return <WorldIcon size={size} />;
  return <LibraryIcon size={size} />;
}

export interface RelatedNode extends Relationship {
  node: Node | null;
}

export function direction(related: Relationship, tr: LibraryTranslate = (zh) => zh): string {
  if (related.incoming && related.outgoing) return tr('双向', 'Mutual');
  return related.incoming ? tr('引用此项', 'Links here') : tr('引用对象', 'Links to');
}

const EMPTY_RELATIONS: Relation[] = [];

export function RelationExplorer({
  nodes,
  membershipIds,
  notes,
  focus,
  related,
  focusRelations,
  focusLoading,
  onSelect,
}: {
  nodes: Node[];
  membershipIds: ReadonlySet<string>;
  notes: NoteEntry[];
  focus: Node | null;
  related: RelatedNode[];
  focusRelations: Relation[];
  focusLoading: boolean;
  onSelect: (id: string | null) => void;
}) {
  const { tr, typeName, title } = useLibraryText();
  const [depth, setDepth] = useState<1 | 2>(1);
  const scopeKey = JSON.stringify(nodes.slice(0, GRAPH_NODE_LIMIT).map((node) => node.id));
  const scope = useQuery(
    async (store) => {
      if (focus) return { key: scopeKey, relations: EMPTY_RELATIONS };
      const batches = await Promise.all(
        nodes.slice(0, GRAPH_NODE_LIMIT).map((node) => store.listRelations(node.id)),
      );
      return { key: scopeKey, relations: batches.flat() };
    },
    [scopeKey, focus?.id],
  );
  const scopeRelations = scope.data?.key === scopeKey ? scope.data.relations : EMPTY_RELATIONS;
  const firstHop = useMemo(
    () => related.flatMap((entry) => (entry.node ? [entry.node] : [])),
    [related],
  );
  const expansionKey = JSON.stringify([focus?.id, depth, ...firstHop.map((node) => node.id)]);
  const expansion = useQuery(
    async (store) => ({
      key: expansionKey,
      result:
        focus && depth === 2
          ? await expandSecondHop(store, focus, firstHop, notes)
          : EMPTY_SECOND_HOP,
    }),
    [expansionKey, notes],
  );
  const secondHop =
    depth === 2 && expansion.data?.key === expansionKey ? expansion.data.result : EMPTY_SECOND_HOP;
  const graph = useMemo(
    () =>
      graphProjection(
        nodes,
        notes,
        focus ? [...focusRelations, ...secondHop.relations] : scopeRelations,
        focus,
        [...firstHop, ...secondHop.nodes],
        { depth, membershipIds },
      ),
    [
      nodes,
      notes,
      focus,
      firstHop,
      secondHop,
      focusRelations,
      scopeRelations,
      depth,
      membershipIds,
    ],
  );
  // Only structural changes invalidate viewport positions; property updates and
  // translation changes must not make every node jump or reset a user's zoom.
  const layout = useMemo(() => layoutGraph(graph), [graph]);
  const [zoom, setZoom] = useState(1);
  const [pan, setPan] = useState({ x: 0, y: 0 });
  const [hovered, setHovered] = useState<string | null>(null);
  const drag = useRef<{
    pointer: number;
    x: number;
    y: number;
    originX: number;
    originY: number;
    scale: number;
  } | null>(null);
  const marker = useId();
  const viewport = {
    x: layout.view.x + (layout.view.width - layout.view.width / zoom) / 2 + pan.x,
    y: layout.view.y + (layout.view.height - layout.view.height / zoom) / 2 + pan.y,
    width: layout.view.width / zoom,
    height: layout.view.height / zoom,
  };
  const reset = () => {
    setZoom(1);
    setPan({ x: 0, y: 0 });
  };
  useEffect(() => {
    setZoom(1);
    setPan({ x: 0, y: 0 });
    setHovered(null);
  }, [focus?.id, scopeKey, depth]);

  const degree = new Set(graph.edges.flatMap((edge) => [edge.source, edge.target]));
  const activeId = hovered ?? (depth === 1 ? focus?.id : undefined);
  const neighbors = new Set(
    graph.edges.flatMap((edge) =>
      edge.source === activeId ? [edge.target] : edge.target === activeId ? [edge.source] : [],
    ),
  );
  const pairKeys = new Set(graph.edges.map((edge) => `${edge.source}:${edge.target}`));
  const graphNodesById = new Map(graph.nodes.map(({ node }) => [node.id, node]));
  const unavailable = focus
    ? related.filter((entry) => !entry.node).length + secondHop.unavailable
    : 0;
  const loading = focus ? focusLoading || (depth === 2 && expansion.loading) : scope.loading;
  const zoomBy = (factor: number) =>
    setZoom((current) => Math.min(3, Math.max(0.7, current * factor)));

  return (
    <div className="library-graph" data-testid="relation-graph">
      <div className="library-graph__toolbar">
        <div className="library-graph__mode">
          <button
            type="button"
            className="btn btn--ghost"
            aria-pressed={!focus}
            onClick={() => onSelect(null)}
          >
            {tr('空间图谱', 'Space graph')}
          </button>
          {focus && (
            <span className="library-graph__focus-name">
              {tr('局部', 'Local')} · {title(focus)}
            </span>
          )}
          {focus && (
            <select
              aria-label={tr('关系深度', 'Relationship depth')}
              value={depth}
              onChange={(event) => setDepth(event.target.value === '2' ? 2 : 1)}
            >
              <option value="1">{tr('一阶关系', '1 hop')}</option>
              <option value="2">{tr('二阶关系', '2 hops')}</option>
            </select>
          )}
          <select
            aria-label={tr('聚焦节点', 'Focus node')}
            value={focus?.id ?? ''}
            onChange={(event) => onSelect(event.target.value || null)}
          >
            <option value="">{tr('选择节点…', 'Choose a node…')}</option>
            {focus && !nodes.some((node) => node.id === focus.id) && (
              <option value={focus.id}>{title(focus)}</option>
            )}
            {nodes.slice(0, GRAPH_NODE_LIMIT).map((node) => (
              <option key={node.id} value={node.id}>
                {title(node)}
              </option>
            ))}
          </select>
        </div>
        <div className="library-graph__zoom" role="group" aria-label={tr('图谱缩放', 'Graph zoom')}>
          <button
            className="icon-btn"
            type="button"
            aria-label={tr('缩小图谱', 'Zoom out')}
            disabled={zoom <= 0.7}
            onClick={() => zoomBy(1 / 1.25)}
          >
            −
          </button>
          <output aria-live="polite">{Math.round(zoom * 100)}%</output>
          <button
            className="icon-btn"
            type="button"
            aria-label={tr('放大图谱', 'Zoom in')}
            disabled={zoom >= 3}
            onClick={() => zoomBy(1.25)}
          >
            +
          </button>
          <button className="btn btn--ghost" type="button" onClick={reset}>
            {tr('复位', 'Reset')}
          </button>
        </div>
      </div>
      <div className="library-graph__canvas" data-empty={graph.nodes.length === 0}>
        {graph.nodes.length > 0 && (
          <svg
            className="library-graph__svg"
            data-testid="graph-viewport"
            aria-label={tr(
              '知识关系图，方向键平移，Tab 选择节点',
              'Knowledge graph, arrow keys pan, Tab selects nodes',
            )}
            tabIndex={0}
            viewBox={`${viewport.x} ${viewport.y} ${viewport.width} ${viewport.height}`}
            onKeyDown={(event) => {
              const amount = 28 / zoom;
              const moves: Record<string, { x: number; y: number }> = {
                ArrowLeft: { x: -amount, y: 0 },
                ArrowRight: { x: amount, y: 0 },
                ArrowUp: { x: 0, y: -amount },
                ArrowDown: { x: 0, y: amount },
              };
              const move = moves[event.key];
              if (!move) return;
              event.preventDefault();
              setPan((current) => ({ x: current.x + move.x, y: current.y + move.y }));
            }}
            onPointerDown={(event) => {
              if (event.target !== event.currentTarget || event.button !== 0) return;
              const rect = event.currentTarget.getBoundingClientRect();
              drag.current = {
                pointer: event.pointerId,
                x: event.clientX,
                y: event.clientY,
                originX: pan.x,
                originY: pan.y,
                scale: Math.max(viewport.width / rect.width, viewport.height / rect.height),
              };
              event.currentTarget.setPointerCapture(event.pointerId);
            }}
            onPointerMove={(event) => {
              const moving = drag.current;
              if (!moving || moving.pointer !== event.pointerId) return;
              setPan({
                x: moving.originX - (event.clientX - moving.x) * moving.scale,
                y: moving.originY - (event.clientY - moving.y) * moving.scale,
              });
            }}
            onLostPointerCapture={() => {
              drag.current = null;
            }}
          >
            <defs>
              <marker
                id={marker}
                viewBox="0 0 10 10"
                refX="8"
                refY="5"
                markerWidth="5"
                markerHeight="5"
                orient="auto-start-reverse"
              >
                <path d="M 0 0 L 10 5 L 0 10 z" fill="context-stroke" />
              </marker>
            </defs>
            <g className="library-graph__edges">
              {graph.edges.map((edge) => {
                const from = layout.points.get(edge.source);
                const to = layout.points.get(edge.target);
                if (!from || !to) return null;
                const connected = !activeId || edge.source === activeId || edge.target === activeId;
                const source = graphNodesById.get(edge.source);
                const target = graphNodesById.get(edge.target);
                return (
                  <path
                    key={`${edge.source}:${edge.target}`}
                    data-testid="graph-edge"
                    data-markdown={edge.markdown}
                    data-explicit={edge.kinds.length > 0}
                    data-muted={!connected}
                    d={linkPath(from, to, pairKeys.has(`${edge.target}:${edge.source}`))}
                    markerEnd={`url(#${marker})`}
                  >
                    <title>
                      {source && target ? `${title(source)} → ${title(target)}` : ''} ·{' '}
                      {[
                        ...(edge.markdown ? [tr('正文链接', 'Note link')] : []),
                        ...edge.kinds.map((kind) => relationKind(kind, tr)),
                      ].join(' · ')}
                    </title>
                  </path>
                );
              })}
            </g>
            {graph.nodes.map(({ node, outside }) => {
              const position = layout.points.get(node.id);
              if (!position) return null;
              const selected = focus?.id === node.id;
              const highlighted = selected || node.id === activeId || neighbors.has(node.id);
              const label = title(node);
              const showLabel = graph.nodes.length <= 20 || highlighted || zoom >= 1.6;
              return (
                <g
                  key={node.id}
                  data-testid="graph-node"
                  data-node-id={node.id}
                  data-type={node.type}
                  data-outside={outside}
                  data-selected={selected}
                  data-muted={Boolean(activeId) && !highlighted}
                  className="library-graph__node"
                  transform={`translate(${position.x}, ${position.y})`}
                  role="button"
                  tabIndex={0}
                  aria-label={`${label} · ${typeName(node.type)}${outside ? tr(' · 空间外', ' · Outside space') : ''}`}
                  aria-pressed={selected}
                  onClick={() => onSelect(node.id)}
                  onKeyDown={(event) => {
                    if (event.key === 'Enter' || event.key === ' ') {
                      event.preventDefault();
                      onSelect(node.id);
                    }
                  }}
                  onMouseEnter={() => setHovered(node.id)}
                  onMouseLeave={() => setHovered(null)}
                  onFocus={() => setHovered(node.id)}
                  onBlur={() => setHovered(null)}
                >
                  <circle className="library-graph__node-ring" r={position.radius + 5} />
                  <circle
                    className="library-graph__node-dot"
                    r={position.radius}
                    data-isolated={!degree.has(node.id)}
                  />
                  <g transform="translate(-7 -7)" aria-hidden="true">
                    <NodeIcon type={node.type} size={14} />
                  </g>
                  {showLabel && (
                    <text textAnchor="middle" y={position.radius + 17}>
                      {Array.from(label).length > 22
                        ? Array.from(label).slice(0, 21).join('') + '…'
                        : label}
                    </text>
                  )}
                  <title>
                    {label} · {typeName(node.type)}
                    {outside ? tr(' · 空间外', ' · Outside space') : ''}
                  </title>
                </g>
              );
            })}
          </svg>
        )}
        {graph.nodes.length === 0 && (
          <div className="library-graph__empty">
            {loading
              ? tr('正在读取关系…', 'Loading relationships…')
              : tr('没有可显示的内容', 'No matching content')}
          </div>
        )}
        {graph.nodes.length > 0 && graph.edges.length === 0 && !loading && (
          <p className="library-graph__hint">
            {tr('当前范围没有引用关系', 'No links in this scope')}
          </p>
        )}
        {loading && graph.nodes.length > 0 && (
          <p className="library-graph__hint" role="status">
            {tr('正在读取关系…', 'Loading relationships…')}
          </p>
        )}
      </div>
      <div className="library-graph__legend">
        <span>
          <i className="library-graph__legend-dot" data-type="note" />
          {typeName('note')}
        </span>
        <span>
          <i className="library-graph__legend-dot" data-type="article" />
          {typeName('article')}
        </span>
        <span>
          <i className="library-graph__legend-dot" data-type="canvas" />
          {tr('白板与其他', 'Boards & other')}
        </span>
        <span>
          <i className="library-graph__legend-line" />
          {tr('显式关联', 'Explicit relation')}
        </span>
        <span>
          <i className="library-graph__legend-line is-dashed" />
          {tr('正文链接', 'Note link')}
        </span>
      </div>
      <p className="library-graph__stats" aria-live="polite">
        {graph.nodes.length} {tr('个节点', 'nodes')} · {graph.edges.length} {tr('条连线', 'links')}
        {graph.omittedNodes > 0 &&
          tr(
            ` · 隐藏 ${graph.omittedNodes} 个节点（范围上限）`,
            ` · ${graph.omittedNodes} nodes omitted (display limit)`,
          )}
        {graph.omittedEdges > 0 &&
          tr(
            ` · 隐藏 ${graph.omittedEdges} 条连线（上限）`,
            ` · ${graph.omittedEdges} links omitted (limit)`,
          )}
        {focus &&
          depth === 2 &&
          secondHop.omittedCandidates > 0 &&
          tr(
            ` · ${secondHop.omittedCandidates} 个候选节点未展开（范围上限）`,
            ` · ${secondHop.omittedCandidates} candidates not expanded (display limit)`,
          )}
        {focus &&
          depth === 2 &&
          !loading &&
          firstHop.length >= GRAPH_NODE_LIMIT - 1 &&
          tr(' · 一阶关系已占满范围', ' · First hop fills the display limit')}
        {unavailable > 0 &&
          tr(` · ${unavailable} 个关联节点不可用`, ` · ${unavailable} linked nodes unavailable`)}
      </p>
      {focus && depth === 2 && expansion.error && (
        <p className="library-error" role="alert">
          {expansion.error}
        </p>
      )}
      {scope.error && !focus && (
        <p className="library-error" role="alert">
          {scope.error}
        </p>
      )}
    </div>
  );
}
