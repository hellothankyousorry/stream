import type { SqlStore } from '@stream/db';
import { describe, expect, it, vi } from 'vitest';
import type { CommandRegistry } from './registry.js';
import {
  DuplicateCommandError,
  ModuleScopeError,
  ShortcutConflictError,
  createCommandRegistry,
} from './registry.js';
import type { Command, CommandContext } from './types.js';

const noopMutate = (async <T>(fn: (store: SqlStore) => Promise<T>): Promise<T> =>
  fn({} as SqlStore)) as CommandContext['mutate'];

const context = (overrides: Partial<CommandContext> = {}): CommandContext => ({
  route: 'home',
  arg: null,
  navigate: vi.fn(),
  mutate: noopMutate,
  ...overrides,
});

const command = (overrides: Partial<Command> = {}): Command => ({
  id: 'test.command',
  titleKey: 'command.notesCreate',
  group: 'view',
  scope: 'global',
  run: vi.fn(),
  ...overrides,
});

describe('command registry', () => {
  it('registers and reads a command back', () => {
    const registry = createCommandRegistry();
    const created = command();
    registry.register(created);

    expect(registry.get('test.command')).toBe(created);
    expect(registry.all()).toHaveLength(1);
  });

  it('refuses a duplicate id instead of overwriting it', () => {
    const registry = createCommandRegistry();
    registry.register(command());
    const replacement = command({ titleKey: 'command.languageToggle' });

    expect(() => registry.register(replacement)).toThrow(DuplicateCommandError);
    // The original is still the one that runs: a rejected registration must not
    // leave the registry half-updated.
    expect(registry.get('test.command')?.titleKey).toBe('command.notesCreate');
  });

  it('refuses two commands claiming the same shortcut in the same scope', () => {
    const registry = createCommandRegistry();
    registry.register(command({ id: 'a', shortcut: 'mod+k' }));

    expect(() => registry.register(command({ id: 'b', shortcut: 'mod+k' }))).toThrow(
      ShortcutConflictError,
    );
  });

  it('allows the same shortcut in different scopes, and lets module win', () => {
    const registry = createCommandRegistry();
    registry.register(command({ id: 'global.one', scope: 'global', shortcut: 'mod+k' }));
    registry.register(
      command({ id: 'module.one', scope: 'module', shortcut: 'mod+k', when: () => true }),
    );

    expect(registry.resolveShortcut('mod+k', context())?.id).toBe('module.one');
  });

  it('refuses a module-scoped command with no condition', () => {
    const registry = createCommandRegistry();
    expect(() =>
      registry.register(command({ id: 'module.bare', scope: 'module', when: undefined })),
    ).toThrow(ModuleScopeError);
  });

  it('filters by group and by scope', () => {
    const registry = createCommandRegistry();
    registry.register(command({ id: 'nav.a', group: 'navigation' }));
    registry.register(command({ id: 'create.a', group: 'create' }));
    registry.register(command({ id: 'module.a', scope: 'module', when: () => true }));

    expect(registry.byGroup('navigation').map((entry) => entry.id)).toEqual(['nav.a']);
    expect(registry.byScope('module').map((entry) => entry.id)).toEqual(['module.a']);
  });

  it('applies `when` and reacts when the context changes', () => {
    const registry = createCommandRegistry();
    registry.register(
      command({ id: 'notes.only', scope: 'module', when: (ctx) => ctx.route === 'notes' }),
    );

    expect(registry.available(context({ route: 'notes' })).map((entry) => entry.id)).toEqual([
      'notes.only',
    ]);
    expect(registry.available(context({ route: 'library' }))).toEqual([]);
  });

  it('treats a throwing predicate as unavailable instead of crashing', () => {
    const registry = createCommandRegistry();
    registry.register(
      command({
        id: 'broken.when',
        scope: 'module',
        when: () => {
          throw new Error('boom');
        },
      }),
    );

    expect(registry.available(context())).toEqual([]);
  });

  it('runs a command and reports that it ran', async () => {
    const registry = createCommandRegistry();
    const run = vi.fn();
    registry.register(command({ run }));

    await expect(registry.dispatch('test.command', context())).resolves.toBe(true);
    expect(run).toHaveBeenCalledTimes(1);
  });

  it('does not run a command whose condition is false', async () => {
    const registry = createCommandRegistry();
    const run = vi.fn();
    registry.register(command({ scope: 'module', when: () => false, run }));

    await expect(registry.dispatch('test.command', context())).resolves.toBe(false);
    expect(run).not.toHaveBeenCalled();
  });

  it('returns false for an unknown id', async () => {
    const registry = createCommandRegistry();
    await expect(registry.dispatch('nope', context())).resolves.toBe(false);
  });

  it('contains a failing command and keeps working afterwards', async () => {
    const onError = vi.fn();
    const registry: CommandRegistry = createCommandRegistry({ onError });
    registry.register(
      command({
        id: 'explodes',
        run: () => {
          throw new Error('write failed');
        },
      }),
    );
    const survivor = vi.fn();
    registry.register(command({ id: 'survivor', run: survivor }));

    await expect(registry.dispatch('explodes', context())).resolves.toBe(true);
    expect(onError).toHaveBeenCalledTimes(1);

    await registry.dispatch('survivor', context());
    expect(survivor).toHaveBeenCalledTimes(1);
    expect(registry.all()).toHaveLength(2);
  });

  it('unregisters through the disposer and by id', () => {
    const registry = createCommandRegistry();
    const dispose = registry.register(command({ id: 'one' }));
    registry.register(command({ id: 'two' }));

    dispose();
    expect(registry.get('one')).toBeUndefined();

    registry.unregister('two');
    expect(registry.all()).toEqual([]);
  });
});
