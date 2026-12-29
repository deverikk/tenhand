import { invoke } from "@tauri-apps/api/core";
import { createMemo, createResource, createSignal, For, Match, onCleanup, Show, Switch } from "solid-js";
import { executeCommand } from "../../core";
import { Spinner } from "../../ui/Spinner";
import { currentProject, projectFor, ProjectTile } from "../session";
import { repoAccounts } from "../session/repoAccounts";
import { fixLine, stillNeedsYou } from "./autofix";
import { autofix } from "./autofixStore";
import { isReady } from "./githubEvents";
import { FailedIcon, IssueIcon, PassedIcon, PullIcon, DraftIcon, MergedIcon, RefreshIcon, SearchIcon } from "./icons";
import { pullStore } from "./pullStore";
import { issueStore } from "./issueStore";
import { IssueList } from "./IssueList";
import { EndLine } from "./EndLine";
import { keepPlace } from "./keepPlace";
import { endOfList, endOfMerged } from "./paging";
import {
  badgeOf,
  explain,
  FILTERS,
  footerText,
  groupPulls,
  mergedLoaded,
  moreMergedThisWeek,
  openLoaded,
  statusLine,
  updatedAgo,
  type GroupId,
  type Pull,
} from "./pulls";
import "./PullSidebar.css";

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

function UseAccount(props: { repo: string; login: string }) {
  const [busy, setBusy] = createSignal(false);
  const use = async () => {
    setBusy(true);
    await repoAccounts
      .use(props.repo, props.login)
      .catch((error) => console.error("[github] could not switch the account", error));
    setBusy(false);
  };
  return (
    <button type="button" class="pr-button sunk" disabled={busy()} onClick={() => void use()}>
      Use {props.login}
    </button>
  );
}

function AskAccount(props: { repo: string }) {
  const ask = () => repoAccounts.of(props.repo)?.ask ?? [];
  return (
    <Show when={ask().length}>
      <div class="pr-problem pr-accounts" role="status">
        <span>More than one of your accounts can work with {props.repo}. Which one should it use?</span>
        <For each={ask()}>{(login) => <UseAccount repo={props.repo} login={login} />}</For>
      </div>
    </Show>
  );
}

function NoAccess(props: { repo: string }) {
  const login = () => repoAccounts.of(props.repo)?.login;
  const [others] = createResource(
    () => ({ repo: props.repo, login: login() }),
    ({ repo, login }) =>
      invoke<string[]>("github_who_can", { repo }).then(
        (found) => found.filter((one) => one !== login),
        () => [],
      ),
  );
  return (
    <Show
      when={others.latest?.length}
      fallback={
        <Problem
          text={`${login() ?? "Your account"} can't see ${props.repo}`}
          action="GitHub accounts"
          onAction={openAccount}
        />
      }
    >
      <div class="pr-problem pr-accounts" role="status">
        <span>
          {login()} can't see {props.repo}. {others.latest!.join(" and ")} can.
        </span>
        <For each={others.latest}>{(one) => <UseAccount repo={props.repo} login={one} />}</For>
      </div>
    </Show>
  );
}

