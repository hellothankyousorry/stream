/**
 * Command infrastructure (WP6-C2d).
 *
 * What exists here: a registry, a scope rule, and a keyboard dispatcher that
 * keeps single-key typing out of the global layer. What does not exist here yet:
 * the palette UI (C2e, waiting on the WP7-G spec) and any persistence of what
 * was used recently.
 */
export { builtinCommands, registerBuiltinCommands } from './builtins.js';
export { comboFromEvent, createKeyDispatcher, isEditableTarget } from './keyboard.js';
export {
  CommandRegistry,
  DuplicateCommandError,
  ModuleScopeError,
  ShortcutConflictError,
  createCommandRegistry,
} from './registry.js';
export { useCommandLayer, type CommandLayerNav } from './useCommandLayer.js';
export type { Command, CommandContext, CommandGroup, CommandScope } from './types.js';
