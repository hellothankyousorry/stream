import type { SqlStore } from '@stream/db';
import type { Route } from '../lib/router';

/**
 * What a command is allowed to touch, and nothing else.
 *
 * Deliberately small: a command receives navigation and the store's write
 * funnel, not the database driver and not React state. That is what keeps the
 * registry usable from a keyboard handler, a future palette, and a test, without
 * three different wiring styles.
 */
export interface CommandContext {
  readonly route: Route;
  readonly arg: string | null;
  navigate: (route: Route, arg?: string) => void;
  openPalette?: () => void;
  toggleImmersive?: () => void;
  /** The same funnel every view uses: writes an entity, persists, notifies. */
  mutate: <T>(fn: (store: SqlStore) => Promise<T>) => Promise<T>;
}

export type CommandGroup = 'navigation' | 'create' | 'view' | 'ai';

/**
 * `global` commands are meaningful anywhere; `module` commands only where their
 * `when` says so. The distinction is not decoration — it decides which command
 * wins when two of them want the same key, and it gives the palette its
 * "in this module" group without inventing a second source of truth.
 */
export type CommandScope = 'global' | 'module';

export interface Command {
  /** Stable, unique, dotted: `notes.create`. Never translated, never renumbered. */
  readonly id: string;
  /**
   * Dot path into `i18n/resources.ts`, e.g. `command.notesCreate`.
   *
   * The title is a key rather than a string so that switching the interface
   * language relabels commands without re-registering them, and so that a
   * missing translation fails a test instead of shipping as Chinese in an
   * English UI.
   */
  readonly titleKey: string;
  readonly group: CommandGroup;
  readonly scope: CommandScope;
  /**
   * Availability for the current context. Absent means "always".
   *
   * Required when `scope` is `module`: a module command with no condition would
   * be a global command pretending to be scoped, and would quietly appear
   * everywhere.
   */
  readonly when?: (context: CommandContext) => boolean;
  /**
   * Normalised combination, e.g. `mod+k` (`mod` = Cmd on macOS, Ctrl elsewhere).
   * Optional: a command reachable only from the palette is normal.
   */
  readonly shortcut?: string;
  run(context: CommandContext): Promise<void> | void;
}
