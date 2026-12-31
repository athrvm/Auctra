import { useEffect, useState } from "react";
import { apiGet } from "./api";

export function useApi(path, { request = apiGet, accountId, revision = 0 } = {}) {
  const [result, setResult] = useState(null);
  useEffect(() => {
    if (!path) return;
    const controller = new AbortController();
    const signal = AbortSignal.any([controller.signal, AbortSignal.timeout(3500)]);
    request(path, signal).then((data) => {
      if (!controller.signal.aborted) setResult({ path, accountId, revision, data, receivedAt: Date.now() });
    }).catch((error) => {
      if (!controller.signal.aborted) setResult({ path, accountId, revision, error });
    });
    return () => controller.abort();
  }, [path, request, accountId, revision]);
  if (!path) return {};
  if (result?.path === path && result.accountId === accountId && result.revision === revision) return result;
  return { loading: true };
}