export function PullSidebar() {
  const store = pullStore;
  const [now, setNow] = createSignal(Date.now());
  const tick = setInterval(() => setNow(Date.now()), 1000);
  onCleanup(() => clearInterval(tick));

  const project = () => projectFor(currentProject.folder());
  const groups = createMemo(() => {
    const list = store.list();
    return list
      ? groupPulls(list, store.filter(), store.query(), now(), (pull, viewer) =>
          stillNeedsYou(autofix.of(store.repo(), pull.number), pull, viewer),
        )
      : [];
  });
  const filtered = () => store.filter() !== "all" || store.query().trim() !== "";
  const also = createMemo(() => {
    const loaded = new Set(store.list()?.pulls.map((pull) => pull.number));
    return store.search.found()?.rows.filter((pull) => !loaded.has(pull.number)) ?? [];
  });
  const byNumber = createMemo(
    () => new Map([...(store.list()?.pulls ?? []), ...also()].map((pull) => [pull.number, pull])),
  );
  const end = createMemo(() => {
    const list = store.list();
    if (!list) return null;
    return endOfList(
      {
        what: "open pull requests",
        loaded: openLoaded(list),
        total: list.openPulls,
        next: list.nextOpen,
        filtered: filtered(),
        more: store.moreOpen,
        search: store.search,
      },
      now(),
    );
  });
  const endOfMergedWeek = createMemo(() => {
    const list = store.list();
    if (!list || store.filter() === "review" || !moreMergedThisWeek(list, now())) return null;
    return endOfMerged(mergedLoaded(list), store.moreMerged, now());
  });
  const [pane, setPane] = createSignal<HTMLElement>();
  keepPlace({ list: pane, rows: store.list, added: store.added, query: store.query });

  // Rows are kept by number, so a refresh updates them in place and never takes the focus away.
  function Row(row: { number: number }) {
    const pull = createMemo<Pull>((before) => byNumber().get(row.number) ?? before!);
    const fix = () => autofix.of(store.repo(), row.number);
    return (
      <button
        type="button"
        class="pr-row"
        aria-current={store.selected() === row.number ? "true" : undefined}
        onClick={() => store.select(row.number)}
      >
        <StateIcon pull={pull()} />
        <span class="pr-title">{pull().title}</span>
        <span class="pr-badge">
          <Show when={fix()?.trying} fallback={<Badge pull={pull()} />}>
            <span aria-label="Claude is fixing it">
              <Spinner />
            </span>
          </Show>
        </span>
        <span class="pr-meta">
          <span class="pr-mono">#{row.number}</span>
          <span class="pr-dot" />
          <Show when={fix()?.on && fix()?.stopped}>
            <span class="pr-needs-dot" />
          </Show>
          <span>{fixLine(fix(), isReady(pull())) ?? statusLine(pull(), store.list()?.viewer ?? "", now())}</span>
        </span>
      </button>
    );
  }

  function GroupRows(of: { id: GroupId }) {
    const group = () => groups().find((group) => group.id === of.id);
    return (
      <>
        <Show when={group()}>
          <div class="pr-group">
            {group()?.title}
            <span>{group()?.pulls.length}</span>
          </div>
        </Show>
        <For each={group()?.pulls.map((pull) => pull.number)}>{(number) => <Row number={number} />}</For>
      </>
    );
  }

  const error = () => store.error();
  const issues = () => issueStore.view() === "issues";
  const footer = () =>
    issues()
      ? footerText(issueStore.checkedAt(), issueStore.loading(), issueStore.error()?.kind === "offline", now(), null)
      : footerText(store.checkedAt(), store.loading(), error()?.kind === "offline", now(), store.limitedUntil());
  const busy = () => store.loading() || (issues() && issueStore.loading());
  const checkNow = () => {
    void store.refresh();
    if (issues()) void issueStore.refresh(store.repo(), true);
  };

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
          <NoAccess repo={store.repo()!} />
        </Match>
        <Match when={!store.list() && error()}>
          {(failed) => (
            <Problem error text={explain(failed())} action="Try again" onAction={() => void store.refresh()} />
          )}
        </Match>
        <Match when={store.list()}>
          <AskAccount repo={store.repo()!} />
          <div class="pr-views" role="tablist" aria-label="GitHub lists">
            <button type="button" role="tab" aria-selected={!issues()} onClick={() => issueStore.setView("pulls")}>
              <PullIcon />
              Pull requests
              <span class="pr-views-count">{store.list()?.openPulls}</span>
            </button>
            <button type="button" role="tab" aria-selected={issues()} onClick={() => issueStore.setView("issues")}>
              <IssueIcon />
              Issues
              <span class="pr-views-count">{store.list()?.openIssues}</span>
            </button>
          </div>
          <Show when={issues()}>
            <IssueList now={now()} />
          </Show>
          <Show when={!issues()}>
            <label class="pr-filter">
              <SearchIcon />
              <input
                type="search"
                placeholder="Filter by title or number"
                aria-label="Filter pull requests"
                value={store.query()}
                onInput={(e) => store.setQuery(e.currentTarget.value)}
                onKeyDown={(e) => {
                  if (e.key === "Enter" && filtered() && end()?.action) void store.search.run();
                }}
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
            <div class="pr-list" ref={setPane}>
              <Show when={!groups().length && !also().length}>
                <p class="pr-none">{store.query().trim() ? "No pull requests match." : "Nothing here right now."}</p>
              </Show>
              <GroupRows id="needs" />
              <GroupRows id="waiting" />
              <Show when={also().length}>
                <div class="pr-group">
                  Also on GitHub
                  <span>{also().length}</span>
                </div>
              </Show>
              <For each={also().map((pull) => pull.number)}>{(number) => <Row number={number} />}</For>
              <Show when={end()}>
                {(end) => (
                  <EndLine
                    end={end()}
                    onScroll={!filtered()}
                    onMore={() => (filtered() ? store.search.run() : store.moreOpen.run())}
                    note={filtered() ? undefined : updatedAgo(store.checkedAt() ?? now(), now())}
                  />
                )}
              </Show>
              <GroupRows id="merged" />
              <Show when={endOfMergedWeek()}>
                {(end) => <EndLine end={end()} onScroll={!filtered()} onMore={store.moreMerged.run} />}
              </Show>
            </div>
          </Show>
        </Match>
      </Switch>

      <Show when={store.repo()}>
        <div class="pr-foot">
          <span class="pr-fresh">
            <Show when={error()?.kind === "offline" && store.list()} fallback={<span class="pr-pulse" />}>
              <span class="pr-pulse off" />
            </Show>
            {footer()}
          </span>
          <button
            type="button"
            class="pr-button icon"
            aria-label="Check GitHub now"
            data-tip="Check GitHub now"
            disabled={busy()}
            onClick={checkNow}
          >
            <Show when={busy()} fallback={<RefreshIcon />}>
              <Spinner />
            </Show>
          </button>
        </div>
      </Show>
    </nav>
  );
}
