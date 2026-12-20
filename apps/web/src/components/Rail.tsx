import type { ReactNode } from 'react';
import { useTranslation } from 'react-i18next';
import type { Route } from '../lib/router';
import { isLanguage, setLanguage } from '../i18n';
import {
  ArrowIcon,
  HomeIcon,
  LibraryIcon,
  NoteIcon,
  PlugIcon,
  SearchIcon,
  SettingsIcon,
  SparkIcon,
  WorldIcon,
} from './icons';
import './rail.css';

interface RailItem {
  route: Route;
  icon: ReactNode;
}

const CONTENT: RailItem[] = [
  { route: 'home', icon: <HomeIcon /> },
  { route: 'notes', icon: <NoteIcon /> },
  { route: 'world', icon: <WorldIcon /> },
  { route: 'library', icon: <LibraryIcon /> },
];

export function Rail({
  route,
  onNavigate,
  compact,
  onToggle,
  onSearch,
}: {
  route: Route;
  onNavigate: (route: Route) => void;
  compact: boolean;
  onToggle: () => void;
  onSearch: () => void;
}) {
  const { t, i18n } = useTranslation();
  const current = isLanguage(i18n.language) ? i18n.language : 'zh';

  function destination(item: RailItem) {
    const active = route === item.route || (item.route === 'notes' && route === 'canvas');
    const label = t(`nav.${item.route}`);
    return (
      <button
        key={item.route}
        type="button"
        className={`rail__item${active ? ' is-active' : ''}`}
        onClick={() => onNavigate(item.route)}
        aria-current={active ? 'page' : undefined}
        aria-label={label}
        data-testid={item.route === 'settings' ? 'rail-settings' : undefined}
      >
        {item.icon}
        <span className="rail__label" aria-hidden>
          {label}
        </span>
      </button>
    );
  }

  return (
    <nav className="rail" data-compact={compact} aria-label={t('nav.primary')}>
      <div className="rail__head">
        <img className="rail__mark" src="/stream-brand.svg" alt="回流" title="回流" />
        <button
          className="rail__item rail__toggle"
          type="button"
          aria-expanded={!compact}
          aria-label={t(compact ? 'rail.expand' : 'rail.collapse')}
          onClick={onToggle}
        >
          <ArrowIcon aria-hidden />
          <span className="rail__label" aria-hidden>
            {t(compact ? 'rail.expand' : 'rail.collapse')}
          </span>
        </button>
      </div>
      <button
        type="button"
        className="rail__item rail__search"
        onClick={onSearch}
        aria-label={t('rail.search')}
        aria-keyshortcuts="Control+K Meta+K"
      >
        <SearchIcon aria-hidden />
        <span className="rail__label" aria-hidden>
          {t('rail.search')}
        </span>
      </button>
      <div className="rail__items">{CONTENT.map(destination)}</div>
      <div className="rail__group rail__capability">
        {destination({ route: 'ai', icon: <SparkIcon /> })}
      </div>
      <div className="rail__foot">
        {destination({ route: 'connectors', icon: <PlugIcon /> })}
        {destination({ route: 'settings', icon: <SettingsIcon /> })}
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
