import { useState } from 'react';
import { useMutation, useQuery } from '../lib/hooks';
import { CheckIcon, PlusIcon } from '../components/icons';

const DESCRIPTORS = [
  {
    type: 'newsletter',
    name: 'Newsletter',
    detail: '通过邮件转 RSS 桥接读取订阅邮件，不直接登录邮箱。',
    capabilities: ['email', 'feed'],
  },
  {
    type: 'youtube',
    name: 'YouTube',
    detail: '读取频道公开 Feed，不需要 API key。',
    capabilities: ['media', 'feed'],
  },
  {
    type: 'podcast',
    name: 'Podcast',
    detail: '订阅播客 RSS，保留节目音频与简介。',
    capabilities: ['media', 'feed'],
  },
  {
    type: 'webpage',
    name: '网页',
    detail: '把单个页面变成一条可归档条目，不做站内抓取。',
    capabilities: ['page'],
  },
  {
    type: 'paper',
    name: 'arXiv',
    detail: '按检索式订阅最新论文。',
    capabilities: ['paper', 'feed'],
  },
];

export function ConnectorsView() {
  const connectors = useQuery((store) => store.listConnectors());
  const [name, setName] = useState('');
  const [type, setType] = useState('newsletter');

  const add = useMutation((store, input: { type: string; name: string }) =>
    store.addConnector(input),
  );
  const toggle = useMutation((store, id: string, enabled: boolean) =>
    store.setConnectorEnabled(id, enabled),
  );

  const installed = connectors.data ?? [];

  return (
    <div className="page">
      <header className="page__header">
        <div>
          <p className="eyebrow">Connectors</p>
          <h1>连接器</h1>
          <p className="lede">
            核心只依赖 RSS / Atom / JSON
            Feed。其余来源通过连接器进入，每个连接器都要说明它读取什么。
          </p>
        </div>
      </header>

      <section className="connector-grid">
        {DESCRIPTORS.map((descriptor) => (
          <article key={descriptor.type} className="connector-card">
            <header>
              <h2>{descriptor.name}</h2>
              <span className="badge">{descriptor.capabilities.join(' · ')}</span>
            </header>
            <p className="muted">{descriptor.detail}</p>
            <button
              type="button"
              className="btn btn--ghost"
              onClick={() => {
                setType(descriptor.type);
                setName(descriptor.name);
              }}
            >
              选择
            </button>
          </article>
        ))}
      </section>

      <section className="panel">
        <h2>添加一个实例</h2>
        <p className="muted">
          实例只是本地配置。授权信息放在系统钥匙串（桌面端）或会话内存（网页端），不写入数据库。
        </p>
        <div className="inline-form">
          <select value={type} onChange={(event) => setType(event.target.value)}>
            {DESCRIPTORS.map((descriptor) => (
              <option key={descriptor.type} value={descriptor.type}>
                {descriptor.name}
              </option>
            ))}
          </select>
          <input
            value={name}
            onChange={(event) => setName(event.target.value)}
            placeholder="给它起个名字"
          />
          <button
            type="button"
            className="btn btn--primary"
            disabled={name.trim() === ''}
            onClick={async () => {
              await add({ type, name: name.trim() });
              setName('');
            }}
          >
            <PlusIcon size={16} /> 添加
          </button>
        </div>
      </section>

      <section className="panel">
        <header className="panel__header">
          <h2>已安装</h2>
          <span className="badge">{installed.length}</span>
        </header>
        {installed.length === 0 ? (
          <p className="empty">还没有连接器实例。上面选一个添加即可。</p>
        ) : (
          <ul className="instance-list">
            {installed.map((connector) => (
              <li key={connector.id} className="instance">
                <div>
                  <p className="instance__name">{connector.name}</p>
                  <p className="muted">
                    类型 {connector.type} · 权限{' '}
                    {connector.scopes.length > 0 ? connector.scopes.join('，') : '无'}
                  </p>
                </div>
                <button
                  type="button"
                  className={`btn ${connector.enabled ? 'btn--ghost' : 'btn--primary'}`}
                  onClick={() => void toggle(connector.id, !connector.enabled)}
                >
                  {connector.enabled ? <CheckIcon size={16} /> : null}
                  {connector.enabled ? '已启用' : '已停用'}
                </button>
              </li>
            ))}
          </ul>
        )}
      </section>
    </div>
  );
}
