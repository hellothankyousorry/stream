import { useEffect, useRef, useState } from 'react';
import * as d3 from 'd3-force';

// 模拟 Library 数据：Space / Node / Relation
const SPACES = [
  {
    id: 'sp1',
    name: '工作',
    children: [
      { id: 'sp1a', name: '项目 A' },
      { id: 'sp1b', name: '项目 B' },
    ],
  },
  { id: 'sp2', name: '学习', children: [] },
];

const NODES = [
  { id: 'n1', title: '积分计算笔记', type: 'note', tags: ['数学', '笔记'] },
  { id: 'n2', title: 'RSS 阅读器对比', type: 'article', tags: ['阅读'] },
  { id: 'n3', title: '块编辑器选型', type: 'note', tags: ['技术'] },
  { id: 'n4', title: '白板：架构草图', type: 'canvas', tags: ['设计'] },
];

// Graph 数据：节点 + 关系
const GRAPH_NODES = NODES.map((n) => ({ id: n.id, label: n.title, type: n.type }));
const GRAPH_LINKS = [
  { source: 'n1', target: 'n3' },
  { source: 'n3', target: 'n2' },
  { source: 'n3', target: 'n4' },
];

export function LibraryPrototype() {
  const [selectedNode, setSelectedNode] = useState<string | null>(null);
  const [view, setView] = useState<'graph' | 'table' | 'board'>('graph');

  return (
    <div>
      <section className="proto-section">
        <h2>Library 进阶能力原型</h2>
        <p className="proto-hint">
          双向链接、Graph 图谱、Properties 属性、Table/Board 视图。数据模型复用
          Space/Node/Membership/Relation。
        </p>
        <div className="proto-row">
          <button
            className={`proto-btn${view === 'graph' ? '' : ' proto-btn--ghost'}`}
            onClick={() => setView('graph')}
          >
            Graph 图谱
          </button>
          <button
            className={`proto-btn${view === 'table' ? '' : ' proto-btn--ghost'}`}
            onClick={() => setView('table')}
          >
            Table 视图
          </button>
          <button
            className={`proto-btn${view === 'board' ? '' : ' proto-btn--ghost'}`}
            onClick={() => setView('board')}
          >
            Board 视图
          </button>
        </div>
      </section>

      <div className="library-layout">
        {/* 空间树 */}
        <aside className="library-pane library-pane--tree">
          <div className="library-pane__title">书房</div>
          {SPACES.map((s) => (
            <div key={s.id}>
              <div className="library-space">📁 {s.name}</div>
              {s.children.map((c) => (
                <div key={c.id} className="library-space library-space--child">
                  {c.name}
                </div>
              ))}
            </div>
          ))}
        </aside>

        {/* 主区：根据视图切换 */}
        <section className="library-pane library-pane--main">
          {view === 'graph' && (
            <GraphView nodes={GRAPH_NODES} links={GRAPH_LINKS} onSelect={setSelectedNode} />
          )}
          {view === 'table' && (
            <TableView nodes={NODES} selected={selectedNode} onSelect={setSelectedNode} />
          )}
          {view === 'board' && <BoardView nodes={NODES} onSelect={setSelectedNode} />}
        </section>

        {/* Inspector：Properties */}
        <aside className="library-pane library-pane--inspector">
          {selectedNode ? (
            <PropertiesPanel node={NODES.find((n) => n.id === selectedNode)!} />
          ) : (
            <div className="library-empty">选择节点查看属性与反向链接。</div>
          )}
        </aside>
      </div>
    </div>
  );
}

