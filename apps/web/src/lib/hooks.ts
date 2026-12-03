import { useCallback, useRef, useState, useSyncExternalStore } from 'react';
import type { SqlStore } from '@stream/db';
import { useStore } from './store-context';
import { getSyncController, type SyncState } from './sync';

export { useQuery, useStore } from './store-context';

/** The sync controller's observable state, without any network call of its own. */
export function useSyncState(): SyncState {
  const controller = getSyncController();
  return useSyncExternalStore(controller.subscribe, controller.getSnapshot);
}

export type MutationFn<TArgs extends unknown[], TResult> = (
  store: SqlStore,
  ...args: TArgs
) => Promise<TResult>;

/**
 * Runs a write, persists the snapshot and re-renders subscribers.
 * Failures are surfaced locally instead of being thrown into the void, because a
 * dropped write is exactly the kind of thing a local-first app must not hide.
 */
export function useMutation<TArgs extends unknown[], TResult>(
  fn: MutationFn<TArgs, TResult>,
): ((...args: TArgs) => Promise<TResult | undefined>) & { pending: boolean; error: string | null } {
  const { mutate } = useStore();
  const [pending, setPending] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const fnRef = useRef(fn);
  fnRef.current = fn;

  const run = useCallback(
    async (...args: TArgs) => {
      setPending(true);
      setError(null);
      try {
        return await mutate((store) => fnRef.current(store, ...args));
      } catch (cause) {
        setError(cause instanceof Error ? cause.message : String(cause));
        return undefined;
      } finally {
        setPending(false);
      }
    },
    [mutate],
  );

  return Object.assign(run, { pending, error });
}
