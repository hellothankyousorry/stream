/**
 * Command infrastructure (WP6-C2d).
 *
 * Shared registry, keyboard dispatch and command palette.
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
