import type { Node } from '@stream/core';
import { LibraryIcon, NoteIcon, WorldIcon } from '../components/icons';
import { nodeTitle, nodeTypes } from './model';
import type { Relationship } from './model';

export function NodeIcon({ type, size = 18 }: { type: Node['type']; size?: number }) {
  if (type === 'note') return <NoteIcon size={size} />;
  if (type === 'article') return <WorldIcon size={size} />;
  return <LibraryIcon size={size} />;
}

export interface RelatedNode extends Relationship {
  node: Node | null;
}

export function direction(related: Relationship): string {
  if (related.incoming && related.outgoing) return '双向';
  return related.incoming ? '引用此项' : '引用对象';
}

export function RelationExplorer({
  nodes,
  focus,
  related,
  onSelect,
}: {
  nodes: Node[];
  focus: Node | null;
  related: RelatedNode[];
  onSelect: (id: string) => void;
}) {
  return (
    <div className="library-graph">
      <div className="library-graph__navigator" aria-label="图谱焦点">
        {nodes.map((node) => (
          <button
            type="button"
            key={node.id}
            aria-pressed={node.id === focus?.id}
            onClick={() => onSelect(node.id)}
          >
            <NodeIcon type={node.type} size={15} /> {nodeTitle(node)}
          </button>
        ))}
      </div>
      {focus ? (
        <>
          <div className="library-graph__focus" data-type={focus.type}>
            <NodeIcon type={focus.type} size={28} />
            <strong>{nodeTitle(focus)}</strong>
            <span>
              {nodeTypes[focus.type]} · {related.length} 个关联对象
            </span>
          </div>
          {related.length > 0 ? (
            <ul className="library-graph__connections" aria-label="关联节点">
              {related.map((entry) => (
                <li key={entry.nodeId}>
                  <span className="library-graph__direction">{direction(entry)}</span>
                  <button
                    type="button"
                    disabled={!entry.node}
                    onClick={() => onSelect(entry.nodeId)}
                    data-type={entry.node?.type}
                  >
                    {entry.node && <NodeIcon type={entry.node.type} />}
                    <strong>{entry.node ? nodeTitle(entry.node) : '不可用的节点'}</strong>
                    <small>
                      {entry.kinds
                        .map((kind) => (kind === 'references' ? '关联' : kind))
                        .join(' · ')}
                    </small>
                  </button>
                </li>
              ))}
            </ul>
          ) : (
            <p className="library-graph__empty">
              暂无引用关系。可在属性面板添加关联，或在笔记正文中插入内部链接。
            </p>
          )}
        </>
      ) : (
        <p className="library-graph__empty">选择内容以探索关系。</p>
      )}
    </div>
  );
}
