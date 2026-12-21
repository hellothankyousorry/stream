import { describe, expect, it } from 'vitest';
import { makeNode, makeNote, makeRelation, noteLink } from '@stream/core';
import {
  graphProjection,
  layoutGraph,
  GRAPH_NODE_LIMIT,
  GRAPH_EDGE_LIMIT,
  expandSecondHop,
} from './graph-model';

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

  it('expands real incoming and outgoing second-hop edges but does not infer membership links', async () => {
    const a = makeNode({ type: 'note', title: 'Focus' });
    const b = makeNode({ type: 'note', title: 'First hop' });
    const c = makeNode({ type: 'note', title: 'Second hop' });
    const d = makeNode({ type: 'note', title: 'Second backlink' });
    const shared = makeNode({ type: 'note', title: 'Unrelated member' });
    const notes = [
      { node: d, note: makeNote({ nodeId: d.id, text: noteLink(b.id, 'First hop') }) },
    ];
    const start = makeRelation({ fromNodeId: a.id, toNodeId: b.id });
    const next = makeRelation({ fromNodeId: b.id, toNodeId: c.id });
    const opposite = makeRelation({ fromNodeId: c.id, toNodeId: b.id });
    const stored = new Map([a, b, c, d, shared].map((node) => [node.id, node]));
    const result = await expandSecondHop(
      {
        listRelations: (id) =>
          Promise.resolve(
            [start, next, next, opposite].filter(
              (edge) => edge.fromNodeId === id || edge.toNodeId === id,
            ),
          ),
        getNode: (id) => Promise.resolve(stored.get(id) ?? null),
      },
      a,
      [b],
      notes,
    );
    expect(result.nodes.map((node) => node.id).sort()).toEqual([c.id, d.id].sort());
    const graph = graphProjection(
      [a, shared],
      notes,
      [start, ...result.relations],
      a,
      [b, ...result.nodes],
      { depth: 2, membershipIds: new Set([a.id, b.id, shared.id]) },
    );
    expect(graph.nodes.map(({ node }) => node.id)).not.toContain(shared.id);
    expect(graph.nodes.find(({ node }) => node.id === b.id)?.outside).toBe(false);
    expect(graph.edges).toHaveLength(4);
    expect(
      graph.edges.some((edge) => edge.source === d.id && edge.target === b.id && edge.markdown),
    ).toBe(true);
    expect(graph.edges.some((edge) => edge.source === b.id && edge.target === c.id)).toBe(true);
    expect(graph.edges.some((edge) => edge.source === c.id && edge.target === b.id)).toBe(true);
  });

  it('bounds second-hop reads and reports candidates omitted before resolving them', async () => {
    const focus = makeNode({ type: 'note' });
    const first = Array.from({ length: 10 }, () => makeNode({ type: 'note' }));
    const next = Array.from({ length: 130 }, () => makeNode({ type: 'article' }));
    const all = new Map([focus, ...first, ...next].map((node) => [node.id, node]));
    const relations = first.flatMap((node) =>
      next.map((target) => makeRelation({ fromNodeId: node.id, toNodeId: target.id })),
    );
    let relationReads = 0;
    let nodeReads = 0;
    const store = {
      listRelations: (id: string) => {
        relationReads += 1;
        return Promise.resolve(relations.filter((edge) => edge.fromNodeId === id));
      },
      getNode: (id: string) => {
        nodeReads += 1;
        return Promise.resolve(all.get(id) ?? null);
      },
    };
    const expanded = await expandSecondHop(store, focus, first, []);
    expect(relationReads).toBe(first.length);
    expect(nodeReads).toBe(GRAPH_NODE_LIMIT - first.length - 1);
    expect(expanded.omittedCandidates).toBe(next.length - nodeReads);
    const graph = graphProjection(
      [focus],
      [],
      expanded.relations,
      focus,
      [...first, ...expanded.nodes],
      { depth: 2 },
    );
    expect(graph.nodes).toHaveLength(GRAPH_NODE_LIMIT);
    expect(graph.edges).toHaveLength(GRAPH_EDGE_LIMIT);
    expect(graph.omittedEdges).toBeGreaterThan(0);
    expect(layoutGraph(graph).points.size).toBe(GRAPH_NODE_LIMIT);
    relationReads = 0;
    nodeReads = 0;
    await expandSecondHop(store, focus, next, []);
    expect([relationReads, nodeReads]).toEqual([0, 0]);
  });
});
