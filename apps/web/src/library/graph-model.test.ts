import { describe, expect, it } from 'vitest';
import { makeNode, makeNote, makeRelation, noteLink } from '@stream/core';
import { graphProjection, layoutGraph, GRAPH_NODE_LIMIT, GRAPH_EDGE_LIMIT } from './graph-model';

describe('relationship graph', () => {
  it('shows actual directed relation and Markdown links without inferring membership edges', () => {
    const a = makeNode({ type: 'note', title: 'One' });
    const b = makeNode({ type: 'article', title: 'Two' });
    const c = makeNode({ type: 'note', title: 'Three' });
    const note = { node: a, note: makeNote({ nodeId: a.id, text: noteLink(c.id, 'Three') }) };
    const duplicate = makeRelation({ fromNodeId: a.id, toNodeId: c.id });
    const other = makeRelation({ fromNodeId: b.id, toNodeId: a.id });
    const graph = graphProjection([a, b, c, a], [note], [duplicate, duplicate, other], null, []);
    expect(graph.nodes).toHaveLength(3);
    expect(graph.edges).toEqual([
      { source: a.id, target: c.id, markdown: true, kinds: ['references'] },
      { source: b.id, target: a.id, markdown: false, kinds: ['references'] },
    ]);
    const local = graphProjection([b], [note], [duplicate, other], a, [b, c]);
    expect(local.nodes.map(({ outside }) => outside)).toEqual([true, false, true]);
    expect(local.edges).toHaveLength(2);
  });

  it('bounds a dense graph and computes finite repeatable positions', () => {
    const nodes = Array.from({ length: GRAPH_NODE_LIMIT + 20 }, (_, index) =>
      makeNode({ type: 'note', title: `Node ${index}` }),
    );
    const relations = nodes.flatMap((node, index) =>
      nodes
        .slice(index + 1, index + 8)
        .map((target) => makeRelation({ fromNodeId: node.id, toNodeId: target.id })),
    );
    const graph = graphProjection(nodes, [], relations, null, []);
    expect(graph.nodes).toHaveLength(GRAPH_NODE_LIMIT);
    expect(graph.omittedNodes).toBe(20);
    expect(graph.edges).toHaveLength(GRAPH_EDGE_LIMIT);
    expect(graph.omittedEdges).toBeGreaterThan(0);
    const layout = layoutGraph(graph);
    expect(layout.points.size).toBe(GRAPH_NODE_LIMIT);
    for (const point of layout.points.values()) {
      expect(Number.isFinite(point.x) && Number.isFinite(point.y)).toBe(true);
    }
    expect(layoutGraph(graph)).toEqual(layout);
  });
});
