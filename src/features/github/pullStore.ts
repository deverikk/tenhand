import { invoke } from "@tauri-apps/api/core";
import { batch, createRoot, createSignal } from "solid-js";
import { noticesBetween, type GithubNotice, type PullTab } from "./githubEvents";
import { asError, createSearch, createTask, createTurns, PAGE, readCount, type Page } from "./paging";
import { anyRunning, away, AWAY_EVERY, dueAt, needsFullRead, pollDelay } from "./polling";
import { addPulls, mergePulls, openLoaded, type Filter, type ListError, type Pull, type PullList } from "./pulls";

/** undefined while looking, null when the folder has no GitHub remote. */
type Repo = string | null | undefined;

export const pullStore = createRoot(() => {
  const [repo, setRepo] = createSignal<Repo>();
  const [list, setList] = createSignal<PullList>();
  const [error, setError] = createSignal<ListError | null>(null);
  const [checkedAt, setCheckedAt] = createSignal<number>();
  const [triedAt, setTriedAt] = createSignal(0);
  let fullAt: number | undefined;
  let allAt = 0;
  let listedRepo: string | null = null;
  const listeners = new Set<(notices: GithubNotice[]) => void>();
  const [inFlight, setInFlight] = createSignal(0);
  const [filter, setFilter] = createSignal<Filter>("yours");
  const [query, setQuery] = createSignal("");
  const [selected, setSelected] = createSignal<number | null>(null);
  const [added, setAdded] = createSignal(0);
  const turns = createTurns();
  /** A tab to show once that pull request is on screen, set when a notification is opened. */
  const [wanted, setWanted] = createSignal<{ number: number; tab: PullTab } | null>(null);
  /** News about the pull request on screen, shown on the page instead of a toast. */
  const [banner, setBanner] = createSignal<GithubNotice | null>(null);
  let asked = 0;
  let openedFolder: string | null = null;

  /** Reads every loaded row now, as the refresh button does. */
  const refresh = () => read(true);

  /** Reads all loaded rows again, or only the newest page and keeps the older rows as they were. */
  async function read(all: boolean) {
    const slug = repo();
    if (!slug) return;
    const ask = ++asked;
    setTriedAt(Date.now());
    setInFlight((count) => count + 1);
    try {
      await turns.take(async () => {
        if (ask !== asked) return;
        const before = listedRepo === slug ? list() : undefined;
        const count = all && before ? readCount(openLoaded(before)) : PAGE;
        const fetched = await invoke<PullList>("github_pull_requests", { repo: slug, count });
        if (ask !== asked) return;
        const after = before ? mergePulls(before, fetched) : fetched;
        setList(after);
        listedRepo = slug;
        setError(null);
        fullAt = Date.now();
        if (all) allAt = fullAt;
        if (before) {
          const notices = noticesBetween(slug, before, after);
          if (notices.length) for (const listener of listeners) listener(notices);
        }
        setCheckedAt(fullAt);
      });
    } catch (reason) {
      if (ask !== asked) return;
      setError(asError(reason));
    } finally {
      setInFlight((count) => count - 1);
    }
  }

  const loadMore = (merged: boolean) =>
    turns.take(async () => {
      const slug = repo();
      const after = merged ? list()?.nextMerged : list()?.nextOpen;
      if (!slug || !after) return;
      const page = await invoke<Page<Pull>>("github_more_pulls", { repo: slug, merged, after });
      const current = list();
      if (slug !== repo() || !current) return;
      batch(() => {
        setAdded((count) => count + 1);
        setList(addPulls(current, page, merged));
      });
    });
  const repoKey = () => repo() ?? "";
  const moreOpen = createTask(repoKey, () => loadMore(false));
  const moreMerged = createTask(repoKey, () => loadMore(true));
  const search = createSearch<Pull>(
    () => JSON.stringify([repo(), filter(), query().trim()]),
    async () => {
      const found = await invoke<{ pulls: Pull[]; total: number }>("github_search_pulls", {
        repo: repo(),
        filter: filter(),
        text: query(),
      });
      return { rows: found.pulls, total: found.total };
    },
  );

  const [picked, setPicked] = createSignal<Pull>();
  const known = (number: number) =>
    list()?.pulls.find((pull) => pull.number === number) ?? search.found()?.rows.find((pull) => pull.number === number);
  function select(number: number | null) {
    setPicked(number === null ? undefined : known(number));
    setSelected(number);
  }
  /** The pull request on screen. One found by searching stays there after the search is cleared. */
  const selectedPull = () => {
    const number = selected();
    if (number === null) return undefined;
    return known(number) ?? (picked()?.number === number ? picked() : undefined);
  };

  /** A timed check: asks GitHub cheaply whether anything changed, and reads the list only if it might have. */
  async function poll() {
    const slug = repo();
    if (!slug || inFlight() > 0) return;
    // Older pages are costly to read, so timed checks go through them only as often as while you're away.
    const all = Date.now() - allAt >= AWAY_EVERY;
    if (needsFullRead(anyRunning(list()), fullAt, Date.now())) return read(all);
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
    if (changed && ask === asked) await read(all);
  }

  async function open(folder: string) {
    if (folder === openedFolder && repo() !== undefined) return refresh();
    openedFolder = folder;
    const ask = ++asked;
    setRepo(undefined);
    setList(undefined);
    setError(null);
    select(null);
    turns.reset();
    fullAt = undefined;
    listedRepo = null;
    const slug = folder ? await invoke<string | null>("github_repo", { path: folder }).catch(() => null) : null;
    if (ask !== asked) return;
    setRepo(slug);
    await refresh();
  }

  /** Starts over, as the project is read as someone else from now on. */
  function reopen() {
    const folder = openedFolder;
    openedFolder = null;
    if (folder) void open(folder);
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
    select,
    selectedPull,
    added,
    moreOpen,
    moreMerged,
    search,
    wanted,
    want: setWanted,
    banner,
    setBanner,
    open,
    reopen,
    refresh,
    poll,
  };
});
