import { invoke } from "@tauri-apps/api/core";
import { openUrl } from "@tauri-apps/plugin-opener";
import { createEffect, createMemo, createResource, createSignal, For, on, onCleanup, Show, type JSX } from "solid-js";
import { events, executeCommand, workspace, type PaneProps } from "../../core";
import { EmptyState } from "../../ui/EmptyState";
import { Spinner } from "../../ui/Spinner";
import { createTicking } from "../../ui/ticking";
import { openInEditor } from "../editor";
import { CommitDialog } from "./CommitDialog";
import { afterPartText, committedText, fixHookPrompt, type Committed, type Uncommitted } from "./commit";
import { current } from "./current";
import { sessionTitle, type SessionSummary } from "./history";
import { givenText, changesText, editedFiles, fileTarget, givenTo, madeHere, nextStep, problemsOf } from "./details";
import { detailsSource, type DetailsSource } from "./detailsSource";
import { byUrgency, finished, markDetail, pullTitle, pullUrl, type KnownPull } from "./pullMarks";
import { askToFix, MarkIcon, openPull } from "./PullMark";
import { fileKey, isGenerated, totals, viewedFiles, type Changes } from "./review";
import { SessionMenu, type MenuAction } from "./SessionMenu";
import { sessionPulls } from "./sessionPulls";
import { shortPath, type WorktreeStatus } from "./worktrees";
import { worktreeActions } from "./worktreeActions";
import "./SessionDetails.css";

const WHILE_WORKING_MS = 4000;
const SHOWN_MADE = 4;
const WORKED_KEY = "tenhand.connectors.worked";

export const DetailsIcon = () => (
  <svg viewBox="0 0 16 16" aria-hidden="true">
    <path d="M2.5 3.5h11v9h-11zM10 3.5v9" />
  </svg>
);

const Icon = (props: { d: string }) => (
  <svg class="details-icon" viewBox="0 0 16 16" aria-hidden="true">
    <path d={props.d} />
  </svg>
);

const BRANCH =
  "M6.1 3.5a1.6 1.6 0 1 1-3.2 0 1.6 1.6 0 0 1 3.2 0zM6.1 12.5a1.6 1.6 0 1 1-3.2 0 1.6 1.6 0 0 1 3.2 0zM13.1 4.5a1.6 1.6 0 1 1-3.2 0 1.6 1.6 0 0 1 3.2 0zM4.5 5.1v5.8M11.5 6.1c0 3.4-7 2.4-7 4.8";
const FOLDER =
  "M2 4.5A1.5 1.5 0 0 1 3.5 3h2.6l1.5 1.5h4.9A1.5 1.5 0 0 1 14 6v5.5a1.5 1.5 0 0 1-1.5 1.5h-9A1.5 1.5 0 0 1 2 11.5z";
const GLOBE = "M13.5 8a5.5 5.5 0 1 1-11 0 5.5 5.5 0 0 1 11 0zM2.5 8h11M8 2.5c3 3.2 3 7.8 0 11M8 2.5c-3 3.2-3 7.8 0 11";
const FILE = "M4 2h5l3 3v9H4zM9 2v3h3";
const ARTIFACT = "M2.5 3.5h11v9h-11zM2.5 6h11M5 9h4";
const PLUG = "M6 2.5v3M10 2.5v3M4 5.5h8v2a4 4 0 0 1-8 0zM8 11.5v2";
const NOTE = "M3.5 3h9v10h-9zM5.5 6h5M5.5 8.5h5M5.5 11h3";
const WARNING = "M8 2.5 14 13H2zM8 6.5v3M8 11.3v.01";
const DOWN = "M4.5 6.5 8 10l3.5-3.5";
const RIGHT = "m6 3.5 4.5 4.5L6 12.5";

interface InstructionFacts {
  modified: number | null;
  notes: number;
}

const worked = (() => {
  try {
    const saved: unknown = JSON.parse(localStorage.getItem(WORKED_KEY) ?? "[]");
    return new Set(Array.isArray(saved) ? saved.filter((name) => typeof name === "string") : []);
  } catch {
    return new Set<string>();
  }
})();

