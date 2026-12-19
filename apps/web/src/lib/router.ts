import { useEffect, useState } from 'react';

export type Route =
  'home' | 'notes' | 'world' | 'library' | 'ai' | 'connectors' | 'settings' | 'design' | 'canvas';

const ROUTES: Route[] = [
  'home',
  'notes',
  'world',
  'library',
  'ai',
  'connectors',
  'settings',
  'design',
  'canvas',
];

/**
 * Where the old top-level destinations live now.
 *
 * `#/sync` was a destination of its own until the settings environment existed.
 * It is parsed as its new home instead of being redirected after the fact: the
 * view renders on the first paint and there is no navigation to loop on. The
 * address bar is tidied separately (see `useRoute`).
 */
const LEGACY: Record<string, { route: Route; arg: string | null }> = {
  sync: { route: 'settings', arg: 'sync' },
};

interface Parsed {
  route: Route;
  arg: string | null;
}

function parse(hash: string): Parsed {
  const parts = hash.replace(/^#\/?/, '').split('?')[0]?.split('/') ?? [];
  const head = parts[0] ?? '';
  const legacy = LEGACY[head];
  if (legacy) return { ...legacy };
  const route = (ROUTES as string[]).includes(head) ? (head as Route) : 'home';
  const arg = parts[1] ? decodeURIComponent(parts[1]) : null;
  return { route, arg };
}

function replaceLegacyHash(hash: string): void {
  if (/^#\/sync(\/|$|\?)/.test(hash)) {
    window.history.replaceState(null, '', '#/settings/sync');
  }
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
    const onChange = () => {
      const hash = window.location.hash;
      setState(parse(hash));
      replaceLegacyHash(hash);
    };
    window.addEventListener('hashchange', onChange);
    // Rewrite an old address once, without adding a history entry, so a bookmark
    // keeps working and the user is not sent back to it by the back button.
    // `replaceState` does not fire `hashchange`, so the parsed state above stays
    // authoritative and nothing re-renders.
    replaceLegacyHash(window.location.hash);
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
