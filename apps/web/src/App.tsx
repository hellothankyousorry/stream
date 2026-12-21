import { Suspense, lazy, useEffect, useRef, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { ArrowIcon } from './components/icons';
import './components/shell.css';
import { Rail } from './components/Rail';
import { useCommandLayer } from './commands';
import { CommandPalette } from './commands/CommandPalette.js';
import { useRoute, type Route } from './lib/router';
import { HomeView } from './views/Home';
import { NotesView } from './views/Notes';
import { WorldView } from './views/World';
import { LibraryView } from './views/Library';
import { AiView } from './views/Ai';
import { ConnectorsView } from './views/Connectors';
import { SettingsView } from './views/Settings';
import { DesignSystemView } from './views/DesignSystem';

const CanvasView = lazy(() =>
  import('./canvas/CanvasView').then((module) => ({ default: module.CanvasView })),
);

export function App() {
  const { route, arg, navigate: changeRoute } = useRoute();
  const { t } = useTranslation();
  const [immersive, setImmersive] = useState(false);
  const exitButton = useRef<HTMLButtonElement>(null);
  const restoreFocus = useRef<HTMLElement | null>(null);
  const focusOnToggle = useRef(false);
  const homeVisited = useRef(false);
  const [compact, setCompact] = useState(true);
  const [paletteOpen, setPaletteOpen] = useState(false);
  const paletteSource = useRef<HTMLElement | null>(null);
  const lastNote = useRef<string | null>(null);
  const notesVisited = useRef(false);
  const main = useRef<HTMLElement>(null);

  if (route === 'home') homeVisited.current = true;

  if (route === 'notes') {
    notesVisited.current = true;
    if (arg) lastNote.current = arg;
  }

  function navigate(next: Route, target?: string) {
    if (next === 'notes' && !target) {
      if (route === 'notes') return;
      target = lastNote.current ?? undefined;
    }
    changeRoute(next, target);
  }

  function toggleImmersive() {
    const source = document.activeElement;
    if (!immersive && source instanceof HTMLElement && source.closest('.rail')) {
      restoreFocus.current = source;
      focusOnToggle.current = true;
    } else if (immersive && source === exitButton.current) {
      focusOnToggle.current = true;
    }
    setImmersive((value) => !value);
  }

  useEffect(() => {
    if (!focusOnToggle.current) return;
    focusOnToggle.current = false;
    if (immersive) exitButton.current?.focus();
    else if (restoreFocus.current?.isConnected) restoreFocus.current.focus();
    else main.current?.focus();
  }, [immersive]);

  function openPalette() {
    if (paletteOpen) return;
    paletteSource.current =
      document.activeElement instanceof HTMLElement ? document.activeElement : null;
    setPaletteOpen(true);
  }

  function closePalette() {
    setPaletteOpen(false);
    const source = paletteSource.current;
    requestAnimationFrame(() => {
      if (source?.isConnected && source.getClientRects().length) source.focus();
      else main.current?.focus();
    });
  }

  const { registry, context } = useCommandLayer({
    route,
    arg,
    navigate,
    openPalette,
    toggleImmersive,
  });

  return (
    <div className="app" data-rail-expanded={!compact} data-immersive={immersive}>
      <Rail
        route={route}
        onNavigate={navigate}
        compact={compact}
        onToggle={() => setCompact((value) => !value)}
        onSearch={openPalette}
        immersive={immersive}
        onImmersive={toggleImmersive}
      />
      <main className="main" ref={main} tabIndex={-1}>
        {homeVisited.current && (
          <div
            hidden={route !== 'home'}
            style={{ display: route === 'home' ? 'contents' : 'none' }}
          >
            <HomeView active={route === 'home'} onNavigate={navigate} />
          </div>
        )}
        {notesVisited.current && (
          <div
            hidden={route !== 'notes'}
            style={{ display: route === 'notes' ? 'contents' : 'none' }}
          >
            <NotesView initialNodeId={lastNote.current} onNavigate={navigate} />
          </div>
        )}
        {route === 'world' && <WorldView initialRef={arg} onNavigate={navigate} />}
        {route === 'library' && <LibraryView onNavigate={navigate} initialNodeId={arg} />}
        {route === 'ai' && <AiView />}
        {route === 'connectors' && <ConnectorsView />}
        {route === 'settings' && <SettingsView subpage={arg} />}
        {route === 'design' && <DesignSystemView />}
        {route === 'canvas' && arg && (
          <Suspense fallback={<div className="canvas-page" />}>
            <CanvasView
              nodeId={arg}
              onBack={() => {
                if (window.history.length > 1) window.history.back();
                else navigate('notes');
              }}
            />
          </Suspense>
        )}
      </main>
      {immersive && (
        <button
          type="button"
          className="shell-restore"
          ref={exitButton}
          onClick={toggleImmersive}
          aria-label={t('shell.exit')}
          title={t('shell.exit')}
        >
          <ArrowIcon size={18} aria-hidden />
          <span>{t('shell.exit')}</span>
        </button>
      )}
      {paletteOpen && (
        <CommandPalette registry={registry} context={context} onClose={closePalette} />
      )}
    </div>
  );
}
