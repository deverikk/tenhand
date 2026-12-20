import { invoke } from "@tauri-apps/api/core";
import { createRoot, createSignal } from "solid-js";
import { anyRunning, needsFullRead } from "./polling";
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
  const [inFlight, setInFlight] = createSignal(0);
  const [filter, setFilter] = createSignal<Filter>("yours");
  const [query, setQuery] = createSignal("");
  const [selected, setSelected] = createSignal<number | null>(null);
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
      setList(fetched);
      setError(null);
      fullAt = Date.now();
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
    const slug = folder ? await invoke<string | null>("github_repo", { path: folder }).catch(() => null) : null;
    if (ask !== asked) return;
    setRepo(slug);
    await refresh();
  }

  return {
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
    open,
    refresh,
    poll,
  };
});
