import { invoke } from "@tauri-apps/api/core";
import { batch, createRoot, createSignal } from "solid-js";
import { addIssues, mergeIssues, parseIssueQuery, type Issue, type IssueFilter, type IssueList } from "./issues";
import { asError, createSearch, createTask, createTurns, PAGE, readCount, type Page } from "./paging";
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
  const [added, setAdded] = createSignal(0);
  const turns = createTurns();
  let asked = 0;

  const isListed = (repo: string, closed: boolean) => listed()?.repo === repo && listed()?.closed === closed;

  async function load(repo: string, closed: boolean) {
    const ask = ++asked;
    if (!isListed(repo, closed)) turns.reset();
    setInFlight((count) => count + 1);
    try {
      await turns.take(async () => {
        if (ask !== asked) return;
        const before = isListed(repo, closed) ? list() : null;
        const count = before ? readCount(before.issues.length) : PAGE;
        const fetched = await invoke<IssueList>("github_issues", { repo, closed, count });
        if (ask !== asked) return;
        batch(() => {
          setList(before ? mergeIssues(before, fetched) : fetched);
          setListed({ repo, closed });
          setError(null);
          setCheckedAt(Date.now());
        });
      });
    } catch (failure) {
      if (ask === asked) setError(asError(failure));
    } finally {
      setInFlight((count) => count - 1);
    }
  }

  const more = createTask(
    () => JSON.stringify(listed()),
    () =>
      turns.take(async () => {
        const from = listed();
        const after = list()?.next;
        if (!from || !after) return;
        const page = await invoke<Page<Issue>>("github_more_issues", { ...from, after });
        const current = list();
        if (!current || !isListed(from.repo, from.closed)) return;
        batch(() => {
          setAdded((count) => count + 1);
          setList(addIssues(current, page));
        });
      }),
  );
  const searchFor = () => ({ ...parseIssueQuery(query()), repo: listed()?.repo, filter: filter() });
  const search = createSearch<Issue>(
    () => JSON.stringify(searchFor()),
    async () => {
      const found = await invoke<{ issues: Issue[]; total: number }>("github_search_issues", searchFor());
      return { rows: found.issues, total: found.total };
    },
  );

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
    added,
    more,
    search,
  };
}

export const issueStore = createRoot(createIssueStore);
