import { useCallback, useEffect, useState } from "react";
import { accountGet, useSession } from "@/account/session";

export function useDashboardData(path, revision = 0) {
  const { user } = useSession();
  const [result, setResult] = useState({});
  const [attempt, retry] = useState(0);
  const refresh = useCallback(() => retry(value => value + 1), []);

  useEffect(() => {
    if (!path || !user) return;
    const controller = new AbortController();
    const signal = AbortSignal.any([controller.signal, AbortSignal.timeout(10000)]);
    const userId = user.id;
    accountGet(path, signal).then(data => {
      if (!controller.signal.aborted) setResult({ path, userId, data });
    }).catch(error => {
      if (!controller.signal.aborted) setResult(previous => ({
        path, userId, error,
        data: previous.path === path && previous.userId === userId ? previous.data : undefined,
      }));
    });
    return () => controller.abort();
  }, [path, user?.id, attempt, revision]);

  const current = result.path === path && result.userId === user?.id ? result : {};
  return { ...current, loading: Boolean(path && !current.data && !current.error), refresh };
}
