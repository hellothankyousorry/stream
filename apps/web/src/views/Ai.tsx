import type { Settings } from '@stream/core';
import { useTranslation } from 'react-i18next';

type AiMode = Settings['aiMode'];
import { useMutation, useQuery } from '../lib/hooks';

const MODES: AiMode[] = ['local', 'hybrid', 'cloud'];

export function AiView() {
  const { t } = useTranslation();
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
          <h1>{t('ai.title')}</h1>
          <p className="lede">{t('ai.lede')}</p>
        </div>
      </header>

      <section className="panel">
        <div className="switch-row">
          <div>
            <h2>{t('ai.enabled')}</h2>
            <p className="muted">{current?.aiEnabled ? t('ai.on') : t('ai.off')}</p>
          </div>
          <button
            type="button"
            role="switch"
            aria-label={t('ai.enabled')}
            aria-checked={current?.aiEnabled ?? false}
            className={`switch${current?.aiEnabled ? ' is-on' : ''}`}
            onClick={() => void update({ aiEnabled: !current?.aiEnabled })}
          >
            <span className="switch__knob" />
          </button>
        </div>
      </section>

      <section className="panel">
        <h2>{t('ai.source')}</h2>
        <div className="mode-grid">
          {MODES.map((mode) => (
            <button
              key={mode}
              type="button"
              className={`mode${current?.aiEnabled && current.aiMode === mode ? ' is-active' : ''}`}
              onClick={() => void update({ aiMode: mode })}
              disabled={!current?.aiEnabled}
            >
              <span className="mode__title">{t('ai.' + mode)}</span>
              <span className="mode__detail">{t('ai.' + mode + 'Detail')}</span>
            </button>
          ))}
        </div>
      </section>

      <section className="panel">
        <h2>{t('ai.boundaries')}</h2>
        <ul className="rules">
          <li>
            <strong>{t('ai.noRewrite')}</strong>
            <span>{t('ai.noRewriteDetail')}</span>
          </li>
          <li>
            <strong>{t('ai.permission')}</strong>
            <span>{t('ai.permissionDetail')}</span>
          </li>
          <li>
            <strong>{t('ai.traceable')}</strong>
            <span>{t('ai.traceableDetail')}</span>
          </li>
        </ul>
        <p className="hint">{t('ai.implementation')}</p>
      </section>
    </div>
  );
}