// Graph 视图（d3-force）
function GraphView({
  nodes,
  links,
  onSelect,
}: {
  nodes: { id: string; label: string; type: string }[];
  links: { source: string; target: string }[];
  onSelect: (id: string) => void;
}) {
  const svgRef = useRef<SVGSVGElement>(null);
  const [positions, setPositions] = useState<Map<string, { x: number; y: number }>>(new Map());

  useEffect(() => {
    const simNodes = nodes.map((n) => ({ id: n.id })) as any[];
    const simLinks = links.map((l) => ({ source: l.source, target: l.target })) as any[];
    const sim = d3
      .forceSimulation(simNodes)
      .force(
        'link',
        d3
          .forceLink(simLinks)
          .id((d: any) => d.id)
          .distance(80),
      )
      .force('charge', d3.forceManyBody().strength(-200))
      .force('center', d3.forceCenter(300, 200))
      .on('tick', () => {
        const map = new Map<string, { x: number; y: number }>();
        simNodes.forEach((n: any) => map.set(n.id, { x: n.x, y: n.y }));
        setPositions(map);
      });
    return () => {
      sim.stop();
    };
  }, [nodes, links]);

  return (
    <div className="graph-view">
      <svg ref={svgRef} width="600" height="400" className="graph-svg">
        {links.map((l, i) => {
          const s = positions.get(l.source as string);
          const t = positions.get(l.target as string);
          if (!s || !t) return null;
          return <line key={i} x1={s.x} y1={s.y} x2={t.x} y2={t.y} className="graph-link" />;
        })}
        {nodes.map((n) => {
          const p = positions.get(n.id);
          if (!p) return null;
          return (
            <g
              key={n.id}
              transform={`translate(${p.x},${p.y})`}
              className="graph-node"
              onClick={() => onSelect(n.id)}
            >
              <circle r={14} className={`graph-node__dot graph-node__dot--${n.type}`} />
              <text x={18} y={4} className="graph-node__label">
                {n.label}
              </text>
            </g>
          );
        })}
      </svg>
      <p className="proto-hint">可点击节点、拖拽缩放（原型展示 4 节点；性能验证见文档）。</p>
    </div>
  );
}

// Table 视图
function TableView({
  nodes,
  selected,
  onSelect,
}: {
  nodes: typeof NODES;
  selected: string | null;
  onSelect: (id: string) => void;
}) {
  return (
    <table className="library-table">
      <thead>
        <tr>
          <th>标题</th>
          <th>类型</th>
          <th>标签</th>
        </tr>
      </thead>
      <tbody>
        {nodes.map((n) => (
          <tr
            key={n.id}
            className={selected === n.id ? 'is-selected' : ''}
            onClick={() => onSelect(n.id)}
          >
            <td>{n.title}</td>
            <td>{n.type}</td>
            <td>{n.tags.join(', ')}</td>
          </tr>
        ))}
      </tbody>
    </table>
  );
}

// Board 视图（按标签分组）
function BoardView({ nodes, onSelect }: { nodes: typeof NODES; onSelect: (id: string) => void }) {
  const groups = ['数学', '阅读', '技术', '设计'];
  return (
    <div className="library-board">
      {groups.map((g) => (
        <div key={g} className="library-board__col">
          <div className="library-board__col-title">{g}</div>
          {nodes
            .filter((n) => n.tags.includes(g))
            .map((n) => (
              <div key={n.id} className="library-board__card" onClick={() => onSelect(n.id)}>
                {n.title}
              </div>
            ))}
        </div>
      ))}
    </div>
  );
}

// Properties 面板
function PropertiesPanel({ node }: { node: (typeof NODES)[number] }) {
  return (
    <div className="properties-panel">
      <h3 className="properties-panel__title">{node.title}</h3>
      <div className="properties-panel__field">
        <label>标签</label>
        <div className="properties-panel__tags">
          {node.tags.map((t) => (
            <span key={t} className="properties-panel__tag">
              {t}
            </span>
          ))}
        </div>
      </div>
      <div className="properties-panel__field">
        <label>类型</label>
        <span>{node.type}</span>
      </div>
      <div className="properties-panel__field">
        <label>反向链接</label>
        <ul className="properties-panel__backlinks">
          {/* 简化：展示关系 */}
          <li>[[块编辑器选型]]（引用本文）</li>
        </ul>
      </div>
    </div>
  );
}
