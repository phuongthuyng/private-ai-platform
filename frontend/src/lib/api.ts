import { useCallback, useEffect, useState } from "react";
import { ApiError, errorText } from "./errors";

export async function request(path: string, init: RequestInit = {}): Promise<Response> {
  let response: Response;
  try {
    response = await fetch(path, init);
  } catch (error) {
    if (init.signal?.aborted) throw error;
    throw new ApiError(0, "network");
  }
  if (response.ok) return response;

  const detail = await response
    .json()
    .then((body: { detail?: unknown }) => body.detail)
    .catch(() => null);
  if (detail && typeof detail === "object" && "code" in detail) {
    throw new ApiError(response.status, String(detail.code), detail as Record<string, unknown>);
  }
  // Answers from nginx and from input validation carry no code.
  const codes: Record<number, string> = {
    413: "file_too_large",
    422: "invalid_input",
    429: "too_many_requests",
  };
  throw new ApiError(response.status, codes[response.status] ?? "unknown");
}

export async function api<T = void>(
  path: string,
  { method = "GET", body, signal }: { method?: string; body?: unknown; signal?: AbortSignal } = {},
): Promise<T> {
  const response = await request(path, {
    method,
    signal,
    ...(body instanceof FormData
      ? { body }
      : body !== undefined && {
          body: JSON.stringify(body),
          headers: { "Content-Type": "application/json" },
        }),
  });
  const text = await response.text();
  return (text ? JSON.parse(text) : undefined) as T;
}

/** Loads `path`, again every `pollMs` if given. Pass null to wait. */
export function useApi<T>(path: string | null, pollMs?: number) {
  const [state, setState] = useState<{ path: string | null; data?: T; error?: unknown }>({
    path: null,
  });
  const [version, setVersion] = useState(0);

  useEffect(() => {
    if (!path) return;
    const controller = new AbortController();
    const load = () =>
      api<T>(path, { signal: controller.signal }).then(
        (data) => setState({ path, data }),
        (error: unknown) => {
          if (controller.signal.aborted) return;
          setState((s) => ({ path, data: s.path === path ? s.data : undefined, error }));
        },
      );
    void load();
    const timer = pollMs ? setInterval(load, pollMs) : undefined;
    return () => {
      controller.abort();
      clearInterval(timer);
    };
  }, [path, pollMs, version]);

  const reload = useCallback(() => setVersion((v) => v + 1), []);
  const { data, error } = state.path === path ? state : { data: undefined, error: undefined };
  return { data, error, reload };
}

/** Runs one action at a time and keeps its error for display. */
export function useAction() {
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const run = useCallback(async (action: () => Promise<unknown>): Promise<boolean> => {
    setBusy(true);
    setError(null);
    try {
      await action();
      return true;
    } catch (e) {
      setError(errorText(e));
      return false;
    } finally {
      setBusy(false);
    }
  }, []);

  return { busy, error, run, clearError: useCallback(() => setError(null), []) };
}
