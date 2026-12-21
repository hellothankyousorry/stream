// @vitest-environment jsdom
/**
 * The built-in commands, checked for the two things that would make the registry
 * a liability rather than a foundation: a title that does not exist in one of the
 * languages, and a command that writes without going through the store funnel.
 */
import type { SqlStore } from '@stream/db';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { i18n, setLanguage } from '../i18n';
import { en, zh } from '../i18n/resources';
import { builtinCommands } from './builtins.js';
import { createCommandRegistry } from './registry.js';
import type { CommandContext } from './types.js';

function resolveKey(dictionary: unknown, path: string): unknown {
  return path.split('.').reduce<unknown>((node, part) => {
    if (node && typeof node === 'object' && part in node) {
      return (node as Record<string, unknown>)[part];
    }
    return undefined;
  }, dictionary);
}

const noopMutate = (async <T>(fn: (store: SqlStore) => Promise<T>): Promise<T> =>
  fn({} as SqlStore)) as CommandContext['mutate'];

function context(overrides: Partial<CommandContext> = {}): CommandContext {
  return {
    route: 'home',
    arg: null,
    navigate: vi.fn(),
    mutate: noopMutate,
    ...overrides,
  };
}

/**
 * Records how many times a command went through the write funnel, and with what.
 * Counting calls is the point: "uses mutate" is only true if there is exactly one.
 */
function recordingMutate(store: unknown) {
  const calls: Array<(input: never) => Promise<unknown>> = [];
  const mutate = (async <T>(fn: (input: never) => Promise<T>): Promise<T> => {
    calls.push(fn);
    return fn(store as never);
  }) as CommandContext['mutate'];
  return { mutate, calls };
}

afterEach(() => {
  setLanguage('zh');
});

describe('built-in commands', () => {
  it('registers without conflicts', () => {
    const registry = createCommandRegistry();
    expect(() => {
      for (const command of builtinCommands()) registry.register(command);
    }).not.toThrow();
    expect(registry.all().length).toBeGreaterThan(0);
  });

  it('has a title in both languages for every command', () => {
    for (const command of builtinCommands()) {
      expect(typeof resolveKey(zh, command.titleKey), `${command.id} zh`).toBe('string');
      expect(typeof resolveKey(en, command.titleKey), `${command.id} en`).toBe('string');
    }
  });

  it('keeps every id unique and dotted', () => {
    const ids = builtinCommands().map((command) => command.id);
    expect(new Set(ids).size).toBe(ids.length);
    for (const id of ids) expect(id).toMatch(/^[a-z]+(\.[a-z]+)+$/);
  });

  it('creates a note through mutate and then navigates to it', async () => {
    const createNote = vi.fn(async () => ({ node: { id: 'note-1' } }));
    const { mutate, calls } = recordingMutate({ createNote });
    const navigate = vi.fn();

    const command = builtinCommands().find((entry) => entry.id === 'notes.create');
    await command?.run(context({ mutate, navigate }));

    // Exactly one write, through the funnel: no direct store access, no second
    // write for persistence.
    expect(calls).toHaveLength(1);
    expect(createNote).toHaveBeenCalledTimes(1);
    expect(navigate).toHaveBeenCalledWith('notes', 'note-1');
  });

  it('navigates for the rail routes and hides the one you are on', async () => {
    const navigate = vi.fn();
    const registry = createCommandRegistry();
    for (const command of builtinCommands()) registry.register(command);

    const onHome = registry.available(context({ route: 'home' })).map((entry) => entry.id);
    expect(onHome).not.toContain('nav.home');
    expect(onHome).toContain('nav.notes');

    await registry.dispatch('nav.library', context({ route: 'home', navigate }));
    expect(navigate).toHaveBeenCalledWith('library');
  });

  it('toggles the interface language', async () => {
    setLanguage('zh');
    const command = builtinCommands().find((entry) => entry.id === 'ui.language.toggle');
    await command?.run(context());
    expect(i18n.language).toBe('en');

    await command?.run(context());
    expect(i18n.language).toBe('zh');
  });

  it('dispatches immersive mode through the same registry when the App supplies its entry point', async () => {
    const registry = createCommandRegistry();
    for (const command of builtinCommands()) registry.register(command);
    expect(registry.resolveShortcut('mod+shift+f', context())).toBeUndefined();
    const toggleImmersive = vi.fn();
    const ctx = context({ toggleImmersive });
    expect(registry.resolveShortcut('mod+shift+f', ctx)?.id).toBe('ui.immersive.toggle');
    await registry.dispatch('ui.immersive.toggle', ctx);
    expect(toggleImmersive).toHaveBeenCalledOnce();
  });

  it('registers mod+k when the palette entry point is available', async () => {
    const registry = createCommandRegistry();
    for (const command of builtinCommands()) registry.register(command);
    expect(registry.resolveShortcut('mod+k', context())).toBeUndefined();
    const openPalette = vi.fn();
    const ctx = context({ openPalette });
    expect(registry.resolveShortcut('mod+k', ctx)?.id).toBe('ui.palette.open');
    await registry.dispatch('ui.palette.open', ctx);
    expect(openPalette).toHaveBeenCalledOnce();
  });
});
