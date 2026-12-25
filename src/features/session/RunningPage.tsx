import { openUrl } from "@tauri-apps/plugin-opener";
import { createMemo, createResource, createSignal, For, Match, onCleanup, Show, Switch } from "solid-js";
import { events, executeCommand } from "../../core";
import { CheckIcon, EmptyState } from "../../ui/EmptyState";
import { Segmented } from "../../ui/Segmented";
import { SelectMenu } from "../../ui/SelectMenu";
import { Spinner } from "../../ui/Spinner";
import { ALL_PROJECTS, current } from "./current";
import { activity, askOf, boardOf, boardSummary, shortDuration, type Board } from "./dashboard";
import type { RespondPermission, StopSession } from "./feature";
import { sessionTitle, type SessionSummary } from "./history";
import { baseName, comparablePath, projectFolder } from "./paths";
import { ProjectTile } from "./ProjectSwitcher";
import { clashesOf } from "./sameFiles";
import { SameFilesIcon } from "./SameFilesStrip";
import { runningScope } from "./runningScope";
import { projectFor, projectKey, type Project } from "./projects";
import { runs } from "./runs";
import type { ListedWorktree } from "./worktrees";
import "./RunningPage.css";

type Filter = "all" | "needs" | "running";

interface Entry {
  session: SessionSummary;
  tree: ListedWorktree | undefined;
  board: Board;
  project: Project;
}

const SECTIONS: { board: Board; title: string }[] = [
  { board: "needs", title: "Needs you" },
  { board: "running", title: "Running" },
  { board: "stopped", title: "Stopped" },
  { board: "review", title: "Ready to review" },
];