function rememberWorking(names: string[]) {
  if (names.every((name) => worked.has(name))) return;
  for (const name of names) worked.add(name);
  localStorage.setItem(WORKED_KEY, JSON.stringify([...worked]));
}

// When each instruction file was last saved as its session was first looked at.
const firstSaved = new Map<string, number | null>();

function Section(props: { title: string; children: JSX.Element }) {
  return (
    <section class="details-section">
      <h3>{props.title}</h3>
      {props.children}
    </section>
  );
}

const MoreButton = (props: { label: string; onOpen(button: HTMLElement): void }) => (
  <button
    type="button"
    class="details-more"
    aria-label={props.label}
    aria-haspopup="menu"
    onClick={(e) => props.onOpen(e.currentTarget)}
  >
    <svg viewBox="0 0 16 16" aria-hidden="true">
      <path d="M3.5 8h.01M8 8h.01M12.5 8h.01" />
    </svg>
  </button>
);

function SessionDetails(props: { source: DetailsSource; onLeave(): void }) {
  const { source } = props;
  const { sessionId } = source;
  const now = createTicking(30_000);
  const [menu, setMenu] = createSignal<{
    label: string;
    actions: MenuAction[];
    at: { x: number; y: number };
    trigger: HTMLElement;
  } | null>(null);
  const [committing, setCommitting] = createSignal(false);
  const [committed, setCommitted] = createSignal<Committed | null>(null);
  const [allMade, setAllMade] = createSignal(false);
  const [doneShown, setDoneShown] = createSignal(false);
  const [givenShown, setGivenShown] = createSignal(false);

  const running = source.running;
  const cwd = source.cwd;
  const worktree = source.worktree;
  const fail = (what: string) => (error: unknown) => source.onError(`Couldn't ${what}: ${String(error)}`);
  const run = (command: string, args: unknown, what: string) => void executeCommand(command, args).catch(fail(what));

  const place = createMemo(
    () => {
      if (source.worktreeGone() || !cwd()) return null;
      const own = worktree();
      return own ? { path: own.path, base: own.base, branch: own.branch } : { path: cwd(), base: null, branch: null };
    },
    null,
    { equals: (a, b) => a?.path === b?.path && a?.base === b?.base && a?.branch === b?.branch },
  );
  const [changes, { refetch: refetchChanges }] = createResource(place, (at) =>
    executeCommand<Changes>("project.changedFiles", at).catch(() => null),
  );
  const [pending, { refetch: refetchPending }] = createResource(place, ({ path }) =>
    executeCommand<Uncommitted>("project.uncommittedFiles", { path, sessionId }).catch(() => null),
  );
  const [status, { refetch: refetchStatus }] = createResource(
    () => {
      const at = place();
      return at?.base ? { path: at.path, base: at.base, branch: at.branch } : null;
    },
    (at) => executeCommand<WorktreeStatus | null>("project.worktreeStatus", at).catch(() => null),
  );
  const [repo] = createResource(source.folder, (path) =>
    invoke<string | null>("github_repo", { path }).catch(() => null),
  );
  const [serving, { refetch: refetchServing }] = createResource(
    () => (source.worktreeGone() ? null : worktree()?.port),
    (port) => invoke<boolean>("port_in_use", { port }).catch(() => false),
  );

  const [named, { refetch: refetchTitle }] = createResource(async () => {
    const sessions = await executeCommand<SessionSummary[]>("session.list").catch(() => []);
    const found = sessions.find((session) => session.id === sessionId);
    return found && sessionTitle(found);
  });
  const title = () => named.latest ?? source.title();

  const refresh = () => {
    if (!changes.loading) void refetchChanges();
    if (!pending.loading) void refetchPending();
    if (!status.loading) void refetchStatus();
    if (!serving.loading) void refetchServing();
    void refetchFacts();
  };
  createEffect(on(running, refresh, { defer: true }));
  createEffect(() => {
    if (!running()) return;
    const timer = setInterval(refresh, WHILE_WORKING_MS);
    onCleanup(() => clearInterval(timer));
  });
  const sub = events.on("sidecar.event", ({ payload }) => {
    if (payload.type !== "sessions.changed") return;
    refresh();
    void refetchTitle();
  });
  addEventListener("focus", refresh);
  onCleanup(() => {
    sub.dispose();
    removeEventListener("focus", refresh);
  });

  // Files left from before the session aren't its own, unless it has the folder to itself.
  const mine = createMemo(() => {
    const files = pending.latest?.files ?? [];
    return worktree() ? files : files.filter((file) => !file.older);
  });
  const files = createMemo(() => {
    const all = (changes.latest?.files ?? []).filter((file) => !isGenerated(file));
    if (worktree()) return all;
    const own = new Set(mine().map((file) => file.path));
    return all.filter((file) => own.has(file.path));
  });
  const inGit = () => !!changes.latest || !!pending.latest;
  const looked = () => source.worktreeGone() || (changes.state !== "pending" && pending.state !== "pending");
  const ahead = () => (worktree()?.base ? (status.latest?.ahead ?? 0) : null);
  const pulls = createMemo(() => byUrgency(sessionPulls.of(sessionId)));
  const step = createMemo(() =>
    looked()
      ? nextStep({
          running: running(),
          uncommitted: mine().length,
          ahead: ahead(),
          onGithub: !!repo.latest,
          pulls: pulls(),
        })
      : null,
  );
  const sum = () => totals(files());
  const landed = () => pulls().length > 0 && pulls().every(finished) && !mine().length;
  const signedOut = () => sessionPulls.unreachable() === "signedOut" && !!repo.latest;
  createEffect(() => void sessionPulls.refresh(source.folder()));

  const openMenu = (label: string, actions: MenuAction[], trigger: HTMLElement) => {
    const box = trigger.getBoundingClientRect();
    setMenu(menu() ? null : { label, actions, trigger, at: { x: box.left, y: box.bottom + 4 } });
  };

  const review = () => run("session.review", { sessionId }, "open the review");
  const branch = () => status.latest?.branch ?? worktree()?.branch ?? null;
  const openNewPull = () => {
    const own = worktree();
    if (!own?.base) return;
    run(
      "board.openSessionPull",
      {
        sessionId,
        folder: source.folder(),
        path: own.path,
        base: own.base,
        branch: branch(),
        title: title(),
        task: source.turns()[0]?.prompt ?? "",
      },
      "open a pull request",
    );
  };
  const changeActions = (): MenuAction[] => {
    const nothing = ahead() ? undefined : "Commit the changes first";
    return [
      ...(step() !== "openPull" && repo.latest && !pulls().some((pull) => !finished(pull))
        ? [{ label: "Open a pull request…", disabledReason: nothing, run: openNewPull }]
        : []),
      ...(step() !== "merge"
        ? [{ label: `Review and merge into ${worktree()?.base}…`, disabledReason: nothing, run: review }]
        : []),
    ];
  };
  const pullActions = (pull: KnownPull): MenuAction[] => [
    { label: "Open on GitHub", run: () => void openUrl(pullUrl(pull)).catch(fail("open GitHub")) },
    { label: "Copy link", run: () => void navigator.clipboard.writeText(pullUrl(pull)).catch(fail("copy the link")) },
  ];
  const branchActions = (): MenuAction[] => {
    const own = worktree();
    if (!own) return [];
    const { onError, onContinue } = source;
    return worktreeActions({ sessionId, worktree: own, branch: branch(), title: title(), onError, onContinue });
  };

  const undoCommit = async (done: Committed) => {
    setCommitted(null);
    await executeCommand("project.undoCommit", { path: done.path, sha: done.sha, before: done.before }).catch(
      fail("undo the commit"),
    );
    refresh();
  };
  const viewed = () => {
    const read = viewedFiles(place()?.path ?? "", files());
    return new Set(
      files()
        .filter((file) => read.has(fileKey(file)))
        .map((file) => file.path),
    );
  };

  const made = createMemo(() => madeHere(source.turns(), cwd()));
  const edited = createMemo(() => (looked() && !inGit() ? editedFiles(source.turns(), cwd(), made()) : []));
  const showFile = (path: string) => run("session.showFile", fileTarget(path, cwd()), "open the file");

  const reading = () => source.context.reading();
  createEffect(() => {
    const servers = source.context.servers();
    rememberWorking(servers.filter(({ status }) => status === "connected").map(({ name }) => name));
  });
  const given = createMemo(() => {
    const last = reading();
    return last ? givenTo(last, source.context.off()) : null;
  });
  const problems = createMemo(() => {
    const last = reading();
    return last ? problemsOf(last, source.context.off(), worked) : [];
  });
  const givenPaths = createMemo(
    () => {
      const all = given();
      return all ? [...all.instructions.map(({ path }) => path), ...(all.notes ? [all.notes] : [])] : [];
    },
    [],
    { equals: (a, b) => a.join("|") === b.join("|") },
  );
  const [facts, { refetch: refetchFacts }] = createResource(givenPaths, async (paths) => {
    const found = await invoke<InstructionFacts[]>("instruction_facts", { paths }).catch(() => []);
    return new Map(
      found.map((fact, index) => {
        const path = paths[index];
        const key = `${sessionId}|${path}`;
        if (!firstSaved.has(key)) firstSaved.set(key, fact.modified);
        return [path, { ...fact, changed: fact.modified !== firstSaved.get(key) }] as const;
      }),
    );
  });
  const about = (path: string, usual: string) =>
    facts.latest?.get(path)?.changed ? "Changes apply to new sessions" : usual;
  const edit = (path: string) =>
    void openInEditor({ path })
      .then((problem) => problem && source.onError(`${problem.title}. ${problem.body}`))
      .catch(fail("open the file"));

  const PullRow = (row: { pull: KnownPull }) => (
    <div class="details-line pull">
      <button type="button" class="details-row" onClick={() => openPull(row.pull)}>
        <MarkIcon state={row.pull.mark.state} />
        <span class="details-name">
          {pullTitle(row.pull)} <span class="muted">#{row.pull.number}</span>
        </span>
        <span class="details-value" classList={{ bad: row.pull.mark.state === "failed" }}>
          {row.pull.mark.state === "failed" ? "Checks failed" : markDetail(row.pull.mark, now())}
        </span>
      </button>
      <MoreButton
        label={`More for pull request ${row.pull.number}`}
        onOpen={(button) => openMenu("Pull request", pullActions(row.pull), button)}
      />
    </div>
  );

  const PullSection = () => {
    const open = () => pulls().filter((pull) => !finished(pull));
    const done = () => pulls().filter(finished);
    const listed = () => (open().length ? open() : done());
    const folded = () => (open().length ? done() : []);
    const doneWord = () => (folded().every((pull) => pull.mark.state === "merged") ? "merged" : "finished");
    return (
      <Section title={pulls().length > 1 ? "Pull requests" : "Pull request"}>
        <For each={listed()}>{(pull) => <PullRow pull={pull} />}</For>
        <Show when={folded().length}>
          <button
            type="button"
            class="details-row"
            aria-expanded={doneShown()}
            onClick={() => setDoneShown((shown) => !shown)}
          >
            <span class="details-icon" />
            <span class="details-name muted">
              {folded().length} {doneWord()}
            </span>
            <Icon d={doneShown() ? DOWN : RIGHT} />
          </button>
          <Show when={doneShown()}>
            <For each={folded()}>{(pull) => <PullRow pull={pull} />}</For>
          </Show>
        </Show>
        <Show when={step() === "pull" && open()[0]}>
          {(pull) => (
            <div class="details-actions">
              <Show
                when={pull().mark.state === "failed"}
                fallback={
                  <button type="button" class="details-primary" onClick={() => openPull(pull())}>
                    {pull().mark.state === "ready" ? "Merge…" : "Open pull request"}
                  </button>
                }
              >
                <button type="button" class="details-primary" onClick={() => askToFix(pull())}>
                  Ask Claude to fix
                </button>
              </Show>
            </div>
          )}
        </Show>
      </Section>
    );
  };

  return (
    <>
      <Show when={files().length && !landed()}>
        <Section title="Changes">
          <div class="details-line">
            <span class="details-row plain">
              <span class="details-name">
                <span class="details-added">+{sum().added.toLocaleString()}</span>{" "}
                <span class="details-removed">−{sum().removed.toLocaleString()}</span>{" "}
                <span class="muted">
                  {changesText({
                    running: running(),
                    uncommitted: mine().length,
                    ahead: ahead(),
                    files: files().length,
                  })}
                </span>
              </span>
            </span>
            <button type="button" class="details-button quiet" onClick={review}>
              Review
            </button>
          </div>
          <Show when={running()}>
            <span class="details-row plain">
              <Spinner />
              <span class="details-name muted">Claude is still working</span>
            </span>
          </Show>
          <Show when={!running() && committed()}>
            {(done) => (
              <div class="details-line">
                <span class="details-row plain muted" role="status">
                  {[committedText(done()), afterPartText(done())].filter(Boolean).join(". ")}
                </span>
                <button type="button" class="details-button quiet" onClick={() => void undoCommit(done())}>
                  Undo
                </button>
              </div>
            )}
          </Show>
          <Show when={step() !== "pull" && step()}>
            {(next) => (
              <div class="details-actions">
                <button
                  type="button"
                  class="details-primary"
                  onClick={() =>
                    next() === "commit" ? setCommitting(true) : next() === "openPull" ? openNewPull() : review()
                  }
                >
                  {next() === "commit"
                    ? "Commit…"
                    : next() === "openPull"
                      ? "Open a pull request…"
                      : `Merge into ${worktree()?.base}…`}
                </button>
                <Show when={worktree()?.base && changeActions().length}>
                  <MoreButton
                    label="More for these changes"
                    onOpen={(button) => openMenu("Changes", changeActions(), button)}
                  />
                </Show>
              </div>
            )}
          </Show>
        </Section>
      </Show>
      <Show when={pulls().length}>
        <PullSection />
      </Show>
      <Show when={signedOut()}>
        <Section title="Pull requests">
          <div class="details-line">
            <span class="details-row plain muted">Sign in to GitHub to see them</span>
            <button
              type="button"
              class="details-button"
              onClick={() => run("settings.open", { section: "account" }, "open settings")}
            >
              Sign in
            </button>
          </div>
        </Section>
      </Show>
      <Show when={edited().length}>
        <Section title="Edited">
          <For each={edited()}>
            {(file) => (
              <button type="button" class="details-row" onClick={() => showFile(file.path)}>
                <Icon d={FILE} />
                <span class="details-name">{file.name}</span>
                <span class="details-value">
                  {file.edits} {file.edits === 1 ? "edit" : "edits"}
                </span>
              </button>
            )}
          </For>
        </Section>
      </Show>
      <Show when={made().length}>
        <Section title="Made here">
          <For each={allMade() ? made() : made().slice(0, SHOWN_MADE)}>
            {(item) => (
              <button
                type="button"
                class="details-row"
                onClick={() =>
                  item.kind === "artifact"
                    ? run("artifacts.show", { name: item.name }, "open the artifact")
                    : showFile(item.path)
                }
              >
                <Icon d={item.kind === "artifact" ? ARTIFACT : FILE} />
                <span class="details-name">{item.name}</span>
                <span class="details-value">{item.kind === "artifact" ? "Artifact" : "File"}</span>
              </button>
            )}
          </For>
          <Show when={!allMade() && made().length > SHOWN_MADE}>
            <button type="button" class="details-row" onClick={() => setAllMade(true)}>
              <span class="details-icon" />
              <span class="details-name muted">Show all {made().length}</span>
            </button>
          </Show>
        </Section>
      </Show>
      <Show when={cwd() && !source.worktreeGone()}>
        <Section title="Where it works">
          <Show when={worktree()}>
            {(own) => (
              <button
                type="button"
                class="details-row"
                aria-haspopup="menu"
                onClick={(e) => openMenu("Worktree", branchActions(), e.currentTarget)}
              >
                <Icon d={BRANCH} />
                <span class="details-name">{branch() ?? "Detached"}</span>
                <Show when={own().base}>{(base) => <span class="details-value">from {base()}</span>}</Show>
              </button>
            )}
          </Show>
          <button
            type="button"
            class="details-row"
            data-tip={cwd()}
            onClick={() => run("session.revealFolder", { path: cwd() }, "open the folder")}
          >
            <Icon d={FOLDER} />
            <span class="details-name">{shortPath(cwd(), 2).replace(/^…\\/, "")}</span>
          </button>
          <Show when={worktree()?.port}>
            {(port) => (
              <button
                type="button"
                class="details-row"
                onClick={() => void openUrl(`http://localhost:${port()}`).catch(fail("open the browser"))}
              >
                <Icon d={GLOBE} />
                <span class="details-name">localhost:{port()}</span>
                <Show when={serving.latest}>
                  <span class="details-value">Running</span>
                </Show>
              </button>
            )}
          </Show>
        </Section>
      </Show>
      <Show when={source.worktreeGone() || problems().length}>
        <section class="details-section" aria-label="Problems">
          <Show when={source.worktreeGone()}>
            <div class="details-line">
              <span class="details-row plain">
                <Icon d={WARNING} />
                <span class="details-name">The worktree folder is gone</span>
              </span>
              <Show when={worktree()?.branch}>
                {(name) => (
                  <button
                    type="button"
                    class="details-button"
                    onClick={() =>
                      current.startOnBranch({
                        title: title(),
                        branch: name(),
                        project: source.folder(),
                        draft: "",
                      })
                    }
                  >
                    Make a new one
                  </button>
                )}
              </Show>
            </div>
          </Show>
          <For each={problems()}>
            {(problem) => (
              <div class="details-line">
                <span class="details-row plain">
                  <Icon d={WARNING} />
                  <span class="details-name">{problem.text}</span>
                </span>
                <Show
                  when={problem.kind === "signIn" && problem}
                  fallback={
                    <button
                      type="button"
                      class="details-button"
                      disabled={source.context.busy()}
                      onClick={() => (problem.kind === "long" ? edit(problem.path) : void source.context.read())}
                    >
                      {problem.kind === "long" ? "Open" : "Try again"}
                    </button>
                  }
                >
                  {(signIn) => (
                    <button
                      type="button"
                      class="details-button"
                      data-tip={signIn().account ? undefined : "Opens a terminal. Run claude there, then /mcp"}
                      onClick={() =>
                        signIn().account
                          ? void openUrl("https://claude.ai/settings/connectors").catch(fail("open Claude's settings"))
                          : run("project.openTerminal", { path: cwd() }, "open a terminal")
                      }
                    >
                      Sign in
                    </button>
                  )}
                </Show>
              </div>
            )}
          </For>
        </section>
      </Show>
      <Show when={given() && givenText(given()!)}>
        <section class="details-section" aria-label="What Claude was given">
          <button
            type="button"
            class="details-row"
            aria-expanded={givenShown()}
            onClick={() => setGivenShown((shown) => !shown)}
          >
            <Icon d={NOTE} />
            <span class="details-name">{givenText(given()!)}</span>
            <Icon d={givenShown() ? DOWN : RIGHT} />
          </button>
          <Show when={givenShown()}>
            <For each={given()!.instructions}>
              {(file) => (
                <button type="button" class="details-row" data-tip={file.path} onClick={() => edit(file.path)}>
                  <Icon d={FILE} />
                  <span class="details-name">{file.name}</span>
                  <span class="details-value">{about(file.path, file.whose)}</span>
                </button>
              )}
            </For>
            <Show when={given()!.notes}>
              {(path) => (
                <button type="button" class="details-row" data-tip={path()} onClick={() => edit(path())}>
                  <Icon d={NOTE} />
                  <span class="details-name">Memory</span>
                  <span class="details-value">{about(path(), `${facts.latest?.get(path())?.notes ?? 0} notes`)}</span>
                </button>
              )}
            </Show>
            <Show when={given()!.connectors.length}>
              <button
                type="button"
                class="details-row"
                onClick={() =>
                  void openUrl("https://claude.ai/settings/connectors").catch(fail("open Claude's settings"))
                }
              >
                <Icon d={PLUG} />
                <span class="details-name">{given()!.connectors.join(", ")}</span>
                <span class="details-value">Connected</span>
              </button>
            </Show>
          </Show>
        </section>
      </Show>
      <Show when={menu()}>
        {(shown) => (
          <SessionMenu
            label={shown().label}
            at={shown().at}
            trigger={shown().trigger}
            actions={shown().actions}
            onClose={(refocus) => {
              const { trigger } = shown();
              setMenu(null);
              if (refocus) trigger.focus();
            }}
          />
        )}
      </Show>
      <Show when={committing() && place()}>
        {(at) => (
          <CommitDialog
            path={at().path}
            sessionId={sessionId}
            viewed={viewed()}
            working={running()}
            onClose={() => setCommitting(false)}
            onCommitted={(done) => {
              setCommitting(false);
              setCommitted(done);
              refresh();
            }}
            onFix={
              running()
                ? undefined
                : (output) => {
                    setCommitting(false);
                    props.onLeave();
                    run("session.draft", { text: fixHookPrompt(output) }, "ask Claude");
                  }
            }
          />
        )}
      </Show>
    </>
  );
}

