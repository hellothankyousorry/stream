import {
  forceSimulation,
  forceLink,
  forceManyBody,
  forceCollide,
  forceCenter,
  forceX,
  forceY,
} from 'd3-force';
import type { SimulationNodeDatum, SimulationLinkDatum } from 'd3-force';
import { extractNoteLinkIds } from '@stream/core';
import type { Node, NoteEntry, Relation } from '@stream/core';

/** Deliberate display limits, applied before computing a layout or requesting scope relations. */
export const GRAPH_NODE_LIMIT = 100;
export const GRAPH_EDGE_LIMIT = 350;

export interface GraphNode {
  node: Node;
  outside: boolean;
}

export interface GraphEdge {
  source: string;
  target: string;
  markdown: boolean;
  kinds: string[];
}

export interface GraphProjection {
  nodes: GraphNode[];
  edges: GraphEdge[];
  omittedNodes: number;
  omittedEdges: number;
}

/** Both edge sources point at the same stable Node ids. Membership never generates an edge. */
export function graphProjection(
  scope: Node[],
  notes: NoteEntry[],
  relations: Relation[],
  focus: Node | null,
  neighbors: Node[],
): GraphProjection {
  const scoped = new Set(scope.map((node) => node.id));
  const candidates = new Map(
    (focus ? [focus, ...neighbors] : scope).map((node) => [node.id, node]),
  );
  const nodes = [...candidates.values()]
    .slice(0, GRAPH_NODE_LIMIT)
    .map((node) => ({ node, outside: !scoped.has(node.id) }));
  const visible = new Set(nodes.map(({ node }) => node.id));
  const byPair = new Map<string, GraphEdge>();
  function add(source: string, target: string, kind?: string) {
    if (
      source === target ||
      !visible.has(source) ||
      !visible.has(target) ||
      (focus && source !== focus.id && target !== focus.id)
    )
      return;
    const key = `${source}:${target}`;
    const edge = byPair.get(key) ?? { source, target, markdown: false, kinds: [] };
    if (kind === undefined) edge.markdown = true;
    else if (!edge.kinds.includes(kind)) edge.kinds.push(kind);
    byPair.set(key, edge);
  }
  for (const { node, note } of notes) {
    if (!visible.has(node.id)) continue;
    for (const target of extractNoteLinkIds(note.text)) add(node.id, target);
  }
  for (const relation of relations)
    add(relation.fromNodeId, relation.toNodeId, relation.label || relation.kind);
  return {
    nodes,
    edges: [...byPair.values()].slice(0, GRAPH_EDGE_LIMIT),
    omittedNodes: Math.max(0, candidates.size - nodes.length),
    omittedEdges: Math.max(0, byPair.size - GRAPH_EDGE_LIMIT),
  };
}

interface ForceNode extends SimulationNodeDatum {
  id: string;
  radius: number;
}

interface ForceEdge extends SimulationLinkDatum<ForceNode> {
  source: string;
  target: string;
}

export interface Point {
  x: number;
  y: number;
  radius: number;
}
export interface GraphLayout {
  points: Map<string, Point>;
  view: { x: number; y: number; width: number; height: number };
}

/** Settled, deterministic D3 layout: no animation loop or stored positions in the domain. */
export function layoutGraph(graph: GraphProjection): GraphLayout {
  const degree = new Map<string, number>();
  for (const edge of graph.edges) {
    degree.set(edge.source, (degree.get(edge.source) ?? 0) + 1);
    degree.set(edge.target, (degree.get(edge.target) ?? 0) + 1);
  }
  const nodes: ForceNode[] = graph.nodes.map(({ node }) => ({
    id: node.id,
    radius: 13 + Math.min(9, Math.sqrt(degree.get(node.id) ?? 0) * 2),
  }));
  const links: ForceEdge[] = graph.edges.map(({ source, target }) => ({ source, target }));
  forceSimulation(nodes)
    .force(
      'links',
      forceLink<ForceNode, ForceEdge>(links)
        .id((node) => node.id)
        .distance(115)
        .strength(0.65),
    )
    .force('charge', forceManyBody().strength(-205))
    .force(
      'collision',
      forceCollide<ForceNode>().radius((node) => node.radius + 24),
    )
    .force('center', forceCenter(0, 0))
    .force('x', forceX(0).strength(0.06))
    .force('y', forceY(0).strength(0.06))
    .stop()
    .tick(180);
  const points = new Map(
    nodes.map((node) => [node.id, { x: node.x ?? 0, y: node.y ?? 0, radius: node.radius }]),
  );
  const xs = [...points.values()].map((point) => point.x);
  const ys = [...points.values()].map((point) => point.y);
  const minX = Math.min(-135, ...xs) - 84;
  const maxX = Math.max(135, ...xs) + 84;
  const minY = Math.min(-85, ...ys) - 52;
  const maxY = Math.max(85, ...ys) + 66;
  return { points, view: { x: minX, y: minY, width: maxX - minX, height: maxY - minY } };
}

/** Begin and end at the visible boundary of each node so arrowheads are readable. */
export function linkPath(from: Point, to: Point, reciprocal: boolean): string {
  const dx = to.x - from.x;
  const dy = to.y - from.y;
  const distance = Math.hypot(dx, dy) || 1;
  const ux = dx / distance;
  const uy = dy / distance;
  const offset = reciprocal ? 14 : 0;
  return `M ${from.x + ux * from.radius} ${from.y + uy * from.radius} Q ${(from.x + to.x) / 2 - uy * offset} ${(from.y + to.y) / 2 + ux * offset} ${to.x - ux * (to.radius + 4)} ${to.y - uy * (to.radius + 4)}`;
}