export function RunningPage(props: { path: string }) {
  const [sessions, { refetch }] = createResource(() => executeCommand<SessionSummary[]>("session.list"));
  const everywhere = () => props.path === ALL_PROJECTS;
  const inView = createMemo(() =>
    (sessions.latest ?? []).filter((session) => !session.archivedAt && !!runs.get(session.id)),
  );
  // Only the projects with something to show, as each one costs a look at its worktrees.
  const repos = createMemo(() => {
    const paths = inView().flatMap(({ worktree, folder }) => (worktree ? (projectFolder(folder) ?? []) : []));
    return [...new Set(paths)].sort().join("\n");
  });
  const [trees, { refetch: refetchTrees }] = createResource(repos, async (paths) => {
    const list = (repo: string) =>
      executeCommand<ListedWorktree[]>("project.listWorktrees", { repo }).catch((): ListedWorktree[] => []);
    return (await Promise.all(paths.split("\n").filter(Boolean).map(list))).flat();
  });
  const [filter, setFilter] = createSignal<Filter>("all");
  const [now, setNow] = createSignal(Date.now());
  const [error, setError] = createSignal("");

  const refresh = () => {
    void refetch();
    void refetchTrees();
    setNow(Date.now());
  };
  const timer = setInterval(() => {
    setNow(Date.now());
    if (entries().some((entry) => entry.board === "running")) void refetchTrees();
  }, 15_000);
  const sub = events.on("sidecar.event", ({ payload: event }) => {
    if (event.type === "sessions.changed" || event.type === "session.ended") refresh();
  });
  addEventListener("focus", refresh);
  onCleanup(() => {
    clearInterval(timer);
    sub.dispose();
    removeEventListener("focus", refresh);
  });

  const titleOf = (id: string) => {
    const session = sessions.latest?.find((one) => one.id === id);
    return session ? sessionTitle(session) : "another session";
  };
  const treeOf = (session: SessionSummary) =>
    session.worktree
      ? trees.latest?.find((tree) => comparablePath(tree.path) === comparablePath(session.worktree!))
      : undefined;
  const everything = createMemo((): Entry[] =>
    inView().flatMap((session) => {
      const tree = treeOf(session);
      const board = boardOf(runs.get(session.id), !!tree && (tree.ahead > 0 || tree.changed > 0));
      return board ? [{ session, tree, board, project: projectFor(session.folder) }] : [];
    }),
  );
  const entries = () =>
    everywhere() ? everything() : everything().filter(({ project }) => project.key === projectKey(props.path));
  const on = (board: Board) =>
    entries()
      .filter((entry) => entry.board === board)
      .sort((one, other) => (since(one) - since(other)) * (board === "needs" || board === "running" ? 1 : -1));
  const scopes = () => {
    const shownNow = new Map(everything().map(({ project }) => [project.key, project]));
    if (!everywhere() && !shownNow.has(projectKey(props.path))) {
      const own = projectFor(props.path);
      shownNow.set(own.key, own);
    }
    const count = (key: string) => String(everything().filter(({ project }) => project.key === key).length);
    return [
      { value: ALL_PROJECTS, label: "All projects", note: String(everything().length) },
      ...[...shownNow.values()]
        .filter(({ path }) => path)
        .map(({ key, path, name }) => ({ value: path!, label: name, note: count(key) })),
    ];
  };
  const counts = () => ({
    needs: on("needs").length,
    running: on("running").length,
    stopped: on("stopped").length,
    review: on("review").length,
  });
  const shown = () =>
    SECTIONS.filter(({ board }) => filter() === "all" || filter() === board).filter(({ board }) => on(board).length);

  const fail = (what: string) => (reason: unknown) => setError(`Couldn't ${what}: ${String(reason)}`);
  const actions: Actions = {
    open: (id) => current.open(id),
    review: (id) => void executeCommand("session.review", { sessionId: id }).catch(fail("open the review")),
    stop(id) {
      runs.setStopping(id, true);
      void executeCommand("session.stop", { sessionId: id } satisfies StopSession).catch((reason) => {
        runs.setStopping(id, false);
        fail("stop the session")(reason);
      });
    },
    answer(id, decision) {
      const request = runs.get(id)?.permissions[0];
      if (!request || runs.get(id)?.answering) return;
      runs.setAnswering(id, true);
      void executeCommand("session.respondPermission", {
        sessionId: id,
        requestId: request.requestId,
        decision,
      } satisfies RespondPermission).catch((reason) => {
        runs.setAnswering(id, false);
        fail("send your answer")(reason);
      });
    },
    openPort: (port) => void openUrl(`http://localhost:${port}`).catch(fail("open the browser")),
  };

  return (
    <div class="running">
      <header class="run-head">
        <div>
          <h1>Running now</h1>
          <p class="run-sub">{sessions.latest ? boardSummary(counts()) : "Reading sessions…"}</p>
        </div>
        <SelectMenu
          label="Project"
          below
          value={props.path}
          text={everywhere() ? "All projects" : baseName(props.path)}
          options={scopes()}
          onSelect={(path) => {
            runningScope.set(path);
            current.showRunning(path);
          }}
        />
        <Segmented
          label="Show"
          value={filter()}
          onChange={setFilter}
          options={[
            { value: "all", label: "All" },
            { value: "needs", label: `Needs you · ${counts().needs}` },
            { value: "running", label: `Running · ${counts().running}` },
          ]}
        />
      </header>

      <Show when={error()}>
        <p class="run-error" role="alert">
          {error()}
        </p>
      </Show>

      <Show
        when={shown().length}
        fallback={
          <Show when={sessions.latest}>
            <EmptyState
              icon={<CheckIcon />}
              title={filter() === "all" ? "Nothing running" : "Nothing here"}
              body={`Sessions in ${everywhere() ? "any" : "this"} project show up here while they work, wait for you or have work to review.`}
            />
          </Show>
        }
      >
        <div class="run-sections">
          <For each={shown()}>
            {(section) => (
              <section class="run-section" aria-label={section.title}>
                <h2>
                  <Show when={section.board === "needs"}>
                    <span class="run-dot" aria-hidden="true" />
                  </Show>
                  {section.title}
                </h2>
                <Show
                  when={section.board === "review"}
                  fallback={
                    <div class="run-grid">
                      <For each={on(section.board)}>
                        {(entry) => <Tile entry={entry} now={now()} actions={actions} titleOf={titleOf} />}
                      </For>
                    </div>
                  }
                >
                  <div class="run-list">
                    <For each={on("review")}>{(entry) => <ReviewRow entry={entry} actions={actions} />}</For>
                  </div>
                </Show>
              </section>
            )}
          </For>
        </div>
      </Show>
    </div>
  );
}

interface Actions {
  open(id: string): void;
  review(id: string): void;
  stop(id: string): void;
  answer(id: string, decision: "allow" | "deny"): void;
  openPort(port: number): void;
}

const Diff = (props: { tree: ListedWorktree | undefined }) => (
  <Show when={props.tree && (props.tree.added || props.tree.removed)}>
    <span class="run-diff">
      <span class="run-added">+{props.tree!.added}</span> <span class="run-removed">−{props.tree!.removed}</span>
    </span>
  </Show>
);

const ProjectName = (props: { entry: Entry }) => (
  <span class="run-project">
    <ProjectTile project={props.entry.project} />
    <span class="run-project-name" data-tip-cut>
      {props.entry.project.name}
    </span>
  </span>
);

/** When what it does now began. */
function since({ session, board }: Entry) {
  const started = runs.get(session.id)?.turns.at(-1)?.startedAt;
  return ((board === "running" || board === "needs") && started) || session.updatedAt;
}

