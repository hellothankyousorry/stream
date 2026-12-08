import { useEffect, useState } from 'react';

export type Route =
  'home' | 'notes' | 'world' | 'library' | 'ai' | 'connectors' | 'sync' | 'design' | 'canvas';

const ROUTES: Route[] = [
  'home',
  'notes',
  'world',
  'library',
  'ai',
  'connectors',
  'sync',
  'design',
  'canvas',
];

interface Parsed {
  route: Route;
  arg: string | null;
}

function parse(hash: string): Parsed {
  const parts = hash.replace(/^#\/?/, '').split('?')[0]?.split('/') ?? [];
  const route = (ROUTES as string[]).includes(parts[0] ?? '') ? (parts[0] as Route) : 'home';
  const arg = parts[1] ? decodeURIComponent(parts[1]) : null;
  return { route, arg };
}

/**
 * A hash router is enough for seven top-level surfaces and keeps deep links
 * working from `file://` and static hosting without extra dependencies.
 *
 * The optional `arg` is a single URL path segment after the route, used for
 * deep links: `#/notes/<nodeId>` selects a note, `#/world/<sourceId>:<externalId>`
 * selects an article. It is advisory — the target view falls back to its default
 * selection when the id does not resolve.
 */
export function useRoute(): {
  route: Route;
  arg: string | null;
  navigate: (next: Route, arg?: string) => void;
} {
  const [state, setState] = useState<Parsed>(() => parse(window.location.hash));

  useEffect(() => {
    const onChange = () => setState(parse(window.location.hash));
    window.addEventListener('hashchange', onChange);
    return () => window.removeEventListener('hashchange', onChange);
  }, []);

  const navigate = (next: Route, arg?: string) => {
    const target = arg ? `#/${next}/${encodeURIComponent(arg)}` : `#/${next}`;
    if (window.location.hash === target) {
      setState({ route: next, arg: arg ?? null });
      return;
    }
    window.location.hash = target;
  };

  return { route: state.route, arg: state.arg, navigate };
}
