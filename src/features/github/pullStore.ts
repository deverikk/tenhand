import { invoke } from "@tauri-apps/api/core";
import { createRoot, createSignal } from "solid-js";
import type { Filter, ListError, PullList } from "./pulls";

/** undefined while looking, null when the folder has no GitHub remote. */
type Repo = string | null | undefined;

export const pullStore = createRoot(() => {
  const [repo, setRepo] = createSignal<Repo>();
  const [list, setList] = createSignal<PullList>();
  const [error, setError] = createSignal<ListError | null>(null);
  const [checkedAt, setCheckedAt] = createSignal<number>();
  const [inFlight, setInFlight] = createSignal(0);
  const [filter, setFilter] = createSignal<Filter>("yours");
  const [query, setQuery] = createSignal("");
  const [selected, setSelected] = createSignal<number | null>(null);
  let asked = 0;
  let openedFolder: string | null = null;

  async function refresh() {
    const slug = repo();
    if (!slug) return;
    const ask = ++asked;
    setInFlight((count) => count + 1);
    try {
      const fetched = await invoke<PullList>("github_pull_requests", { repo: slug });
      if (ask !== asked) return;
      setList(fetched);
      setError(null);
      setCheckedAt(Date.now());
    } catch (reason) {
      if (ask !== asked) return;
      setError(
        typeof reason === "object" && reason && "kind" in reason
          ? (reason as ListError)
          : { kind: "failed", message: String(reason) },
      );
    } finally {
      setInFlight((count) => count - 1);
    }
  }

  async function open(folder: string) {
    if (folder === openedFolder && repo() !== undefined) return refresh();
    openedFolder = folder;
    const ask = ++asked;
    setRepo(undefined);
    setList(undefined);
    setError(null);
    setSelected(null);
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
    loading: () => inFlight() > 0,
    filter,
    setFilter,
    query,
    setQuery,
    selected,
    select: setSelected,
    open,
    refresh,
  };
});
