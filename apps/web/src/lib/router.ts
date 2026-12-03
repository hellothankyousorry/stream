import { useEffect, useState } from 'react';

export type Route = 'home' | 'notes' | 'world' | 'library' | 'ai' | 'connectors' | 'sync';

const ROUTES: Route[] = ['home', 'notes', 'world', 'library', 'ai', 'connectors', 'sync'];

function parse(hash: string): Route {
  const value = hash.replace(/^#\/?/, '').split('?')[0] ?? '';
  return (ROUTES as string[]).includes(value) ? (value as Route) : 'home';
}

/**
 * A hash router is enough for six top-level surfaces and keeps deep links
 * working from `file://` and static hosting without extra dependencies.
 */
export function useRoute(): { route: Route; navigate: (next: Route) => void } {
  const [route, setRoute] = useState<Route>(() => parse(window.location.hash));

  useEffect(() => {
    const onChange = () => setRoute(parse(window.location.hash));
    window.addEventListener('hashchange', onChange);
    return () => window.removeEventListener('hashchange', onChange);
  }, []);

  const navigate = (next: Route) => {
    if (window.location.hash === `#/${next}`) {
      setRoute(next);
      return;
    }
    window.location.hash = `#/${next}`;
  };

  return { route, navigate };
}
