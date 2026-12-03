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

interface StoreContextValue {
  store: SqlStore;
  revision: number;
  /** Runs a write, then persists the snapshot and notifies subscribers. */
  mutate: <T>(fn: (store: SqlStore) => Promise<T>) => Promise<T>;
  error: string | null;
}

const StoreContext = createContext<StoreContextValue | null>(null);

export function StoreProvider({ children }: { children: ReactNode }) {
  const [store, setStore] = useState<SqlStore | null>(null);
  const [revision, setRevision] = useState(0);
  const [error, setError] = useState<string | null>(null);
  const persistRef = useRef<(() => Promise<void>) | null>(null);

  useEffect(() => {
    let cancelled = false;
    openAppDatabase()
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
      const result = await fn(store);
      await persistRef.current?.();
      setRevision((value) => value + 1);
      return result;
    },
    [store],
  );

  const value = useMemo(
    () => (store ? { store, revision, mutate, error } : null),
    [store, revision, mutate, error],
  );

  if (error) {
    return (
      <div className="boot boot--error">
        <h1>无法打开本地数据库</h1>
        <p>{error}</p>
        <p className="muted">数据保存在这台设备的浏览器存储里，请检查是否禁用了 IndexedDB。</p>
      </div>
    );
  }

  if (!value) {
    return (
      <div className="boot">
        <div className="boot__pulse" />
        <p>正在打开本地数据库…</p>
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
