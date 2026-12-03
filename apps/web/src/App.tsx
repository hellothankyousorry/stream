import { Rail } from './components/Rail';
import { useRoute } from './lib/router';
import { HomeView } from './views/Home';
import { NotesView } from './views/Notes';
import { WorldView } from './views/World';
import { LibraryView } from './views/Library';
import { AiView } from './views/Ai';
import { ConnectorsView } from './views/Connectors';
import { SyncView } from './views/Sync';

export function App() {
  const { route, navigate } = useRoute();

  return (
    <div className="app">
      <Rail route={route} onNavigate={navigate} />
      <main className="main">
        {route === 'home' && <HomeView onNavigate={navigate} />}
        {route === 'notes' && <NotesView />}
        {route === 'world' && <WorldView />}
        {route === 'library' && <LibraryView />}
        {route === 'ai' && <AiView />}
        {route === 'connectors' && <ConnectorsView />}
        {route === 'sync' && <SyncView />}
      </main>
    </div>
  );
}
