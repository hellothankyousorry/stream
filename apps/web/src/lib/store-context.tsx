import {
  createContext,
  useCallback,
  useContext,
  useEffect,
  useMemo,
  useRef,
  useState,
  type ReactNode,
} from 'react';
import type { SqlStore } from '@stream/db';
import { openAppDatabase } from './db';
import { isDesktop } from '../platform';
import { getSyncController } from './sync';
import { persistenceFrozen } from './restore-guard';

interface StoreContextValue {
  store: SqlStore;
  revision: number;
  /** Runs a write, then persists the snapshot and notifies subscribers. */
  mutate: <T>(fn: (store: SqlStore) => Promise<T>) => Promise<T>;
  /** Persists and re-renders without a local write (used after a sync merges). */
  refresh: () => Promise<void>;
  error: string | null;
}

const StoreContext = createContext<StoreContextValue | null>(null);

export function StoreProvider({ children }: { children: ReactNode }) {
  const [store, setStore] = useState<SqlStore | null>(null);
  const [revision, setRevision] = useState(0);
  const [error, setError] = useState<string | null>(null);
  const [waiting, setWaiting] = useState(false);
  const persistRef = useRef<(() => Promise<void>) | null>(null);

  useEffect(() => {
    let cancelled = false;
    openAppDatabase(setWaiting)
      .then((database) => {
        if (cancelled) return;
        persistRef.current = database.persist;
        setStore(database.store);
      })
      .catch((cause: unknown) => {
        setError(cause instanceof Error ? cause.message : String(cause));
      });
    return () => {
      cancelled = true;
    };
  }, []);

  const mutate = useCallback<StoreContextValue['mutate']>(
    async (fn) => {
      if (!store) throw new Error('数据库尚未就绪');
      if (persistenceFrozen()) throw new Error('正在恢复本地数据库，请等待应用重新打开。');
      const result = await fn(store);
      if (persistenceFrozen()) throw new Error('正在恢复本地数据库，请等待应用重新打开。');
      await persistRef.current?.();
      setRevision((value) => value + 1);
      // Tell the sync loop there is something new to push. Deliberately fire and
      // forget: a write must never wait on, or fail because of, the network.
      getSyncController().markDirty();
      return result;
    },
    [store],
  );

  const refresh = useCallback(async () => {
    await persistRef.current?.();
    setRevision((value) => value + 1);
  }, []);

  /**
   * Background sync.
   *
   * Time-based on purpose: a sync merges remote ops and bumps the revision, so
   * "sync whenever the revision changes" would trigger itself forever. The
   * controller decides whether there is anything worth doing.
   */
  useEffect(() => {
    if (!store) return;
    const controller = getSyncController();
    controller.setAfterSync(refresh);
    void controller.init();
    // Safe before the client exists: it only opens a stream once enrolled, and
    // calling it on every mount is what keeps a remount from leaving the stream
    // closed forever.
    controller.ensureStream();
    const timer = window.setInterval(() => {
      void controller.tick(store, { idleMs: 4000, maxAgeMs: 60_000 });
    }, 5000);
    return () => {
      window.clearInterval(timer);
      // The stream is a long-lived connection; leaving it open after unmount
      // would outlive the page that owns it.
      controller.stopStream();
    };
  }, [store, refresh]);

  const value = useMemo(
    () => (store ? { store, revision, mutate, refresh, error } : null),
    [store, revision, mutate, refresh, error],
  );

  if (error) {
    return (
      <div className="boot boot--error">
        <h1>无法打开本地数据库</h1>
        <p>{error}</p>
        {/* The advice has to match where the data actually is: telling a desktop
            user to check IndexedDB sends them nowhere they can look. */}
        <p className="muted">
          {isDesktop()
            ? '数据保存在本机的应用数据目录。若反复出现，请查看该目录下的 stream.log。'
            : '数据保存在这台设备的浏览器存储里，请检查是否禁用了 IndexedDB。'}
        </p>
      </div>
    );
  }

  if (!value) {
    return (
      <div className="boot" data-testid={waiting ? 'database-waiting' : undefined}>
        <div className="boot__pulse" />
        {waiting ? (
          <p>
            正在等待本地数据库的写入权限。请关闭其他已打开的回流标签页，本页将自动打开最新数据。
          </p>
        ) : (
          <p>正在打开本地数据库…</p>
        )}
      </div>
    );
  }

  return <StoreContext.Provider value={value}>{children}</StoreContext.Provider>;
}

export function useStore(): StoreContextValue {
  const context = useContext(StoreContext);
  if (!context) throw new Error('useStore must be used inside StoreProvider');
  return context;
}

/**
 * Reads data and re-runs whenever a mutation bumps the revision.
 * Queries are sequential by design: SQLite here is synchronous and the data set
 * is small, so the extra machinery of a cache would outweigh the benefit.
 */
export function useQuery<T>(
  loader: (store: SqlStore) => Promise<T>,
  deps: readonly unknown[] = [],
): { data: T | null; loading: boolean; error: string | null } {
  const { store, revision } = useStore();
  const [data, setData] = useState<T | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    let cancelled = false;
    setLoading(true);
    loader(store)
      .then((result) => {
        if (cancelled) return;
        setData(result);
        setError(null);
      })
      .catch((cause: unknown) => {
        if (cancelled) return;
        setError(cause instanceof Error ? cause.message : String(cause));
      })
      .finally(() => {
        if (!cancelled) setLoading(false);
      });
    return () => {
      cancelled = true;
    };
  }, [store, revision, ...deps]);

  return { data, loading, error };
}
