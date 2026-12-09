import { i18n, isLanguage, setLanguage } from '../i18n';
import type { Route } from '../lib/router';
import type { CommandRegistry } from './registry.js';
import type { Command } from './types.js';

/**
 * The commands that exist today.
 *
 * Each one wraps an entry point the app already had — the rail's navigation, the
 * notes view's create button, the language switch. Nothing here invents
 * behaviour to have something to register; if an action has no reliable entry
 * point yet it is left out and recorded in docs/COMMANDS.md.
 *
 * Two deliberate omissions:
 *   - `mod+k` is not registered. The palette it will open does not exist yet
 *     (C2e waits for WP7-G), and a command that does nothing would be a lie the
 *     palette would later have to work around. The dispatcher's ability to let
 *     `mod+k` through the editor is proved by tests instead.
 *   - `/` is never registered: the slash menu belongs to the editor, and a
 *     global layer that also claims it would fight the editor for the key.
 */
const NAV_ROUTES: Array<{ route: Route; titleKey: string }> = [
  { route: 'home', titleKey: 'nav.home' },
  { route: 'notes', titleKey: 'nav.notes' },
  { route: 'world', titleKey: 'nav.world' },
  { route: 'library', titleKey: 'nav.library' },
];

function navigationCommands(): Command[] {
  return NAV_ROUTES.map(({ route, titleKey }) => ({
    id: `nav.${route}`,
    titleKey,
    group: 'navigation' as const,
    scope: 'global' as const,
    // Hidden when you are already there: a palette entry that navigates to the
    // screen you are looking at is noise, not a capability.
    when: (context) => context.route !== route,
    run: (context) => {
      context.navigate(route);
    },
  }));
}

const createNote: Command = {
  id: 'notes.create',
  titleKey: 'command.notesCreate',
  group: 'create',
  scope: 'global',
  run: async (context) => {
    // Same call the notes view makes for its "+" button: through `mutate`, so the
    // write is persisted and subscribers are notified exactly once.
    const entry = await context.mutate((store) =>
      store.createNote({ title: i18n.t('common.untitled'), text: '' }),
    );
    context.navigate('notes', entry.node.id);
  },
};

const toggleLanguage: Command = {
  id: 'ui.language.toggle',
  titleKey: 'command.languageToggle',
  group: 'view',
  scope: 'global',
  run: () => {
    const current = isLanguage(i18n.language) ? i18n.language : 'zh';
    setLanguage(current === 'zh' ? 'en' : 'zh');
  },
};

export function builtinCommands(): Command[] {
  return [...navigationCommands(), createNote, toggleLanguage];
}

/** Registers everything and returns a disposer that removes it again. */
export function registerBuiltinCommands(registry: CommandRegistry): () => void {
  const disposers = builtinCommands().map((command) => registry.register(command));
  return () => {
    for (const dispose of disposers) dispose();
  };
}
