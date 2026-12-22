import { createEffect, createMemo, createSignal, For, Match, on, onCleanup, Show, Switch } from "solid-js";
import { EndLine } from "./EndLine";
import { ClosedIssueIcon, IssueIcon, NotPlannedIcon, SearchIcon } from "./icons";
import { issueStore } from "./issueStore";
import { filterIssues, ISSUE_FILTERS, issueMeta, parseIssueQuery, type Issue } from "./issues";
import { keepPlace } from "./keepPlace";
import { endOfList } from "./paging";
import { away, OPEN_EVERY } from "./polling";
import { pullStore } from "./pullStore";
import { explain, updatedAgo } from "./pulls";

export function IssueStateIcon(props: { issue: Pick<Issue, "closed" | "stateReason"> }) {
  return (
    <Switch
      fallback={
        <span class="pr-state open" aria-label="Open">
          <IssueIcon />
        </span>
      }
    >
      <Match when={props.issue.closed && props.issue.stateReason === "NOT_PLANNED"}>
        <span class="pr-state draft" aria-label="Closed as not planned">
          <NotPlannedIcon />
        </span>
      </Match>
      <Match when={props.issue.closed}>
        <span class="pr-state merged" aria-label="Closed">
          <ClosedIssueIcon />
        </span>
      </Match>
    </Switch>
  );
}

export function IssueList(props: { now: number }) {
  const store = issueStore;
  const parsed = createMemo(() => parseIssueQuery(store.query()));
  createEffect(on([pullStore.repo, () => parsed().closed], ([repo]) => void store.refresh(repo)));
  const timer = setInterval(() => {
    if (!away() && Date.now() - store.checkedAt() >= OPEN_EVERY && !store.loading()) {
      void store.refresh(pullStore.repo(), true);
    }
  }, 5000);
  onCleanup(() => clearInterval(timer));

  const shown = createMemo(() => {
    const list = store.list();
    return list ? filterIssues(list, store.filter(), parsed().text) : [];
  });

  const filtered = () => store.filter() === "assigned" || parsed().text !== "";
  const also = createMemo(() => {
    const loaded = new Set(store.list()?.issues.map((issue) => issue.number));
    return store.search.found()?.rows.filter((issue) => !loaded.has(issue.number)) ?? [];
  });
  const byNumber = createMemo(() => new Map([...shown(), ...also()].map((issue) => [issue.number, issue])));
  const end = createMemo(() => {
    const list = store.list();
    if (!list) return null;
    return endOfList(
      {
        what: parsed().closed ? "closed issues" : "open issues",
        loaded: list.issues.length,
        total: list.total,
        next: list.next,
        filtered: filtered(),
        more: store.more,
        search: store.search,
      },
      props.now,
    );
  });
  const [pane, setPane] = createSignal<HTMLElement>();
  keepPlace({ list: pane, rows: store.list, added: store.added, query: store.query });

  // Rows are kept by number, so a refresh updates them in place and never takes the focus away.
  function Row(row: { number: number }) {
    const issue = createMemo<Issue>((before) => byNumber().get(row.number) ?? before!);
    return (
      <button
        type="button"
        class="pr-row"
        aria-current={store.selected() === row.number ? "true" : undefined}
        onClick={() => store.select(row.number)}
      >
        <IssueStateIcon issue={issue()} />
        <span class="pr-title">{issue().title}</span>
        <span class="pr-badge" />
        <span class="pr-meta">
          <span class="pr-mono">#{row.number}</span>
          <For each={issueMeta(issue())}>
            {(part) => (
              <>
                <span class="pr-dot" />
                <span>{part}</span>
              </>
            )}
          </For>
        </span>
      </button>
    );
  }

  return (
    <>
      <label class="pr-filter">
        <SearchIcon />
        <input
          type="search"
          placeholder="Filter, or type is:closed"
          aria-label="Filter issues"
          value={store.query()}
          onInput={(e) => store.setQuery(e.currentTarget.value)}
          onKeyDown={(e) => {
            if (e.key === "Enter" && filtered() && end()?.action) void store.search.run();
          }}
        />
      </label>
      <div class="pr-chips" role="radiogroup" aria-label="Which issues">
        <For each={ISSUE_FILTERS}>
          {(option) => (
            <button
              type="button"
              role="radio"
              aria-checked={store.filter() === option.value}
              onClick={() => store.setFilter(option.value)}
            >
              {option.value === "open" && parsed().closed ? "Closed" : option.label}
            </button>
          )}
        </For>
      </div>
      <Switch>
        <Match when={!store.list() && store.error()}>
          {(failed) => (
            <div class="pr-problem error" role="status">
              <span>{explain(failed())}</span>
              <button type="button" class="pr-button quiet" onClick={() => void store.refresh(pullStore.repo(), true)}>
                Try again
              </button>
            </div>
          )}
        </Match>
        <Match when={!store.list()}>
          <p class="pr-none">Loading issues…</p>
        </Match>
        <Match when={store.list()}>
          <div class="pr-list" ref={setPane}>
            <For
              each={shown().map((issue) => issue.number)}
              fallback={
                <Show when={!also().length}>
                  <p class="pr-none">
                    {filtered() ? "No issues match." : parsed().closed ? "No closed issues." : "No open issues."}
                  </p>
                </Show>
              }
            >
              {(number) => <Row number={number} />}
            </For>
            <Show when={also().length}>
              <div class="pr-group">Also on GitHub</div>
            </Show>
            <For each={also().map((issue) => issue.number)}>{(number) => <Row number={number} />}</For>
            <Show when={end()}>
              {(end) => (
                <EndLine
                  end={end()}
                  onScroll={!filtered()}
                  onMore={() => (filtered() ? store.search.run() : store.more.run())}
                  note={filtered() ? undefined : updatedAgo(store.checkedAt(), props.now)}
                />
              )}
            </Show>
          </div>
        </Match>
      </Switch>
    </>
  );
}
