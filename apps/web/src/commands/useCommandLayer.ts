import { useEffect, useRef } from 'react';
import { useStore } from '../lib/hooks';
import type { Route } from '../lib/router';
import { registerBuiltinCommands } from './builtins.js';
import { createKeyDispatcher } from './keyboard.js';
import { createCommandRegistry, type CommandRegistry } from './registry.js';
import type { CommandContext } from './types.js';

export interface CommandLayerNav {
  route: Route;
  arg: string | null;
  navigate: (route: Route, arg?: string) => void;
  openPalette: () => void;
  toggleImmersive: () => void;
}

/**
 * Wires the registry to the app: one registry for the lifetime of the app, one
 * window listener, and a context that is refreshed on every render so `when`
 * sees the current route rather than the one from mount.
 *
 * The palette receives exactly the same registry and current context.
 */
export function useCommandLayer(nav: CommandLayerNav): {
  registry: CommandRegistry;
  context: CommandContext;
} {
  const { mutate } = useStore();
  const registryRef = useRef<CommandRegistry | null>(null);

  if (registryRef.current === null) {
    const registry = createCommandRegistry({
      onError: (error, command) => {
        // A failing command is reported and contained; the keyboard layer keeps
        // working for every other command.
        console.error(`[command] ${command.id} failed`, error);
      },
    });
    registerBuiltinCommands(registry);
    registryRef.current = registry;
  }

  const contextRef = useRef<CommandContext>(toContext(nav, mutate));
  contextRef.current = toContext(nav, mutate);

  useEffect(() => {
    const registry = registryRef.current;
    if (!registry) return;
    const dispatcher = createKeyDispatcher(registry, () => contextRef.current, {
      onError: (error) => console.error('[command] dispatch failed', error),
    });
    window.addEventListener('keydown', dispatcher);
    return () => window.removeEventListener('keydown', dispatcher);
  }, []);

  return { registry: registryRef.current, context: contextRef.current };
}

function toContext(nav: CommandLayerNav, mutate: CommandContext['mutate']): CommandContext {
  return {
    route: nav.route,
    arg: nav.arg,
    navigate: nav.navigate,
    openPalette: nav.openPalette,
    toggleImmersive: nav.toggleImmersive,
    mutate,
  };
}
