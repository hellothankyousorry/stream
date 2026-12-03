import type { Settings } from '@stream/core';

type AiMode = Settings['aiMode'];
import { useMutation, useQuery } from '../lib/hooks';

const MODES: Array<{ value: AiMode; title: string; detail: string }> = [
  { value: 'local', title: '只用本机', detail: '在本设备上运行的小模型，数据不出设备。' },
  {
    value: 'hybrid',
    title: '本地优先，必要时上云',
    detail: '默认本地；需要更强能力时，逐次征求同意。',
  },
  { value: 'cloud', title: '云端模型', detail: '能力最强，但内容会离开设备。' },
];

export function AiView() {
  const settings = useQuery((store) => store.getSettings());
  const update = useMutation(
    (store, patch: { aiEnabled?: boolean; aiMode?: AiMode; theme?: 'system' | 'light' | 'dark' }) =>
      store.updateSettings(patch),
  );

  const current = settings.data;

  return (
    <div className="page page--narrow">
      <header className="page__header">
        <div>
          <p className="eyebrow">AI</p>
          <h1>智能层</h1>
          <p className="lede">AI 是可选能力，不是产品的前提。关掉它，笔记、书房、世界照常工作。</p>
        </div>
      </header>

      <section className="panel">
        <div className="switch-row">
          <div>
            <h2>启用 AI 能力</h2>
            <p className="muted">
              {current?.aiEnabled
                ? '已开启。所有建议都需要你确认后才会写入数据。'
                : '已关闭。没有任何内容会发送给模型服务。'}
            </p>
          </div>
          <button
            type="button"
            role="switch"
            aria-checked={current?.aiEnabled ?? false}
            className={`switch${current?.aiEnabled ? ' is-on' : ''}`}
            onClick={() => void update({ aiEnabled: !current?.aiEnabled })}
          >
            <span className="switch__knob" />
          </button>
        </div>
      </section>

      <section className="panel">
        <h2>能力来源</h2>
        <div className="mode-grid">
          {MODES.map((mode) => (
            <button
              key={mode.value}
              type="button"
              className={`mode${current?.aiEnabled && current.aiMode === mode.value ? ' is-active' : ''}`}
              onClick={() => void update({ aiMode: mode.value })}
              disabled={!current?.aiEnabled}
            >
              <span className="mode__title">{mode.title}</span>
              <span className="mode__detail">{mode.detail}</span>
            </button>
          ))}
        </div>
      </section>

      <section className="panel">
        <h2>行为边界</h2>
        <ul className="rules">
          <li>
            <strong>不静默改写</strong>
            <span>AI 可以建议整理方案，但不会在你不知情时移动、合并或删除内容。</span>
          </li>
          <li>
            <strong>逐次授权</strong>
            <span>读取笔记正文、调用云端模型，都需要明确的动作触发。</span>
          </li>
          <li>
            <strong>可追溯</strong>
            <span>AI 产生的条目以普通笔记写入，带来源标记，可以像其他内容一样审查。</span>
          </li>
        </ul>
        <p className="hint">
          本版本只实现开关与来源选择；策略字段已在数据模型中预留，但还没有执行代码。
        </p>
      </section>
    </div>
  );
}
