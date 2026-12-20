import type {
  Node,
  NoteEntry,
  Relation,
  FieldDefinition,
  FieldValue,
  ViewConfig,
  ViewFilter,
} from '@stream/core';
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

/** Map one node's property values by stable field id. */
export function indexProperties(rows: FieldValue[]): Map<string, Map<string, unknown>> {
  const result = new Map<string, Map<string, unknown>>();
  for (const row of rows) {
    const values = result.get(row.nodeId) ?? new Map<string, unknown>();
    values.set(row.fieldId, row.value);
    result.set(row.nodeId, values);
  }
  return result;
}

const builtIns = new Set(['title', 'type', 'origin', 'createdAt', 'updatedAt']);

function property(
  node: Node,
  field: string,
  values: ReadonlyMap<string, unknown> | undefined,
): unknown {
  switch (field) {
    case 'title':
      return node.title;
    case 'type':
      return node.type;
    case 'origin':
      return node.origin;
    case 'createdAt':
      return node.createdAt;
    case 'updatedAt':
      return node.updatedAt;
    default:
      return values?.get(field);
  }
}

function empty(value: unknown): boolean {
  return (
    value === null ||
    value === undefined ||
    value === '' ||
    (Array.isArray(value) && value.length === 0)
  );
}

function compare(a: unknown, b: unknown): number {
  if (typeof a === 'number' && typeof b === 'number') return a - b;
  if (typeof a === 'string' && typeof b === 'string') return a.localeCompare(b, 'zh-CN');
  if (typeof a === 'boolean' && typeof b === 'boolean') return Number(a) - Number(b);
  return 0;
}

function matches(value: unknown, filter: ViewFilter): boolean {
  const target = filter.value;
  switch (filter.operator) {
    case 'isSet':
      return !empty(value);
    case 'isEmpty':
      return empty(value);
    case 'eq':
      return !empty(value) && value === target;
    case 'neq':
      return !empty(value) && value !== target;
    case 'contains':
      return Array.isArray(value)
        ? value.includes(target)
        : typeof value === 'string' &&
            typeof target === 'string' &&
            value.toLocaleLowerCase().includes(target.toLocaleLowerCase());
    case 'greaterThan':
      return !empty(value) && compare(value, target) > 0;
    case 'lessThan':
      return !empty(value) && compare(value, target) < 0;
  }
}

export function applySpaceView(
  nodes: Node[],
  view: ViewConfig,
  fields: FieldDefinition[],
  values: ReadonlyMap<string, ReadonlyMap<string, unknown>>,
): Node[] {
  const supported = new Set([...builtIns, ...fields.map((field) => field.id)]);
  // A deleted or not-yet-synced definition cannot silently exclude all content.
  const filters = view.filters.filter((filter) => supported.has(filter.field));
  const sorts = view.sorts.filter((sort) => supported.has(sort.field));
  return nodes
    .filter((node) =>
      filters.every((filter) => matches(property(node, filter.field, values.get(node.id)), filter)),
    )
    .sort((a, b) => {
      for (const sort of sorts) {
        const left = property(a, sort.field, values.get(a.id));
        const right = property(b, sort.field, values.get(b.id));
        if (empty(left) !== empty(right)) return empty(left) ? 1 : -1;
        const difference = compare(left, right);
        if (difference !== 0) return sort.direction === 'asc' ? difference : -difference;
      }
      return 0;
    });
}
