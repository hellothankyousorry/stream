import { describe, expect, it } from 'vitest';
import {
  countWords,
  makeCapture,
  makeFeedItem,
  makeMembership,
  makeNode,
  makeNote,
  makeRelation,
  makeSource,
  makeSpace,
  spaceSchema,
} from '../src/index.js';

describe('space', () => {
  it('fills the three facets with defaults', () => {
    const space = makeSpace({ name: 'Root', orderKey: 'i' });
    expect(space.container.acceptsNodes).toBe(true);
    expect(space.workspace.aiAssist).toBe(false);
    expect(space.view.mode).toBe('list');
    expect(space.deletedAt).toBeNull();
    expect(space.id).toMatch(/^[0-9a-f-]{36}$/);
  });

  it('rejects an empty name', () => {
    expect(() => spaceSchema.parse({ name: '', orderKey: 'i' })).toThrow();
  });

  it('does not inherit defaults from another instance (no shared mutable state)', () => {
    const a = makeSpace({ name: 'A', orderKey: 'i' });
    const b = makeSpace({ name: 'B', orderKey: 'j' });
    a.workspace.pinnedNodeIds.push('x');
    a.view.visibleFields.push('title');
    expect(b.workspace.pinnedNodeIds).toEqual([]);
    expect(b.view.visibleFields).toEqual([]);
  });
});

describe('node & note', () => {
  it('defaults node provenance to library', () => {
    const node = makeNode({ type: 'note' });
    expect(node.origin).toBe('library');
    expect(node.deletedAt).toBeNull();
  });

  it('counts words for latin and cjk text', () => {
    expect(countWords('hello brave new world')).toBe(4);
    expect(countWords('你好，世界')).toBe(2);
    expect(countWords('')).toBe(0);
  });

  it('keeps note body attached to a node id', () => {
    const node = makeNode({ type: 'note', title: 'Idea' });
    const note = makeNote({ nodeId: node.id, text: 'body' });
    expect(note.nodeId).toBe(node.id);
    expect(note.format).toBe('markdown');
  });
});

describe('membership vs relation', () => {
  it('models containment and reference as different records', () => {
    const space = makeSpace({ name: 'S', orderKey: 'i' });
    const node = makeNode({ type: 'note', title: 'N' });
    const other = makeNode({ type: 'note', title: 'M' });

    const membership = makeMembership({
      nodeId: node.id,
      spaceId: space.id,
      orderKey: 'i',
      addedAt: 1,
    });
    const relation = makeRelation({ fromNodeId: node.id, toNodeId: other.id, kind: 'references' });

    expect(membership.spaceId).toBe(space.id);
    expect(relation.kind).toBe('references');
    expect(relation).not.toHaveProperty('spaceId');
  });
});

describe('world', () => {
  it('requires a fetch timestamp on feed items', () => {
    const item = makeFeedItem({ externalId: 'guid-1', fetchedAt: 10 });
    expect(item.fetchedAt).toBe(10);
    expect(item.savedNodeId).toBeNull();
  });

  it('rejects unknown feed kinds', () => {
    // @ts-expect-error runtime validation is the point of this test
    expect(() => makeSource({ kind: 'scrape', url: 'https://example.com/feed' })).toThrow();
  });

  it('records capture provenance', () => {
    const capture = makeCapture({ url: 'https://example.com', title: 'T' });
    expect(capture.status).toBe('inbox');
    expect(capture.capturedAt).toBeGreaterThan(0);
  });
});
