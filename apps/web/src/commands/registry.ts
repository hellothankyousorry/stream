import type { Command, CommandContext, CommandGroup, CommandScope } from './types.js';

/**
 * The registry is a plain object with no React in it on purpose: the keyboard
 * dispatcher, a future palette and the tests all consume the same API, and none
 * of them should need a render cycle to ask "what can I do here".
 */
export class DuplicateCommandError extends Error {
  constructor(readonly id: string) {
    super(`command "${id}" is already registered`);
    this.name = 'DuplicateCommandError';
  }
}

export class ShortcutConflictError extends Error {
  constructor(
    readonly combo: string,
    readonly first: string,
    readonly second: string,
  ) {
    super(`shortcut "${combo}" is claimed by both "${first}" and "${second}"`);
    this.name = 'ShortcutConflictError';
  }
}

export class ModuleScopeError extends Error {
  constructor(readonly id: string) {
    super(`command "${id}" is module-scoped but has no \`when\``);
    this.name = 'ModuleScopeError';
  }
}

export interface CommandRegistryOptions {
  /** Called when a command throws. Dispatch never rethrows into the UI. */
  onError?: (error: unknown, command: Command) => void;
}

export class CommandRegistry {
  private readonly commands = new Map<string, Command>();
  private readonly onError: ((error: unknown, command: Command) => void) | undefined;

  constructor(options: CommandRegistryOptions = {}) {
    this.onError = options.onError;
  }

  /**
   * Adds a command and returns a disposer.
   *
   * Both duplicate conditions throw instead of overwriting: a silently replaced
   * command is the kind of bug that only shows up as "the shortcut does the
   * wrong thing sometimes", long after the code that caused it.
   */
  register(command: Command): () => void {
    if (this.commands.has(command.id)) throw new DuplicateCommandError(command.id);
    if (command.scope === 'module' && !command.when) throw new ModuleScopeError(command.id);
    if (command.shortcut) {
      const clash = this.findByShortcut(command.shortcut, command.scope);
      if (clash) throw new ShortcutConflictError(command.shortcut, clash.id, command.id);
    }
    this.commands.set(command.id, command);
    return () => {
      if (this.commands.get(command.id) === command) this.commands.delete(command.id);
    };
  }

  unregister(id: string): void {
    this.commands.delete(id);
  }

  get(id: string): Command | undefined {
    return this.commands.get(id);
  }

  all(): Command[] {
    return [...this.commands.values()];
  }

  byGroup(group: CommandGroup): Command[] {
    return this.all().filter((command) => command.group === group);
  }

  byScope(scope: CommandScope): Command[] {
    return this.all().filter((command) => command.scope === scope);
  }

  /** Commands the current context actually offers, in registration order. */
  available(context: CommandContext): Command[] {
    return this.all().filter((command) => isAvailable(command, context));
  }

  /**
   * The command a key combination should run right now.
   *
   * Module scope wins over global when both claim the same combination: the more
   * specific context is the one the user is looking at.
   */
  resolveShortcut(combo: string, context: CommandContext): Command | undefined {
    const scoped = this.findByShortcut(combo, 'module');
    if (scoped && isAvailable(scoped, context)) return scoped;
    const global = this.findByShortcut(combo, 'global');
    if (global && isAvailable(global, context)) return global;
    return undefined;
  }

  /**
   * Runs a command by id. Returns whether it ran.
   *
   * A command that throws is reported and contained: one broken action must not
   * take the keyboard layer down with it, or every later shortcut stops working.
   */
  async dispatch(id: string, context: CommandContext): Promise<boolean> {
    const command = this.commands.get(id);
    if (!command) return false;
    if (!isAvailable(command, context)) return false;
    try {
      await command.run(context);
    } catch (error) {
      this.onError?.(error, command);
    }
    return true;
  }

  private findByShortcut(combo: string, scope: CommandScope): Command | undefined {
    for (const command of this.commands.values()) {
      if (command.scope === scope && command.shortcut === combo) return command;
    }
    return undefined;
  }
}

function isAvailable(command: Command, context: CommandContext): boolean {
  if (!command.when) return true;
  try {
    return command.when(context);
  } catch {
    // A predicate that throws is treated as "not available" rather than letting
    // one bad condition blank the whole palette.
    return false;
  }
}

export function createCommandRegistry(options?: CommandRegistryOptions): CommandRegistry {
  return new CommandRegistry(options);
}
