import { invoke } from "@tauri-apps/api/core";
import { createRoot, createSignal } from "solid-js";
import { parseIssueQuery, type IssueFilter, type IssueList } from "./issues";
import type { ListError } from "./pulls";

export type GithubView = "pulls" | "issues";

function createIssueStore() {
  const [view, setView] = createSignal<GithubView>("pulls");
  const [list, setList] = createSignal<IssueList | null>(null);
  const [listed, setListed] = createSignal<{ repo: string; closed: boolean } | null>(null);
  const [error, setError] = createSignal<ListError | null>(null);
  const [inFlight, setInFlight] = createSignal(0);
  const [checkedAt, setCheckedAt] = createSignal(0);
  const [filter, setFilter] = createSignal<IssueFilter>("open");
  const [query, setQuery] = createSignal("");
  const [selected, setSelected] = createSignal<number | null>(null);
  let asked = 0;

  async function load(repo: string, closed: boolean) {
    const ask = ++asked;
    setInFlight((count) => count + 1);
    try {
      const fetched = await invoke<IssueList>("github_issues", { repo, closed });
      if (ask !== asked) return;
      setList(fetched);
      setListed({ repo, closed });
      setError(null);
      setCheckedAt(Date.now());
    } catch (failure) {
      if (ask === asked) setError(failure as ListError);
    } finally {
      setInFlight((count) => count - 1);
    }
  }

  /** Reads the list again when the repo or open/closed changed, or when `force` asks for it. */
  function refresh(repo: string | null | undefined, force = false) {
    if (!repo) {
      asked++;
      setList(null);
      setListed(null);
      setSelected(null);
      return Promise.resolve();
    }
    const closed = parseIssueQuery(query()).closed;
    const current = listed();
    if (current?.repo !== repo) {
      setList(null);
      setSelected(null);
    } else if (!force && current.closed === closed) return Promise.resolve();
    return load(repo, closed);
  }

  return {
    view,
    setView,
    list,
    error,
    loading: () => inFlight() > 0,
    checkedAt,
    filter,
    setFilter,
    query,
    setQuery,
    selected,
    select: setSelected,
    refresh,
  };
}

export const issueStore = createRoot(createIssueStore);
