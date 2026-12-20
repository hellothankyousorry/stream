import type { Node, NoteEntry, Relation } from '@stream/core';
import { extractNoteLinkIds, noteExcerpt } from '@stream/core';

export type LibraryMode = 'list' | 'gallery' | 'graph';
export type SortMode = 'membership' | 'recent' | 'title';

export const nodeTypes: Record<Node['type'], string> = {
  note: '笔记',
  article: '文章',
  canvas: '白板',
  attachment: '附件',
  resource: '资源',
  collection: '合集',
};

export const origins: Record<Node['origin'], string> = {
  library: '书房',
  notes: '笔记',
  world: '世界',
  capture: '采集',
  import: '导入',
};

export function nodeTitle(node: Node): string {
  return node.title || '未命名';
}

export function nodeExcerpt(node: Node, note?: NoteEntry): string {
  return node.summary || (note ? noteExcerpt(note.note.text, 150) : '');
}

export function filterNodes(
  nodes: Node[],
  notes: ReadonlyMap<string, NoteEntry>,
  query: string,
  type: Node['type'] | '',
  origin: Node['origin'] | '',
  sort: SortMode,
): Node[] {
  const keyword = query.trim().toLocaleLowerCase();
  const result = nodes.filter(
    (node) =>
      (!type || node.type === type) &&
      (!origin || node.origin === origin) &&
      (!keyword ||
        [node.title, node.summary, notes.get(node.id)?.note.text].some((value) =>
          value?.toLocaleLowerCase().includes(keyword),
        )),
  );
  if (sort === 'recent') result.sort((a, b) => b.updatedAt - a.updatedAt);
  if (sort === 'title') result.sort((a, b) => nodeTitle(a).localeCompare(nodeTitle(b), 'zh-CN'));
  return result;
}

export interface Relationship {
  nodeId: string;
  incoming: boolean;
  outgoing: boolean;
  kinds: string[];
}

/** Body links remain derived from Markdown; overlapping explicit relations share one neighbour. */
export function relationships(
  selectedId: string,
  notes: NoteEntry[],
  relations: Relation[],
): Relationship[] {
  const byId = new Map<string, Relationship>();
  function add(id: string, incoming: boolean, kind: string) {
    if (id === selectedId) return;
    const entry = byId.get(id) ?? { nodeId: id, incoming: false, outgoing: false, kinds: [] };
    if (incoming) entry.incoming = true;
    else entry.outgoing = true;
    if (!entry.kinds.includes(kind)) entry.kinds.push(kind);
    byId.set(id, entry);
  }
  for (const note of notes) {
    const ids = extractNoteLinkIds(note.note.text);
    if (note.node.id === selectedId) {
      for (const id of ids) add(id, false, '正文链接');
    } else if (ids.includes(selectedId)) {
      add(note.node.id, true, '正文链接');
    }
  }
  for (const relation of relations) {
    if (relation.fromNodeId === selectedId)
      add(relation.toNodeId, false, relation.label || relation.kind);
    if (relation.toNodeId === selectedId)
      add(relation.fromNodeId, true, relation.label || relation.kind);
  }
  return [...byId.values()];
}
