import { useEffect, useState } from "react";

interface LoadState<T> {
  data: T | null;
  isLoading: boolean;
  hasError: boolean;
  retry: () => void;
}

// `load` must keep its identity between renders (a module-level function), or it refetches.
// `initial` (from the server) shows at once and stays up if the refresh fails.
export function useLoad<T>(
  load: (id: number, options: { signal: AbortSignal }) => Promise<T>,
  id: number,
  initial: T | null = null,
): LoadState<T> {
  const [attempt, setAttempt] = useState(0);
  const [result, setResult] = useState<{
    key: string;
    data: T | null;
    hasError: boolean;
  } | null>(null);
  // A result only counts for the id and attempt it was fetched for.
  const key = `${id}:${attempt}`;

  useEffect(() => {
    const ctrl = new AbortController();
    const settle = (data: T | null, hasError: boolean) => {
      if (!ctrl.signal.aborted) {
        setResult({ key, data, hasError });
      }
    };
    load(id, { signal: ctrl.signal }).then(
      (data) => settle(data, false),
      () => settle(null, true),
    );
    return () => ctrl.abort();
  }, [load, id, key]);

  const current = result?.key === key ? result : null;
  return {
    data: current?.data ?? initial,
    isLoading: !current && initial === null,
    hasError: current?.hasError ?? false,
    retry: () => setAttempt((n) => n + 1),
  };
}
