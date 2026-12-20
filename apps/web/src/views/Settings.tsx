/**
 * The settings environment.
 *
 * Settings is not a content destination: it replaces the content area with a
 * system surface, reached from the bottom of the rail. The distinction is
 * structural — the rail keeps it out of the destination list — rather than a
 * matter of styling a button differently.
 *
 * Only one subpage exists, and that is deliberate. The six-page information
 * architecture (WP7 S-01) is still awaiting confirmation, and a settings screen
 * full of empty pages is worse than a settings screen with one real one. Adding
 * the next page means adding one entry to `SECTIONS` and one branch below.
 */
import { useTranslation } from 'react-i18next';
import { useSyncState } from '../lib/hooks';
import { SyncSections } from './Sync';
import { SyncBackup } from './SyncBackup';
import { LibraryExport } from './LibraryExport';

type SectionId = 'sync';

const SECTIONS = [{ id: 'sync' as SectionId, labelKey: 'settings.dataSync' }];

export function SettingsView({ subpage }: { subpage: string | null }) {
  const { t } = useTranslation();
  const state = useSyncState();
  const current = SECTIONS.find((section) => section.id === subpage) ?? SECTIONS[0]!;

  return (
    <div className="page settings" data-testid="settings-page">
      <header className="page__header">
        <div>
          <p className="eyebrow">{t('settings.eyebrow')}</p>
          <h1>{t('settings.title')}</h1>
          <p className="lede">{t('settings.lede')}</p>
        </div>
      </header>

      <div className="settings__body">
        <nav className="settings__nav" aria-label={t('settings.title')}>
          <p className="settings__nav-group">{t('settings.groupSystem')}</p>
          {SECTIONS.map((section) => (
            <a
              key={section.id}
              className={`settings__nav-item${section.id === current.id ? ' is-active' : ''}`}
              href={`#/settings/${section.id}`}
              aria-current={section.id === current.id ? 'page' : undefined}
            >
              {t(section.labelKey)}
            </a>
          ))}
        </nav>

        <div className="settings__content">
          <section className="settings__page" data-testid="settings-sync">
            <header className="settings__page-head">
              <h2>{t('settings.dataSync')}</h2>
              <p className="muted">{t('settings.dataSyncLede')}</p>
            </header>

            {/*
              Two sections, two different promises: a backup is a file on this
              device, sync is what reaches the others. Putting them in one panel
              is how users come to believe a backup is a cloud copy.
            */}
            <SyncBackup enrolled={state.enrolled} />
            <LibraryExport />
            <SyncSections />
          </section>
        </div>
      </div>
    </div>
  );
}
