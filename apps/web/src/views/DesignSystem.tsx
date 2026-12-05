import type { ReactNode } from 'react';
import { ArrowIcon, PlusIcon, TrashIcon } from '../components/icons';

/**
 * Stream Design System v1 — a runnable reference of tokens and component
 * states (docs/DESIGN_SYSTEM.md). Developer-facing only: it is not part of the
 * primary navigation and exercises no store, so it renders even before the
 * database is ready.
 */

function Swatch({ name, value, text }: { name: string; value: string; text?: string }) {
  return (
    <div className="ds-swatch" style={{ background: value, color: text ?? 'var(--ink)' }}>
      <span className="ds-swatch__name">{name}</span>
      <span className="ds-swatch__hex">{value}</span>
    </div>
  );
}

function Section({ title, lead, children }: { title: string; lead?: string; children: ReactNode }) {
  return (
    <section className="ds-section">
      <h2 className="ds-section__title">{title}</h2>
      {lead && <p className="ds-section__lead">{lead}</p>}
      {children}
    </section>
  );
}

export function DesignSystemView() {
  const typeScale = [
    ['--text-xs', 'var(--text-xs)', '标签 · 元信息'],
    ['--text-sm', 'var(--text-sm)', '辅助说明 · 链接'],
    ['--text-base', 'var(--text-base)', '列表正文'],
    ['--text-md', 'var(--text-md)', '强调段落'],
    ['--text-lg', 'var(--text-lg)', '区块标题'],
    ['--text-xl', 'var(--text-xl)', '页面小标题'],
    ['--text-2xl', 'var(--text-2xl)', '页面标题'],
    ['--text-display', 'var(--text-display)', '大标题'],
  ] as const;

  const spacing = [
    ['--space-1', '4px'],
    ['--space-2', '8px'],
    ['--space-3', '12px'],
    ['--space-4', '16px'],
    ['--space-6', '24px'],
    ['--space-8', '32px'],
    ['--space-10', '40px'],
  ] as const;

  return (
    <div className="ds">
      <header className="ds__hero">
        <p className="eyebrow">Design System · v1</p>
        <h1>Stream 设计系统</h1>
        <p className="lede">
          视觉语言与交互规范的单一事实来源。所有 token 在此展示；新增界面不得发明新的字号、
          颜色或间距。完整规范见 <code>docs/DESIGN_SYSTEM.md</code>。
        </p>
      </header>

      <Section title="设计原则" lead="内容是主角，工具让位。编辑式排版，语义色，留白胜于分割线。">
        <ul className="ds-principles">
          <li>内容是主角，界面是「读与写」的容器。</li>
          <li>编辑式排版气质：正文衬线、大行高、窄阅读栏。</li>
          <li>语义色优先，绝不硬编码色值。</li>
          <li>留白胜于分割线，不做卡片海洋。</li>
          <li>允许大胆，但保持可读；动画克制。</li>
        </ul>
      </Section>

      <Section title="色彩 · 语义色" lead="所有颜色成对（亮/暗），通过 prefers-color-scheme 切换。">
        <div className="ds-swatches">
          <Swatch name="--bg" value="var(--bg)" />
          <Swatch name="--bg-raised" value="var(--bg-raised)" />
          <Swatch name="--bg-sunken" value="var(--bg-sunken)" />
          <Swatch name="--ink" value="var(--ink)" text="var(--bg)" />
          <Swatch name="--ink-soft" value="var(--ink-soft)" text="var(--bg)" />
          <Swatch name="--ink-muted" value="var(--ink-muted)" text="var(--bg)" />
          <Swatch name="--ink-faint" value="var(--ink-faint)" text="var(--bg)" />
          <Swatch name="--line" value="var(--line)" />
          <Swatch name="--line-strong" value="var(--line-strong)" />
          <Swatch name="--accent" value="var(--accent)" text="var(--accent-ink)" />
          <Swatch name="--accent-soft" value="var(--accent-soft)" />
          <Swatch name="--danger" value="var(--danger)" text="var(--bg)" />
        </div>
      </Section>

      <Section title="字体" lead="三套字体，各有职责。">
        <div className="ds-type">
          <p className="ds-type__sans">
            界面字体 — Inter / PingFang SC — 工具界面、列表、控件从这里读。
          </p>
          <p className="ds-type__serif">
            衬线正文 — Songti SC / Iowan Old Style — 长文阅读，行高 1.78。
          </p>
          <p className="ds-type__mono">等宽 — 代码 · id · 时间戳 0xDEADBEEF</p>
        </div>
      </Section>

      <Section title="排版 scale" lead="可执行载体：--text-* token，替代散落的裸字号。">
        <div className="ds-scale">
          {typeScale.map(([token, css, usage]) => (
            <div className="ds-scale__row" key={token}>
              <span className="ds-scale__token">{token}</span>
              <span className="ds-scale__sample" style={{ fontSize: css }}>
                先字而后行
              </span>
              <span className="ds-scale__usage">{usage}</span>
            </div>
          ))}
        </div>
      </Section>

      <Section title="间距 scale" lead="4px 基准。">
        <div className="ds-spacing">
          {spacing.map(([token, px]) => (
            <div className="ds-spacing__row" key={token}>
              <span className="ds-spacing__token">{token}</span>
              <span className="ds-spacing__bar" style={{ width: px }} />
              <span className="ds-spacing__px">{px}</span>
            </div>
          ))}
        </div>
      </Section>

      <Section title="按钮" lead="pill 圆角；primary 实心强调，ghost 描边次要。">
        <div className="ds-row">
          <button type="button" className="btn btn--primary">
            <PlusIcon size={15} /> 新建笔记
          </button>
          <button type="button" className="btn btn--ghost">
            删除空间
          </button>
          <button type="button" className="btn btn--ghost" disabled>
            已禁用
          </button>
          <button type="button" className="btn btn--primary" disabled>
            主操作禁用
          </button>
          <button type="button" className="icon-btn" aria-label="删除">
            <TrashIcon size={16} />
          </button>
          <button type="button" className="link">
            全部 <ArrowIcon size={13} />
          </button>
        </div>
      </Section>

      <Section title="输入与选择" lead="1px 描边，focus 收边框，无外发光。">
        <div className="ds-row ds-row--wrap">
          <input className="ds-input" placeholder="粘贴地址或输入标题…" aria-label="示例输入" />
          <select className="ds-select" aria-label="示例选择">
            <option>列表视图</option>
            <option>看板视图</option>
          </select>
          <div className="chip">标签 chip</div>
          <div className="badge">3</div>
          <div className="badge badge--ok">已开启</div>
        </div>
      </Section>

      <Section title="状态" lead="每个可交互组件都覆盖 hover / focus / disabled / empty / error。">
        <div className="ds-states">
          <div className="empty">空状态：这里还没有内容，写一行就能开始。</div>
          <p className="error">错误：无法保存，请检查后重试。</p>
          <div className="notice">提示：改动写在这台设备上，不需要网络。</div>
          <div className="callout callout--ok">
            <span>✓</span>
            <span>操作已完成，改动已持久化。</span>
          </div>
        </div>
      </Section>
    </div>
  );
}
