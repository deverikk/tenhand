import { createEffect, createMemo, For, Match, on, onCleanup, Switch } from "solid-js";
import { ClosedIssueIcon, IssueIcon, NotPlannedIcon, SearchIcon } from "./icons";
import { issueStore } from "./issueStore";
import { filterIssues, ISSUE_FILTERS, issueMeta, parseIssueQuery, type Issue } from "./issues";
import { away, OPEN_EVERY } from "./polling";
import { pullStore } from "./pullStore";
import { explain } from "./pulls";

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

export function IssueList() {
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
          <div class="pr-list">
            <For
              each={shown()}
              fallback={
                <p class="pr-none">
                  {parsed().text || store.filter() === "assigned"
                    ? "No issues match."
                    : parsed().closed
                      ? "No closed issues."
                      : "No open issues."}
                </p>
              }
            >
              {(issue) => (
                <button
                  type="button"
                  class="pr-row"
                  aria-current={store.selected() === issue.number ? "true" : undefined}
                  onClick={() => store.select(issue.number)}
                >
                  <IssueStateIcon issue={issue} />
                  <span class="pr-title">{issue.title}</span>
                  <span class="pr-badge" />
                  <span class="pr-meta">
                    <span class="pr-mono">#{issue.number}</span>
                    <For each={issueMeta(issue)}>
                      {(part) => (
                        <>
                          <span class="pr-dot" />
                          <span>{part}</span>
                        </>
                      )}
                    </For>
                  </span>
                </button>
              )}
            </For>
          </div>
        </Match>
      </Switch>
    </>
  );
}
