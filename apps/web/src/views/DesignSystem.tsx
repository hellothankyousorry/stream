import type { ReactNode } from 'react';
import { useTranslation } from 'react-i18next';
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
  const { t } = useTranslation();
  const typeScale = [
    ['--text-xs', 'var(--text-xs)', t('design.tagMeta')],
    ['--text-sm', 'var(--text-sm)', t('design.hintLink')],
    ['--text-base', 'var(--text-base)', t('design.listBody')],
    ['--text-md', 'var(--text-md)', t('design.emphasis')],
    ['--text-lg', 'var(--text-lg)', t('design.sectionTitle')],
    ['--text-xl', 'var(--text-xl)', t('design.smallTitle')],
    ['--text-2xl', 'var(--text-2xl)', t('design.pageTitle')],
    ['--text-display', 'var(--text-display)', t('design.display')],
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
        <h1>{t('design.title')}</h1>
        <p className="lede">
          {t('design.intro')}
          <code>docs/DESIGN_SYSTEM.md</code>
        </p>
      </header>

      <Section title={t('design.principles')} lead={t('design.principlesLead')}>
        <ul className="ds-principles">
          <li>{t('design.content')}</li>
          <li>{t('design.editorial')}</li>
          <li>{t('design.semantic')}</li>
          <li>{t('design.whiteSpace')}</li>
          <li>{t('design.bold')}</li>
        </ul>
      </Section>

      <Section title={t('design.color')} lead={t('design.colorLead')}>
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

      <Section title={t('design.font')} lead={t('design.fontLead')}>
        <div className="ds-type">
          <p className="ds-type__sans">{t('design.sans')}</p>
          <p className="ds-type__serif">{t('design.serif')}</p>
          <p className="ds-type__mono">{t('design.mono')}</p>
        </div>
      </Section>

      <Section title={t('design.typeScale')} lead={t('design.typeLead')}>
        <div className="ds-scale">
          {typeScale.map(([token, css, usage]) => (
            <div className="ds-scale__row" key={token}>
              <span className="ds-scale__token">{token}</span>
              <span className="ds-scale__sample" style={{ fontSize: css }}>
                {t('design.sample')}
              </span>
              <span className="ds-scale__usage">{usage}</span>
            </div>
          ))}
        </div>
      </Section>

      <Section title={t('design.spacing')} lead={t('design.spacingLead')}>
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

      <Section title={t('design.buttons')} lead={t('design.buttonsLead')}>
        <div className="ds-row">
          <button type="button" className="btn btn--primary">
            <PlusIcon size={15} />
            {t('design.newNote')}
          </button>
          <button type="button" className="btn btn--ghost">
            {t('design.deleteSpace')}
          </button>
          <button type="button" className="btn btn--ghost" disabled>
            {t('design.disabled')}
          </button>
          <button type="button" className="btn btn--primary" disabled>
            {t('design.primaryDisabled')}
          </button>
          <button type="button" className="icon-btn" aria-label={t('design.delete')}>
            <TrashIcon size={16} />
          </button>
          <button type="button" className="link">
            {t('design.all')}
            <ArrowIcon size={13} />
          </button>
        </div>
      </Section>

      <Section title={t('design.inputs')} lead={t('design.inputsLead')}>
        <div className="ds-row ds-row--wrap">
          <input
            className="ds-input"
            placeholder={t('design.placeholder')}
            aria-label={t('design.inputExample')}
          />
          <select className="ds-select" aria-label={t('design.selectExample')}>
            <option>{t('design.list')}</option>
            <option>{t('design.board')}</option>
          </select>
          <div className="chip">{t('design.chip')}</div>
          <div className="badge">3</div>
          <div className="badge badge--ok">{t('design.on')}</div>
        </div>
      </Section>

      <Section title={t('design.states')} lead={t('design.statesLead')}>
        <div className="ds-states">
          <div className="empty">{t('design.empty')}</div>
          <p className="error">{t('design.error')}</p>
          <div className="notice">{t('design.notice')}</div>
          <div className="callout callout--ok">
            <span>✓</span>
            <span>{t('design.done')}</span>
          </div>
        </div>
      </Section>
    </div>
  );
}
