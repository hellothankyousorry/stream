import { describe, expect, it } from 'vitest';
import { makeNode, makeNote, makeRelation, noteLink } from '@stream/core';
import { filterNodes, relationships } from './model';

describe('Library projections', () => {
  const first = makeNode({ type: 'note', title: '知识', origin: 'notes' });
  const second = makeNode({ type: 'article', title: '阅读', origin: 'world' });
  const third = makeNode({ type: 'note', title: '表达' });
  const notes = [
    { node: first, note: makeNote({ nodeId: first.id, text: noteLink(third.id, '表达') }) },
    { node: third, note: makeNote({ nodeId: third.id, text: noteLink(first.id, '知识') }) },
  ];

  it('combines title, body, provenance and type filters', () => {
    const index = new Map(notes.map((entry) => [entry.node.id, entry]));
    expect(filterNodes([first, second, third], index, '表达', 'note', 'notes', 'title')).toEqual([
      first,
    ]);
    expect(
      filterNodes([first, second, third], index, '', 'article', 'world', 'membership'),
    ).toEqual([second]);
  });

  it('unifies duplicate links and explicit relationships and preserves direction', () => {
    const relations = [
      makeRelation({ fromNodeId: first.id, toNodeId: third.id }),
      makeRelation({ fromNodeId: second.id, toNodeId: first.id }),
    ];
    expect(relationships(first.id, notes, relations)).toEqual([
      { nodeId: third.id, incoming: true, outgoing: true, kinds: ['正文链接', 'references'] },
      { nodeId: second.id, incoming: true, outgoing: false, kinds: ['references'] },
    ]);
  });
});
