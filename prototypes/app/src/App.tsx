import { useState } from 'react';
import { NotesPrototype } from './modules/NotesPrototype';
import { WorldPrototype } from './modules/WorldPrototype';
import { LibraryPrototype } from './modules/LibraryPrototype';
import { CanvasPrototype } from './modules/CanvasPrototype';
import { SearchPrototype } from './modules/SearchPrototype';
import { I18nPrototype } from './modules/I18nPrototype';

type Route = 'notes' | 'world' | 'library' | 'canvas' | 'search' | 'i18n';

const NAV: { key: Route; label: string }[] = [
  { key: 'notes', label: 'Notes 块编辑器' },
  { key: 'world', label: 'World 信息流' },
  { key: 'library', label: 'Library 进阶' },
  { key: 'canvas', label: 'Canvas 白板' },
  { key: 'search', label: '搜索验证' },
  { key: 'i18n', label: '国际化' },
];

export function App() {
  const [route, setRoute] = useState<Route>('notes');

  return (
    <div className="proto-app">
      <nav className="proto-nav">
        <div className="proto-nav__brand">Stream 原型 · WP6-B2</div>
        <div className="proto-nav__links">
          {NAV.map((item) => (
            <button
              key={item.key}
              className={`proto-nav__link${route === item.key ? ' is-active' : ''}`}
              onClick={() => setRoute(item.key)}
            >
              {item.label}
            </button>
          ))}
        </div>
      </nav>
      <main className="proto-main">
        {route === 'notes' && <NotesPrototype />}
        {route === 'world' && <WorldPrototype />}
        {route === 'library' && <LibraryPrototype />}
        {route === 'canvas' && <CanvasPrototype />}
        {route === 'search' && <SearchPrototype />}
        {route === 'i18n' && <I18nPrototype />}
      </main>
    </div>
  );
}
