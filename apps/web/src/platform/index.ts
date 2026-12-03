/**
 * Picks the platform implementation for this runtime.
 *
 * One bundle, one set of views, one store — the shell decides the rest. The
 * desktop module is imported lazily so a browser never downloads the IPC layer,
 * and so a missing native side cannot break the web build.
 */
import type { AppPlatform } from './types';
import { createWebPlatform } from './web';

let cached: Promise<AppPlatform> | null = null;

/**
 * Tauri 2 injects `__TAURI_INTERNALS__` into every window it hosts, including
 * ones created by the app itself. Checking for the object rather than a build
 * flag keeps a single `dist/` valid for both targets.
 */
export function isDesktop(): boolean {
  return typeof window !== 'undefined' && '__TAURI_INTERNALS__' in window;
}

export function resolvePlatform(): Promise<AppPlatform> {
  cached ??= isDesktop()
    ? import('./desktop').then((module) => module.createDesktopPlatform())
    : Promise.resolve(createWebPlatform());
  return cached;
}

export type { AppPlatform, DatabaseBackend, PlatformKind } from './types';
