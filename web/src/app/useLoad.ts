import { useEffect, useRef, useState } from "react";
import { ApiError } from "../api/client";
import { t } from "../strings";

export type LoadResult<T> = {
  data: T | null;
  error: string | null;
  loading: boolean;
  skeleton: boolean;
  reload: () => void;
};

export function useLoad<T>(loader: () => Promise<T>, deps: readonly unknown[]): LoadResult<T> {
  const ref = useRef(loader);
  ref.current = loader;
  const [tick, setTick] = useState(0);
  const [state, setState] = useState<{ data: T | null; error: string | null; loading: boolean; skeleton: boolean }>({
    data: null, error: null, loading: true, skeleton: false,
  });
  const key = JSON.stringify(deps);

  useEffect(() => {
    let cancel = false;
    setState((s) => ({ ...s, loading: true, error: null, skeleton: false }));
    const timer = window.setTimeout(() => {
      if (!cancel) setState((s) => (s.loading ? { ...s, skeleton: true } : s));
    }, 300);
    ref.current()
      .then((data) => {
        if (!cancel) setState({ data, error: null, loading: false, skeleton: false });
      })
      .catch((err: unknown) => {
        if (cancel) return;
        const message = err instanceof ApiError ? err.message : t("state.loadError");
        setState((s) => ({ data: s.data, error: message, loading: false, skeleton: false }));
      });
    return () => {
      cancel = true;
      window.clearTimeout(timer);
    };
  }, [key, tick]);

  return { ...state, reload: () => setTick((n) => n + 1) };
}
