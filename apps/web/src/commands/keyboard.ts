import type { CommandRegistry } from './registry.js';
import type { CommandContext } from './types.js';

/**
 * Keyboard dispatch, with the rules written down because "which shortcut wins"
 * is exactly the kind of thing that rots silently.
 *
 *   1. `event.defaultPrevented` → ignore. Someone closer to the DOM already
 *      handled it; a global layer must not fight the editor for the same key.
 *   2. `event.isComposing` → ignore. Mid-IME composition, the keystrokes are
 *      input, not commands. Chinese input is the common case here.
 *   3. A combination must include `mod` (Cmd/Ctrl) or `alt`. Shift alone does
 *      not count, because `Shift+Enter` and `Shift+Arrow` are typing.
 *   4. No `mod`/`alt` at all → never dispatched. This is the rule that keeps
 *      single letters, `/`, and every other bare key out of the global layer.
 *   5. Inside an editable target (input, textarea, select, contenteditable,
 *      `.ProseMirror`) only `mod` combinations dispatch. `mod+k` pierces the
 *      editor because the palette entry point has to work while writing; `alt+`
 *      combinations do not, because a browser or an IME may own them there.
 *   6. If a command matches the combination but its `when` is false, the event
 *      is left alone. A command that is not available must not swallow the key.
 *   7. If nothing matches, the event is left alone. Unclaimed shortcuts keep
 *      whatever behaviour the browser and the OS already gave them.
 */
const MODIFIER_KEYS = new Set(['Alt', 'AltGraph', 'CapsLock', 'Control', 'Meta', 'Shift']);

export function isEditableTarget(target: EventTarget | null): boolean {
  const element = target as HTMLElement | null;
  if (!element || typeof element.tagName !== 'string') return false;
  const tag = element.tagName;
  if (tag === 'INPUT' || tag === 'TEXTAREA' || tag === 'SELECT') return true;
  // Walk up rather than trusting the target itself: a keydown during typing can
  // land on a child node inside the editing surface. `.ProseMirror` is matched by
  // class as well as by `contenteditable`, because the Tiptap surface is the one
  // place where "is this typing?" has to be right.
  if (element.closest?.('[contenteditable=""], [contenteditable="true"], .ProseMirror')) {
    return true;
  }
  return element.isContentEditable === true;
}

/**
 * Normalises a key event to `mod+shift+k` style, or null when the event is not
 * a candidate for dispatch at all.
 */
export function comboFromEvent(event: KeyboardEvent): string | null {
  if (MODIFIER_KEYS.has(event.key)) return null;
  const mod = event.ctrlKey || event.metaKey;
  const alt = event.altKey;
  if (!mod && !alt) return null;
  const parts: string[] = [];
  if (mod) parts.push('mod');
  if (alt) parts.push('alt');
  if (event.shiftKey) parts.push('shift');
  parts.push(event.key.toLowerCase());
  return parts.join('+');
}

export interface KeyDispatcherOptions {
  /** Called when a command throws. Dispatch itself never throws. */
  onError?: (error: unknown) => void;
}

/**
 * Builds the window-level handler. The caller attaches it; this function does
 * not touch the DOM itself, so tests can drive it with real events.
 */
export function createKeyDispatcher(
  registry: CommandRegistry,
  getContext: () => CommandContext,
  options: KeyDispatcherOptions = {},
): (event: KeyboardEvent) => void {
  return (event: KeyboardEvent) => {
    if (event.defaultPrevented || event.isComposing) return;

    const combo = comboFromEvent(event);
    if (!combo) return;

    const editable = isEditableTarget(event.target);
    // Rule 5: inside a text surface, only `mod` combinations are allowed
    // through. `combo` always starts with `mod` when it is present.
    if (editable && !combo.startsWith('mod+')) return;

    const context = getContext();
    const command = registry.resolveShortcut(combo, context);
    if (!command) return;

    event.preventDefault();
    void registry.dispatch(command.id, context).catch((error: unknown) => {
      options.onError?.(error);
    });
  };
}
