import type { ReactNode } from 'react';
import type { Route } from '../lib/router';
import { HomeIcon, LibraryIcon, NoteIcon, PlugIcon, SparkIcon, SyncIcon, WorldIcon } from './icons';

interface RailItem {
  route: Route;
  label: string;
  icon: ReactNode;
}

const ITEMS: RailItem[] = [
  { route: 'home', label: '首页', icon: <HomeIcon /> },
  { route: 'notes', label: '笔记', icon: <NoteIcon /> },
  { route: 'world', label: '世界', icon: <WorldIcon /> },
  { route: 'library', label: '书房', icon: <LibraryIcon /> },
  { route: 'ai', label: 'AI', icon: <SparkIcon /> },
  { route: 'connectors', label: '连接器', icon: <PlugIcon /> },
  { route: 'sync', label: '同步', icon: <SyncIcon /> },
];

export function Rail({ route, onNavigate }: { route: Route; onNavigate: (route: Route) => void }) {
  return (
    <nav className="rail" aria-label="主导航">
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
            title={item.label}
          >
            {item.icon}
            <span className="rail__label">{item.label}</span>
          </button>
        ))}
      </div>
    </nav>
  );
}
