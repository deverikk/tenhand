import { invoke } from "@tauri-apps/api/core";
import { createRoot, createSignal } from "solid-js";
import { noticesBetween, type GithubNotice, type PullTab } from "./githubEvents";
import { anyRunning, away, dueAt, needsFullRead, pollDelay } from "./polling";
import type { Filter, ListError, PullList } from "./pulls";

/** undefined while looking, null when the folder has no GitHub remote. */
type Repo = string | null | undefined;

export const pullStore = createRoot(() => {
  const [repo, setRepo] = createSignal<Repo>();
  const [list, setList] = createSignal<PullList>();
  const [error, setError] = createSignal<ListError | null>(null);
  const [checkedAt, setCheckedAt] = createSignal<number>();
  const [triedAt, setTriedAt] = createSignal(0);
  let fullAt: number | undefined;
  let listedRepo: string | null = null;
  const listeners = new Set<(notices: GithubNotice[]) => void>();
  const [inFlight, setInFlight] = createSignal(0);
  const [filter, setFilter] = createSignal<Filter>("yours");
  const [query, setQuery] = createSignal("");
  const [selected, setSelected] = createSignal<number | null>(null);
  /** A tab to show once that pull request is on screen, set when a notification is opened. */
  const [wanted, setWanted] = createSignal<{ number: number; tab: PullTab } | null>(null);
  /** News about the pull request on screen, shown on the page instead of a toast. */
  const [banner, setBanner] = createSignal<GithubNotice | null>(null);
  let asked = 0;
  let openedFolder: string | null = null;

  const asError = (reason: unknown): ListError =>
    typeof reason === "object" && reason && "kind" in reason
      ? (reason as ListError)
      : { kind: "failed", message: String(reason) };

  /** Reads the whole list now, as the refresh button does. */
  async function refresh() {
    const slug = repo();
    if (!slug) return;
    const ask = ++asked;
    setTriedAt(Date.now());
    setInFlight((count) => count + 1);
    try {
      const fetched = await invoke<PullList>("github_pull_requests", { repo: slug });
      if (ask !== asked) return;
      const before = listedRepo === slug ? list() : undefined;
      setList(fetched);
      listedRepo = slug;
      setError(null);
      fullAt = Date.now();
      if (before) {
        const notices = noticesBetween(slug, before, fetched);
        if (notices.length) for (const listener of listeners) listener(notices);
      }
      setCheckedAt(fullAt);
    } catch (reason) {
      if (ask !== asked) return;
      setError(asError(reason));
    } finally {
      setInFlight((count) => count - 1);
    }
  }

  /** A timed check: asks GitHub cheaply whether anything changed, and reads the list only if it might have. */
  async function poll() {
    const slug = repo();
    if (!slug || inFlight() > 0) return;
    if (needsFullRead(anyRunning(list()), fullAt, Date.now())) return refresh();
    const ask = asked;
    setTriedAt(Date.now());
    setInFlight((count) => count + 1);
    let changed = false;
    try {
      changed = await invoke<boolean>("github_pulls_changed", { repo: slug });
      if (ask === asked && !changed) {
        setError(null);
        setCheckedAt(Date.now());
      }
    } catch (reason) {
      if (ask === asked) setError(asError(reason));
    } finally {
      setInFlight((count) => count - 1);
    }
    if (changed && ask === asked) await refresh();
  }

  async function open(folder: string) {
    if (folder === openedFolder && repo() !== undefined) return refresh();
    openedFolder = folder;
    const ask = ++asked;
    setRepo(undefined);
    setList(undefined);
    setError(null);
    setSelected(null);
    fullAt = undefined;
    listedRepo = null;
    const slug = folder ? await invoke<string | null>("github_repo", { path: folder }).catch(() => null) : null;
    if (ask !== asked) return;
    setRepo(slug);
    await refresh();
  }

  /** Checks GitHub whenever the next check is due; returns a function that stops it. */
  function keepChecking() {
    const timer = setInterval(() => {
      if (!repo() || inFlight() > 0 || triedAt() === 0) return;
      const limitedUntil = error()?.kind === "rateLimited" ? (error() as { until: number }).until : null;
      const delay = pollDelay({ away: away(), running: anyRunning(list()) });
      if (Date.now() >= dueAt(triedAt(), delay, limitedUntil)) void poll();
    }, 1000);
    return () => clearInterval(timer);
  }

  return {
    keepChecking,
    onNotices(listener: (notices: GithubNotice[]) => void) {
      listeners.add(listener);
      return () => listeners.delete(listener);
    },
    repo,
    list,
    error,
    checkedAt,
    triedAt,
    limitedUntil: () => {
      const current = error();
      return current?.kind === "rateLimited" ? current.until : null;
    },
    running: () => anyRunning(list()),
    loading: () => inFlight() > 0,
    filter,
    setFilter,
    query,
    setQuery,
    selected,
    select: setSelected,
    wanted,
    want: setWanted,
    banner,
    setBanner,
    open,
    refresh,
    poll,
  };
});