const inOwnLayer = (node: EventTarget | null) =>
  node instanceof Element && !!node.closest(".confirm-layer, [role=menu], [data-details-trigger]");

const moveFocus = (root: HTMLElement, e: KeyboardEvent) => {
  if ((e.key !== "ArrowDown" && e.key !== "ArrowUp") || inOwnLayer(e.target)) return;
  const rows = [...root.querySelectorAll<HTMLElement>("button:not(:disabled)")];
  if (!rows.length) return;
  const at = rows.indexOf(document.activeElement as HTMLElement);
  const next = e.key === "ArrowDown" ? at + 1 : at < 0 ? rows.length - 1 : at - 1;
  rows[(next + rows.length) % rows.length].focus();
  e.preventDefault();
};

export function DetailsCard(props: { source: DetailsSource; onClose(refocus: boolean): void }) {
  let card!: HTMLDivElement;
  let body!: HTMLDivElement;

  const onOutside = (e: PointerEvent) => {
    if (!card.contains(e.target as Node) && !inOwnLayer(e.target)) props.onClose(false);
  };
  addEventListener("pointerdown", onOutside, true);
  onCleanup(() => removeEventListener("pointerdown", onOutside, true));

  // The next step is only known once git has answered.
  const focusNext = () => {
    if (document.activeElement !== card) return;
    body.querySelector<HTMLElement>(".details-primary")?.focus();
  };
  queueMicrotask(() => {
    card.focus();
    focusNext();
    const watch = new MutationObserver(focusNext);
    watch.observe(body, { childList: true, subtree: true });
    onRemoved(() => watch.disconnect());
  });
  const removed: (() => void)[] = [];
  const onRemoved = (stop: () => void) => removed.push(stop);
  onCleanup(() => removed.forEach((stop) => stop()));

  return (
    <div
      class="details-card"
      role="dialog"
      aria-labelledby="details-title"
      tabindex="-1"
      ref={card}
      onKeyDown={(e) => {
        if (e.key === "Escape" && !inOwnLayer(e.target)) {
          e.preventDefault();
          e.stopPropagation();
          props.onClose(true);
        } else moveFocus(card, e);
      }}
    >
      <div class="details-head">
        <h2 id="details-title">Session details</h2>
        <button
          type="button"
          class="details-more"
          aria-label="Keep open as a pane"
          data-tip="Keep open as a pane"
          onClick={() => {
            props.onClose(false);
            workspace.open("details");
          }}
        >
          <svg viewBox="0 0 16 16" aria-hidden="true">
            <path class="thin" d="M6 2.5h4l-.5 4 2.5 2.5H4L6.5 6.5zM8 9v4.5" />
          </svg>
        </button>
        <button type="button" class="details-more" aria-label="Close" onClick={() => props.onClose(true)}>
          <svg viewBox="0 0 16 16" aria-hidden="true">
            <path class="thin" d="M4.5 4.5l7 7M11.5 4.5l-7 7" />
          </svg>
        </button>
      </div>
      <div class="details-body" ref={body}>
        <SessionDetails source={props.source} onLeave={() => props.onClose(false)} />
      </div>
    </div>
  );
}

export function DetailsPane(_: PaneProps) {
  let root!: HTMLDivElement;
  const shown = () => (current.onPage() ? null : detailsSource.shown());
  return (
    <div class="details-pane" ref={root} onKeyDown={(e) => moveFocus(root, e)}>
      <Show
        when={shown()}
        keyed
        fallback={
          <EmptyState
            icon={<DetailsIcon />}
            title="No session open"
            body="Open a session to see what changed in it and where it works."
          />
        }
      >
        {(source) => <SessionDetails source={source} onLeave={() => {}} />}
      </Show>
    </div>
  );
}
