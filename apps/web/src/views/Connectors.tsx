import { useState } from 'react';
import { useTranslation } from 'react-i18next';
import { listConnectorDescriptors } from '@stream/connectors';
import { useMutation, useQuery } from '../lib/hooks';
import { CheckIcon, PlusIcon } from '../components/icons';

// Keep the established card presentation while the registered descriptors own
// the catalog, names, and capabilities. Unlisted types use registry defaults.
const PRESENTATION: Partial<
  Record<string, { order: number; detail: string; mediaFirst?: boolean }>
> = {
  newsletter: {
    order: 0,
    detail: 'connector.newsletter',
  },
  youtube: {
    order: 1,
    detail: 'connector.youtube',
    mediaFirst: true,
  },
  podcast: {
    order: 2,
    detail: 'connector.podcast',
    mediaFirst: true,
  },
  webpage: {
    order: 3,
    detail: 'connector.webpage',
  },
  paper: {
    order: 4,
    detail: 'connector.paper',
  },
};

const DESCRIPTORS = listConnectorDescriptors()
  .map((descriptor) => {
    const presentation = PRESENTATION[descriptor.type];
    const capabilities = presentation?.mediaFirst
      ? [...descriptor.capabilities].sort((a, b) => Number(b === 'media') - Number(a === 'media'))
      : descriptor.capabilities;
    return {
      ...descriptor,
      order: presentation?.order ?? Number.MAX_SAFE_INTEGER,
      detail: presentation?.detail ?? descriptor.description,
      capabilities,
    };
  })
  .sort((a, b) => a.order - b.order);

export function ConnectorsView() {
  const { t } = useTranslation();
  const label = (descriptor: (typeof DESCRIPTORS)[number]) =>
    descriptor.type === 'webpage' ? t('connector.webpageName') : descriptor.name;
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
          <h1>{t('connector.title')}</h1>
          <p className="lede">{t('connector.intro')}</p>
        </div>
      </header>

      <section className="connector-grid">
        {DESCRIPTORS.map((descriptor) => (
          <article key={descriptor.type} className="connector-card">
            <header>
              <h2>{label(descriptor)}</h2>
              <span className="badge">
                {descriptor.capabilities
                  .map((capability) => t('connector.capabilities.' + capability))
                  .join(' · ')}
              </span>
            </header>
            <p className="muted">
              {t(descriptor.detail, { defaultValue: descriptor.description })}
            </p>
            <button
              type="button"
              className="btn btn--ghost"
              onClick={() => {
                setType(descriptor.type);
                setName(label(descriptor));
              }}
            >
              {t('connector.select')}
            </button>
          </article>
        ))}
      </section>

      <section className="panel">
        <h2>{t('connector.addInstance')}</h2>
        <p className="muted">{t('connector.privacy')}</p>
        <div className="inline-form">
          <select
            aria-label={t('connector.type')}
            value={type}
            onChange={(event) => setType(event.target.value)}
          >
            {DESCRIPTORS.map((descriptor) => (
              <option key={descriptor.type} value={descriptor.type}>
                {label(descriptor)}
              </option>
            ))}
          </select>
          <input
            value={name}
            onChange={(event) => setName(event.target.value)}
            placeholder={t('connector.namePlaceholder')}
            aria-label={t('connector.namePlaceholder')}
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
            <PlusIcon size={16} /> {t('connector.add')}
          </button>
        </div>
      </section>

      <section className="panel">
        <header className="panel__header">
          <h2>{t('connector.installed')}</h2>
          <span className="badge">{installed.length}</span>
        </header>
        {installed.length === 0 ? (
          <p className="empty">{t('connector.empty')}</p>
        ) : (
          <ul className="instance-list">
            {installed.map((connector) => (
              <li key={connector.id} className="instance">
                <div>
                  <p className="instance__name">{connector.name}</p>
                  <p className="muted">
                    {t('connector.type')} {connector.type} · {t('connector.scope')}{' '}
                    {connector.scopes.length > 0
                      ? connector.scopes
                          .map((scope) => t('connector.scopes.' + scope, { defaultValue: scope }))
                          .join(' · ')
                      : t('connector.none')}
                  </p>
                </div>
                <button
                  type="button"
                  className={`btn ${connector.enabled ? 'btn--ghost' : 'btn--primary'}`}
                  onClick={() => void toggle(connector.id, !connector.enabled)}
                >
                  {connector.enabled ? <CheckIcon size={16} /> : null}
                  {connector.enabled ? t('connector.enabled') : t('connector.disabled')}
                </button>
              </li>
            ))}
          </ul>
        )}
      </section>
    </div>
  );
}