function Tile(props: { entry: Entry; now: number; actions: Actions; titleOf(id: string): string }) {
  const id = () => props.entry.session.id;
  const run = () => runs.get(id());
  const cwd = () => run()?.workingIn || props.entry.session.worktree || props.entry.session.folder || "";
  const ask = () => (run() ? askOf(run()!, cwd()) : null);
  const doing = () => (run() ? activity(run()!) : null);
  const clashes = createMemo(() => clashesOf(id()));

  return (
    <article class="run-tile" classList={{ needs: props.entry.board === "needs" }}>
      <div class="run-top">
        <Switch>
          <Match when={props.entry.board === "needs"}>
            <span class="run-dot" aria-hidden="true" />
          </Match>
          <Match when={props.entry.board === "running"}>
            <Spinner />
          </Match>
          <Match when={props.entry.board === "stopped"}>
            <span class="run-diamond" aria-hidden="true" />
          </Match>
        </Switch>
        <b data-tip-cut>{sessionTitle(props.entry.session)}</b>
        <ProjectName entry={props.entry} />
        <time>{shortDuration(props.now - since(props.entry))}</time>
      </div>
      <Show when={props.entry.session.port}>
        {(port) => (
          <div class="run-chips">
            <button
              type="button"
              class="run-chip"
              data-tip={`Open localhost:${port()}`}
              onClick={() => props.actions.openPort(port())}
            >
              {port()}
            </button>
          </div>
        )}
      </Show>
      <Switch>
        <Match when={props.entry.board === "needs" && ask()}>
          {(shownAsk) => (
            <>
              <Show when={shownAsk().preview}>
                <div class="run-ask" data-tip-cut>
                  {shownAsk().preview}
                </div>
              </Show>
              <div class="run-foot">
                <span class="run-asking">{shownAsk().label}</span>
                <span class="run-gap" />
                <Show
                  when={shownAsk().approvable}
                  fallback={
                    <button type="button" class="run-button" onClick={() => props.actions.open(id())}>
                      Open
                    </button>
                  }
                >
                  <button
                    type="button"
                    class="run-button"
                    disabled={run()?.answering}
                    onClick={() => props.actions.answer(id(), "deny")}
                  >
                    Deny
                  </button>
                  <button
                    type="button"
                    class="run-button primary"
                    disabled={run()?.answering}
                    onClick={() => props.actions.answer(id(), "allow")}
                  >
                    Allow
                  </button>
                </Show>
              </div>
            </>
          )}
        </Match>
        <Match when={props.entry.board === "running"}>
          <div class="run-now">
            {doing()?.verb}
            <Show when={doing()?.detail}>
              <span class="run-mono" data-tip-cut>
                {doing()!.detail}
              </span>
            </Show>
          </div>
          <Show when={clashes().length}>
            <div class="run-same">
              <SameFilesIcon />
              <span data-tip-cut>
                Same {clashes().every(({ files }) => files.length === 1) ? "file" : "files"} as{" "}
                {clashes().length > 1 ? `${clashes().length} others` : props.titleOf(clashes()[0].sessionId)}
              </span>
            </div>
          </Show>
          <div class="run-foot">
            <Diff tree={props.entry.tree} />
            <span class="run-gap" />
            <button
              type="button"
              class="run-button quiet"
              disabled={run()?.stopping || run()?.setup?.status === "running"}
              onClick={() => props.actions.stop(id())}
            >
              Stop
            </button>
            <button type="button" class="run-button" onClick={() => props.actions.open(id())}>
              Open
            </button>
          </div>
        </Match>
        <Match when={props.entry.board === "stopped"}>
          <div class="run-now failed" data-tip-cut>
            Stopped: {run()?.turns.at(-1)?.detail || "the reply failed"}
          </div>
          <div class="run-foot">
            <span class="run-gap" />
            <button type="button" class="run-button" onClick={() => props.actions.open(id())}>
              Show error
            </button>
          </div>
        </Match>
      </Switch>
    </article>
  );
}

function ReviewRow(props: { entry: Entry; actions: Actions }) {
  return (
    <div class="run-row">
      <svg class="run-done" viewBox="0 0 16 16" aria-hidden="true">
        <path d="M3.5 8.5l3 3 6-7" />
      </svg>
      <b data-tip-cut>{sessionTitle(props.entry.session)}</b>
      <ProjectName entry={props.entry} />
      <Show when={props.entry.tree?.branch}>
        <span class="run-mono muted">{props.entry.tree!.branch}</span>
      </Show>
      <Diff tree={props.entry.tree} />
      <span class="run-gap" />
      <button type="button" class="run-button" onClick={() => props.actions.review(props.entry.session.id)}>
        Review
      </button>
    </div>
  );
}
