import { useCallback, useEffect, useState } from "react";
import type { GuideSummary, InboxItem, ModelOption, IssueDetails, PrDetails, PrDiscussion, PrList, ReviewView, Settings } from "../../shared/types.ts";

export type PrListView = PrList & {
  defaultModel: string;
  guides: Record<string, GuideSummary>;
  inbox: InboxItem[];
  /** Auto-guides waiting for a free slot. */
  autoQueued: string[];
  /** Auto-guides that could not start, with why. */
  autoFailed?: Record<string, string>;
};

async function request<T>(path: string, init?: RequestInit): Promise<T> {
  const res = await fetch(path, init);
  const body = await res.json();
  if (!res.ok) throw new Error(body.error ?? res.statusText);
  return body as T;
}

const post = (path: string, body?: unknown) =>
  request(path, { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify(body ?? {}) });

/** `owner/repo#123` → `owner/repo/123` */
export const prPath = (key: string) => key.replace("#", "/");

export const api = {
  status: () => request<{ viewer: string; models: ModelOption[] }>("/api/status"),
  prs: (refresh = false) => request<PrListView>(`/api/prs${refresh ? "?refresh=1" : ""}`),
  pr: (key: string) => request<PrDetails>(`/api/prs/${prPath(key)}`),
  discussion: (key: string, refresh = false) => request<PrDiscussion>(`/api/prs/${prPath(key)}/discussion${refresh ? "?refresh=1" : ""}`),
  comment: (key: string, body: string) => post(`/api/prs/${prPath(key)}/comments`, { body }) as Promise<PrDiscussion>,
  review: (
    key: string,
    event: "APPROVE" | "REQUEST_CHANGES" | "COMMENT",
    body: string,
    comments: { path: string; line: number; side: "LEFT" | "RIGHT"; startLine?: number; startSide?: "LEFT" | "RIGHT"; body: string }[] = [],
  ) => post(`/api/prs/${prPath(key)}/reviews`, { event, body, comments }) as Promise<PrDiscussion>,
  inline: (key: string, c: { path: string; line: number; side: "LEFT" | "RIGHT"; startLine?: number; startSide?: "LEFT" | "RIGHT"; body: string }) =>
    post(`/api/prs/${prPath(key)}/inline`, c) as Promise<PrDiscussion>,
  reply: (key: string, thread: string, body: string) =>
    post(`/api/prs/${prPath(key)}/threads/${encodeURIComponent(thread)}/reply`, { body }) as Promise<PrDiscussion>,
  resolve: (key: string, thread: string, resolved: boolean) =>
    post(`/api/prs/${prPath(key)}/threads/${encodeURIComponent(thread)}/resolve`, { resolved }) as Promise<PrDiscussion>,
  issue: (key: string) => request<IssueDetails>(`/api/issues/${prPath(key)}`),
  issueComment: (key: string, body: string) => post(`/api/issues/${prPath(key)}/comments`, { body }) as Promise<IssueDetails>,
  seen: (key: string, mark: { guide?: number; activity?: boolean; dismiss?: boolean }) => post(`/api/prs/${prPath(key)}/seen`, mark),
  teams: () => request<{ key: string; name: string }[]>("/api/teams"),
  settings: () => request<Settings>("/api/settings"),
  saveSettings: (settings: Settings) =>
    request<Settings>("/api/settings", { method: "PUT", headers: { "content-type": "application/json" }, body: JSON.stringify(settings) }),
  backfill: (group: string) => post(`/api/settings/backfill`, { group }) as Promise<{ queued: number }>,
  switchModel: (key: string, model: string, confirmed: boolean) => post(`/api/reviews/${prPath(key)}/model`, { model, confirmed }),
  startGuide: (key: string) => post(`/api/reviews/${prPath(key)}/guide`),
  chat: (key: string, text: string) => post(`/api/reviews/${prPath(key)}/chat`, { text }),
  abort: (key: string) => post(`/api/reviews/${prPath(key)}/abort`),
};

