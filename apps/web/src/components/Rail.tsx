import type { ReactNode } from 'react';
import { useTranslation } from 'react-i18next';
import type { Route } from '../lib/router';
import { isLanguage, setLanguage } from '../i18n';
import {
  HomeIcon,
  LibraryIcon,
  NoteIcon,
  PlugIcon,
  SettingsIcon,
  SparkIcon,
  WorldIcon,
} from './icons';
import './rail.css';

interface RailItem {
  route: Route;
  labelKey: string;
  icon: ReactNode;
}

const ITEMS: RailItem[] = [
  { route: 'home', labelKey: 'home', icon: <HomeIcon /> },
  { route: 'notes', labelKey: 'notes', icon: <NoteIcon /> },
  { route: 'world', labelKey: 'world', icon: <WorldIcon /> },
  { route: 'library', labelKey: 'library', icon: <LibraryIcon /> },
  { route: 'ai', labelKey: 'ai', icon: <SparkIcon /> },
  { route: 'connectors', labelKey: 'connectors', icon: <PlugIcon /> },
];

export function Rail({ route, onNavigate }: { route: Route; onNavigate: (route: Route) => void }) {
  const { t, i18n } = useTranslation();
  const current = isLanguage(i18n.language) ? i18n.language : 'zh';

  return (
    <nav className="rail" aria-label={t('nav.primary')}>
      <div className="rail__mark" aria-hidden>
        S
      </div>
      <div className="rail__items">
        {ITEMS.map((item) => (
          <button
            key={item.route}
            type="button"
            className={`rail__item${route === item.route ? ' is-active' : ''}`}
            onClick={() => onNavigate(item.route)}
            aria-current={route === item.route ? 'page' : undefined}
            title={t(`nav.${item.labelKey}`)}
          >
            {item.icon}
            <span className="rail__label">{t(`nav.${item.labelKey}`)}</span>
          </button>
        ))}
      </div>
      {/*
        Settings is not a content destination: it sits below the destinations, at
        the bottom edge, next to the language switch. Keeping it out of `ITEMS`
        is what makes that distinction structural rather than a CSS accident.
      */}
      <div className="rail__foot">
        <button
          type="button"
          className={`rail__item rail__item--foot${route === 'settings' ? ' is-active' : ''}`}
          onClick={() => onNavigate('settings')}
          aria-current={route === 'settings' ? 'page' : undefined}
          title={t('nav.settings')}
          data-testid="rail-settings"
        >
          <SettingsIcon />
          <span className="rail__label">{t('nav.settings')}</span>
        </button>
        <button
          type="button"
          className="rail__lang"
          onClick={() => setLanguage(current === 'zh' ? 'en' : 'zh')}
          title={t('rail.language')}
          aria-label={`${t('rail.language')}: ${current}`}
          data-testid="toggle-language"
        >
          {current === 'zh' ? 'EN' : '中'}
        </button>
      </div>
    </nav>
  );
}
