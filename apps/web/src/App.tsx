import { Suspense, lazy } from 'react';
import { Rail } from './components/Rail';
import { useCommandLayer } from './commands';
import { useRoute } from './lib/router';
import { HomeView } from './views/Home';
import { NotesView } from './views/Notes';
import { WorldView } from './views/World';
import { LibraryView } from './views/Library';
import { AiView } from './views/Ai';
import { ConnectorsView } from './views/Connectors';
import { SettingsView } from './views/Settings';
import { DesignSystemView } from './views/DesignSystem';

// The whiteboard pulls in Excalidraw (~50 MB). It must never be part of the
// bundle a note or the home screen loads, so it is split at the route.
const CanvasView = lazy(() =>
  import('./canvas/CanvasView').then((module) => ({ default: module.CanvasView })),
);

export function App() {
  const { route, arg, navigate } = useRoute();
  // Registers the commands and attaches the one global keydown listener. The
  // returned registry is what a palette will read in C2e; nothing renders it yet.
  useCommandLayer({ route, arg, navigate });

  return (
    <div className="app">
      <Rail route={route} onNavigate={navigate} />
      <main className="main">
        {route === 'home' && <HomeView onNavigate={navigate} />}
        {route === 'notes' && <NotesView initialNodeId={arg} onNavigate={navigate} />}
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
                // The board is opened from a note; going back keeps the note.
                if (window.history.length > 1) window.history.back();
                else navigate('notes');
              }}
            />
          </Suspense>
        )}
      </main>
    </div>
  );
}