export function useAsync<T>(load: () => Promise<T>, deps: unknown[]) {
  const [state, setState] = useState<{ data?: T; error?: string; loading: boolean }>({ loading: true });
  const run = useCallback(() => {
    setState((s) => ({ ...s, loading: true }));
    load().then(
      (data) => setState({ data, loading: false }),
      (error) => setState((s) => ({ ...s, error: String(error.message ?? error), loading: false })),
    );
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, deps);
  useEffect(run, [run]);
  return { ...state, reload: run };
}

/**
 * The review-request list. The server refetches it from GitHub in the background (every 5 minutes) and pushes it
 * here when it changed, so the page never polls GitHub itself.
 */
export function usePrList() {
  const [state, setState] = useState<{ data?: PrListView; error?: string; refreshing: boolean }>({ refreshing: false });
  useEffect(() => {
    api.prs().then(
      (data) => setState((s) => ({ ...s, data, error: undefined })),
      (error) => setState((s) => ({ ...s, error: String(error.message ?? error) })),
    );
    const source = new EventSource("/api/prs/events");
    source.onmessage = (event) => setState((s) => ({ ...s, data: JSON.parse(event.data), error: undefined }));
    source.addEventListener("checked", (event) => {
      const times = JSON.parse((event as MessageEvent).data) as Pick<PrList, "fetchedAt" | "nextAt">;
      setState((s) => (s.data ? { ...s, data: { ...s.data, ...times, error: undefined } } : s));
    });
    return () => source.close();
  }, []);
  const refresh = useCallback(() => {
    setState((s) => ({ ...s, refreshing: true }));
    api.prs(true).then(
      (data) => setState({ data, refreshing: false }),
      (error) => setState((s) => ({ ...s, error: String(error.message ?? error), refreshing: false })),
    );
  }, []);
  return { ...state, refresh };
}

/**
 * A PR's reviews and comments. Refetched every 2 minutes while the PR is open and whenever the window regains focus
 * (the server caches them for 30 s, so focus flapping is cheap). Errors keep the last good value.
 */
export function useDiscussion(key: string) {
  const [data, setData] = useState<PrDiscussion>();
  useEffect(() => {
    setData(undefined);
    let alive = true;
    const load = () => api.discussion(key).then((d) => alive && setData(d), () => {});
    load();
    const id = setInterval(load, 60_000);
    addEventListener("focus", load);
    return () => {
      alive = false;
      clearInterval(id);
      removeEventListener("focus", load);
    };
  }, [key]);
  return [data, setData] as const;
}

/** Re-renders every `ms`, for relative times like "2m ago". */
export function useNow(ms = 30_000) {
  const [now, setNow] = useState(Date.now);
  useEffect(() => {
    const id = setInterval(() => setNow(Date.now()), ms);
    return () => clearInterval(id);
  }, [ms]);
  return now;
}

/** The live review of one PR, pushed by the server on every durable commit. */
export function useReview(key: string | undefined) {
  const [view, setView] = useState<ReviewView>();
  useEffect(() => {
    setView(undefined);
    if (!key) return;
    const source = new EventSource(`/api/reviews/${prPath(key)}/events`);
    source.onmessage = (event) => setView(JSON.parse(event.data));
    return () => source.close();
  }, [key]);
  return view;
}

/** localStorage-backed state for per-viewer conveniences (checked checklist items, panel widths). */
export function useLocal<T>(storageKey: string, initial: T) {
  const read = () => {
    try {
      const raw = localStorage.getItem(storageKey);
      return raw ? (JSON.parse(raw) as T) : initial;
    } catch {
      return initial;
    }
  };
  const [value, setValue] = useState<T>(read);
  // eslint-disable-next-line react-hooks/exhaustive-deps
  useEffect(() => {
    setValue(read());
  }, [storageKey]);
  const set = useCallback(
    (next: T) => {
      setValue(next);
      try {
        localStorage.setItem(storageKey, JSON.stringify(next));
      } catch {}
    },
    [storageKey],
  );
  return [value, set] as const;
}

export function timeAgo(iso: string) {
  const s = (Date.now() - new Date(iso).getTime()) / 1000;
  if (s < 3600) return `${Math.max(1, Math.round(s / 60))}m`;
  if (s < 86400) return `${Math.round(s / 3600)}h`;
  return `${Math.round(s / 86400)}d`;
}
