import { createEffect, createMemo, createSignal, For, Match, onCleanup, Show, Switch } from "solid-js";
import { executeCommand } from "../../core";
import { Spinner } from "../../ui/Spinner";
import { currentProject, projectFor, ProjectTile } from "../session";
import { FailedIcon, PassedIcon, PullIcon, DraftIcon, MergedIcon, RefreshIcon, SearchIcon } from "./icons";
import { pullStore } from "./pullStore";
import { badgeOf, FILTERS, freshness, groupPulls, statusLine, type Pull } from "./pulls";
import "./PullSidebar.css";

const REFRESH_EVERY = 60_000;

const openAccount = () => void executeCommand("settings.open", { section: "account" });

function StateIcon(props: { pull: Pull }) {
  return (
    <Switch
      fallback={
        <span class="pr-state open" aria-label="Open">
          <PullIcon />
        </span>
      }
    >
      <Match when={props.pull.merged}>
        <span class="pr-state merged" aria-label="Merged">
          <MergedIcon />
        </span>
      </Match>
      <Match when={props.pull.draft}>
        <span class="pr-state draft" aria-label="Draft">
          <DraftIcon />
        </span>
      </Match>
    </Switch>
  );
}

function Badge(props: { pull: Pull }) {
  return (
    <Switch>
      <Match when={badgeOf(props.pull) === "failed"}>
        <span class="pr-state failed" aria-label="Checks failed">
          <FailedIcon />
        </span>
      </Match>
      <Match when={badgeOf(props.pull) === "running"}>
        <span aria-label="Checks running">
          <Spinner />
        </span>
      </Match>
      <Match when={badgeOf(props.pull) === "passed"}>
        <span class="pr-state open" aria-label="Checks passed">
          <PassedIcon />
        </span>
      </Match>
      <Match when={badgeOf(props.pull) === "threads"}>
        <span class="pr-threads">
          {props.pull.unresolvedThreads} thread{props.pull.unresolvedThreads === 1 ? "" : "s"}
        </span>
      </Match>
    </Switch>
  );
}

function Problem(props: { text: string; action?: string; onAction?: () => void; error?: boolean }) {
  return (
    <div class="pr-problem" classList={{ error: props.error }} role="status">
      <span>{props.text}</span>
      <Show when={props.action}>
        <button type="button" class="pr-button quiet" onClick={() => props.onAction?.()}>
          {props.action}
        </button>
      </Show>
    </div>
  );
}

export function PullSidebar() {
  const store = pullStore;
  const [now, setNow] = createSignal(Date.now());
  const tick = setInterval(() => setNow(Date.now()), 1000);
  const poll = setInterval(() => void store.refresh(), REFRESH_EVERY);
  onCleanup(() => {
    clearInterval(tick);
    clearInterval(poll);
  });

  createEffect(() => void store.open(currentProject.folder()));

  const project = () => projectFor(currentProject.folder());
  const groups = createMemo(() => {
    const list = store.list();
    return list ? groupPulls(list, store.filter(), store.query(), now()) : [];
  });
  const error = () => store.error();

  return (
    <nav class="pr-sidebar" aria-label="Pull requests">
      <div class="pr-project">
        <ProjectTile project={project()} />
        <span class="pr-project-name">
          <b>{project().name}</b>
          <Show when={store.repo()}>{(repo) => <span class="pr-mono">{repo()}</span>}</Show>
        </span>
      </div>

      <Switch>
        <Match when={!project().path}>
          <Problem text="Pick a project in Sessions to see its pull requests" />
        </Match>
        <Match when={store.repo() === null}>
          <Problem text="This project has no GitHub remote" />
        </Match>
        <Match when={error()?.kind === "signedOut"}>
          <div class="pr-signin" role="status">
            <span class="pr-signin-icon">
              <PullIcon />
            </span>
            <p class="pr-signin-title">Sign in to GitHub</p>
            <p class="pr-signin-body">To see pull requests for {store.repo()}. Uses gh if it's signed in.</p>
            <button type="button" class="pr-button primary" onClick={openAccount}>
              Sign in…
            </button>
          </div>
        </Match>
        <Match when={error()?.kind === "noAccess"}>
          <Problem text={`Your account can't see ${store.repo()}`} action="Switch account" onAction={openAccount} />
        </Match>
        <Match when={!store.list() && error()}>
          {(failed) => (
            <Problem
              error
              text={failed().kind === "failed" ? (failed() as { message: string }).message : "Couldn't reach GitHub"}
              action="Try again"
              onAction={() => void store.refresh()}
            />
          )}
        </Match>
        <Match when={store.list()}>
          <label class="pr-filter">
            <SearchIcon />
            <input
              type="search"
              placeholder="Filter by title or number"
              aria-label="Filter pull requests"
              value={store.query()}
              onInput={(e) => store.setQuery(e.currentTarget.value)}
            />
          </label>
          <div class="pr-chips" role="radiogroup" aria-label="Which pull requests">
            <For each={FILTERS}>
              {(option) => (
                <button
                  type="button"
                  role="radio"
                  aria-checked={store.filter() === option.value}
                  onClick={() => store.setFilter(option.value)}
                >
                  {option.label}
                </button>
              )}
            </For>
          </div>
          <div class="pr-list">
            <For
              each={groups()}
              fallback={
                <p class="pr-none">{store.query().trim() ? "No pull requests match." : "Nothing here right now."}</p>
              }
            >
              {(group) => (
                <>
                  <div class="pr-group">
                    {group.title}
                    <span>{group.pulls.length}</span>
                  </div>
                  <For each={group.pulls}>
                    {(pull) => (
                      <button
                        type="button"
                        class="pr-row"
                        aria-current={store.selected() === pull.number ? "true" : undefined}
                        onClick={() => store.select(pull.number)}
                      >
                        <StateIcon pull={pull} />
                        <span class="pr-title">{pull.title}</span>
                        <span class="pr-badge">
                          <Badge pull={pull} />
                        </span>
                        <span class="pr-meta">
                          <span class="pr-mono">#{pull.number}</span>
                          <span class="pr-dot" />
                          <span>{statusLine(pull, store.list()!.viewer, now())}</span>
                        </span>
                      </button>
                    )}
                  </For>
                </>
              )}
            </For>
          </div>
        </Match>
      </Switch>

      <Show when={store.repo()}>
        <div class="pr-foot">
          <span class="pr-fresh">
            <Show when={error()?.kind === "offline" && store.list()} fallback={<span class="pr-pulse" />}>
              <span class="pr-pulse off" />
            </Show>
            <Show when={store.checkedAt()} fallback={store.loading() ? "Checking GitHub…" : ""}>
              {(checked) =>
                error()?.kind === "offline"
                  ? `Offline · showing what we saw at ${new Date(checked()).toLocaleTimeString([], { hour: "2-digit", minute: "2-digit" })}`
                  : freshness(checked(), now())
              }
            </Show>
          </span>
          <button
            type="button"
            class="pr-button icon"
            aria-label="Check GitHub now"
            data-tip="Check GitHub now"
            disabled={store.loading()}
            onClick={() => void store.refresh()}
          >
            <Show when={store.loading()} fallback={<RefreshIcon />}>
              <Spinner />
            </Show>
          </button>
        </div>
      </Show>
    </nav>
  );
}
