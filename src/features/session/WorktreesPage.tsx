import { openUrl } from "@tauri-apps/plugin-opener";
import { createEffect, createResource, createSignal, For, Match, onCleanup, Show, Switch } from "solid-js";
import { createStore } from "solid-js/store";
import { events, executeCommand } from "../../core";
import { askConfirm } from "../../ui/confirm";
import { Spinner } from "../../ui/Spinner";
import { current } from "./current";
import { currentProject } from "./folderState";
import { timeAgo, type SessionSummary } from "./history";
import { baseName, comparablePath } from "./paths";
import { runs } from "./runs";
import { SessionMenu, type MenuAction } from "./SessionMenu";
import { MergeDialog } from "./MergeDialog";
import { mergedText, type Merged } from "./merge";
import type { PortRange } from "./feature";
import { SETUP_SCRIPT } from "./setup";
import {
  branchName,
  canCleanUp,
  cleanUpWarning,
  comparedText,
  formatSize,
  removeWarning,
  shortPath,
  worktreePath,
  type ListedWorktree,
} from "./worktrees";
import "./WorktreesPage.css";

const count = (n: number, word: string) => `${n} ${word}${n === 1 ? "" : "s"}`;

export function WorktreesPage(props: { path: string }) {
  const [trees, { refetch }] = createResource(
    () => props.path,
    (repo) => executeCommand<ListedWorktree[]>("project.listWorktrees", { repo }),
  );
  const [sessions, { refetch: refetchSessions }] = createResource(() =>
    executeCommand<SessionSummary[]>("session.list"),
  );
  const [script, { refetch: refetchScript }] = createResource(
    () => props.path,
    (repo) => executeCommand<string | null>("project.readSetupScript", { repo }),
  );
  const [ports, { refetch: refetchPorts }] = createResource(() =>
    executeCommand<PortRange>("project.portRange").catch(() => null),
  );
  const [sizes, setSizes] = createStore<Record<string, number>>({});
  const [menu, setMenu] = createSignal<{ tree: ListedWorktree; at: { x: number; y: number }; trigger: HTMLElement }>();
  const [error, setError] = createSignal("");
  const [merging, setMerging] = createSignal<ListedWorktree>();
  const [merged, setMerged] = createSignal<Merged | null>(null);
  const [undoing, setUndoing] = createSignal(false);
  const undoMerge = async () => {
    const done = merged();
    if (!done || undoing()) return;
    setUndoing(true);
    try {
      await executeCommand("project.undoMerge", { merged: done });
      setMerged(null);
      void refetch();
    } catch (reason) {
      setError(`Couldn't undo the merge: ${String(reason)}`);
    } finally {
      setUndoing(false);
    }
  };
  const [now, setNow] = createSignal(Date.now());

  const measuring = new Set<string>();
  createEffect(() => {
    for (const tree of trees.latest ?? []) {
      if (tree.missing || measuring.has(tree.path)) continue;
      measuring.add(tree.path);
      void executeCommand<number>("project.folderSize", { path: tree.path })
        .then((bytes) => setSizes(tree.path, bytes))
        .catch(() => {});
    }
  });
  const refresh = () => {
    void refetch();
    void refetchSessions();
    void refetchScript();
    void refetchPorts();
    setNow(Date.now());
  };
  const sub = events.on("sidecar.event", ({ payload: event }) => {
    if (event.type === "sessions.changed") refresh();
  });
  addEventListener("focus", refresh);
  onCleanup(() => {
    sub.dispose();
    removeEventListener("focus", refresh);
  });

  const list = () => trees.latest ?? [];
  const sessionOf = (tree: ListedWorktree) =>
    (sessions.latest ?? [])
      .filter((session) => session.worktree && comparablePath(session.worktree) === comparablePath(tree.path))
      .sort((a, b) => b.updatedAt - a.updatedAt)[0];
  const portOf = (tree: ListedWorktree) => (tree.main ? null : (sessionOf(tree)?.port ?? null));
  const busy = (tree: ListedWorktree) => {
    const session = sessionOf(tree);
    return !!session && (runs.running(session.id) || runs.needsYou(session.id));
  };
  const mainBranch = () => list().find((tree) => tree.main)?.branch ?? "main";
  const cleanable = () => list().filter((tree) => canCleanUp(tree, busy(tree)));
  const totalSize = () => list().reduce((sum, tree) => sum + (sizes[tree.path] ?? 0), 0);
  const others = () => list().length - 1;
  const location = () => shortPath(worktreePath(props.path, "x").replace(/\\[^\\]*$/, ""), 2);

  const fail = (what: string) => (reason: unknown) => setError(`Couldn't ${what}: ${String(reason)}`);
  const removeTrees = async (chosen: ListedWorktree[]) => {
    setError("");
    for (const tree of chosen) {
      await executeCommand("project.removeWorktree", {
        repo: props.path,
        path: tree.path,
        force: tree.changed > 0,
      }).catch(fail(`remove ${branchName(tree)}`));
    }
    refresh();
  };
  const remove = async (tree: ListedWorktree) => {
    const sure = await askConfirm({
      title: `Remove worktree “${branchName(tree)}”?`,
      body: removeWarning(tree),
      action: "Remove worktree",
      danger: true,
    });
    if (sure) await removeTrees([tree]);
  };
  const cleanUp = async () => {
    const chosen = cleanable();
    const sure = await askConfirm({
      title: `Clean up ${count(chosen.length, "worktree")}?`,
      body: cleanUpWarning(chosen, mainBranch()),
      action: "Clean up",
      danger: true,
    });
    if (sure) await removeTrees(chosen);
  };
  const keep = async (tree: ListedWorktree, kept: boolean) => {
    setError("");
    await executeCommand("project.keepWorktree", { repo: props.path, path: tree.path, keep: kept }).catch(
      fail(kept ? `keep ${branchName(tree)}` : `stop keeping ${branchName(tree)}`),
    );
    refresh();
  };
  const openSession = (tree: ListedWorktree) => {
    const session = sessionOf(tree);
    if (session) current.open(session.id);
  };
  const editScript = () =>
    void executeCommand("project.editSetupScript", { repo: props.path }).then(
      () => refetchScript(),
      fail("open the setup script"),
    );
  const newWorktree = () => {
    currentProject.set(props.path);
    current.startNew();
  };

  const actions = (tree: ListedWorktree): MenuAction[] => {
    const items: MenuAction[] = [];
    const session = sessionOf(tree);
    if (session) {
      items.push({ label: "Open session", shortcut: "Enter", run: () => openSession(tree) });
      if (!tree.missing)
        items.push({
          label: "Review changes",
          run: () => void executeCommand("session.review", { sessionId: session.id }),
        });
    }
    if (!tree.missing) {
      items.push(
        {
          label: "Open folder",
          run: () => void executeCommand("session.revealFolder", { path: tree.path }).catch(fail("open the folder")),
        },
        {
          label: "Open terminal here",
          run: () => void executeCommand("project.openTerminal", { path: tree.path }).catch(fail("open a terminal")),
        },
        ...(portOf(tree)
          ? [
              {
                label: `Open localhost:${portOf(tree)}`,
                run: () => void openUrl(`http://localhost:${portOf(tree)}`).catch(fail("open the browser")),
              },
            ]
          : []),
        {
          label: "Copy path",
          run: () => void navigator.clipboard.writeText(tree.path).catch(fail("copy the path")),
        },
      );
    }
    if (!tree.main && !tree.missing && tree.branch) {
      items.push({
        label: `Merge into ${mainBranch()}…`,
        disabledReason: busy(tree) ? "Its session is still working" : undefined,
        run: () => setMerging(tree),
      });
    }
    if (!tree.main) {
      items.push(
        {
          label: tree.locked ? "Stop keeping" : "Keep worktree",
          run: () => void keep(tree, !tree.locked),
        },
        {
          label: "Remove worktree…",
          danger: true,
          disabledReason: tree.locked
            ? "It's kept. Stop keeping it first"
            : busy(tree)
              ? "Its session is still working"
              : undefined,
          run: () => void remove(tree),
        },
      );
    }
    return items;
  };
  const openMenu = (tree: ListedWorktree, trigger: HTMLElement) => {
    const box = trigger.getBoundingClientRect();
    setMenu(menu()?.tree === tree ? undefined : { tree, trigger, at: { x: box.right - 210, y: box.bottom + 4 } });
  };

  return (
    <div class="worktrees">
      <header class="wt-head">
        <div>
          <div class="wt-crumb">{baseName(props.path)}</div>
          <h1>Worktrees</h1>
          <p class="wt-sub">
            <Show when={trees.state === "ready" || trees.latest} fallback={trees.error ? "" : "Reading worktrees…"}>
              {others() ? `${count(others(), "worktree")} and your main checkout` : "Only your main checkout"}
              <Show when={totalSize()}> · {formatSize(totalSize())}</Show>
            </Show>
          </p>
        </div>
        <div class="wt-actions">
          <Show when={cleanable().length}>
            <button type="button" class="wt-button" onClick={() => void cleanUp()}>
              Clean up {cleanable().length}…
            </button>
          </Show>
          <button type="button" class="wt-button primary" onClick={newWorktree}>
            <svg viewBox="0 0 16 16" aria-hidden="true">
              <path d="M8 3.5v9M3.5 8h9" />
            </svg>
            New worktree
          </button>
        </div>
      </header>

      <Show when={merged()}>
        {(done) => (
          <div class="wt-merged" role="status">
            <span>{mergedText(done())} Nothing was pushed.</span>
            <button type="button" class="wt-button" disabled={undoing()} onClick={() => void undoMerge()}>
              Undo
            </button>
          </div>
        )}
      </Show>
      <Show when={error() || trees.error}>
        <p class="wt-error" role="alert">
          {error() || `Couldn't read the worktrees: ${String(trees.error)}`}
        </p>
      </Show>

      <div class="wt-table" role="table" aria-label="Worktrees">
        <div class="wt-row wt-labels" role="row">
          <span role="columnheader" />
          <span role="columnheader">Branch</span>
          <span role="columnheader">Session</span>
          <span role="columnheader">Changes</span>
          <span role="columnheader">Compared to {mainBranch()}</span>
          <span role="columnheader">Port</span>
          <span role="columnheader">Size</span>
          <span role="columnheader">Last active</span>
          <span role="columnheader" />
        </div>
        <For each={list()}>
          {(tree) => {
            const session = () => sessionOf(tree);
            const state = () => {
              const found = session();
              if (!found) return "none";
              if (runs.needsYou(found.id)) return "needs";
              if (runs.running(found.id)) return "running";
              return found.outcome === "failed" ? "failed" : "idle";
            };
            return (
              <div
                class="wt-row"
                classList={{ open: menu()?.tree === tree, clickable: !!session() }}
                role="row"
                tabindex={session() ? 0 : undefined}
                onClick={(event) => {
                  if (!(event.target as HTMLElement).closest("button")) openSession(tree);
                }}
                onKeyDown={(event) => {
                  if (event.key === "Enter" && event.target === event.currentTarget) openSession(tree);
                }}
              >
                <span role="cell" class="wt-glyph" aria-hidden="true">
                  <Switch>
                    <Match when={state() === "running"}>
                      <Spinner />
                    </Match>
                    <Match when={state() === "needs"}>
                      <span class="wt-dot" />
                    </Match>
                    <Match when={state() === "failed"}>
                      <span class="wt-diamond" />
                    </Match>
                  </Switch>
                </span>
                <span role="cell" class="wt-branch">
                  <b data-tip-cut data-tip={tree.path}>
                    {branchName(tree)}
                  </b>
                  <small>
                    {tree.main ? "Main checkout · yours" : (session()?.title ?? "No session")}
                    {tree.locked ? " · Kept" : ""}
                  </small>
                </span>
                <span role="cell" classList={{ muted: state() === "none" || state() === "idle" }} data-state={state()}>
                  {
                    { none: "No session", needs: "Needs you", running: "Running", failed: "Failed", idle: "Idle" }[
                      state()
                    ]
                  }
                </span>
                <span role="cell">
                  <Show
                    when={!tree.main && (tree.added || tree.removed)}
                    fallback={
                      <span classList={{ muted: !tree.changed }}>
                        {tree.missing ? "—" : tree.changed ? `${tree.changed} changed` : "No changes"}
                      </span>
                    }
                  >
                    <span class="wt-added">+{tree.added}</span>
                    <span class="wt-removed">−{tree.removed}</span>
                  </Show>
                </span>
                <span role="cell" classList={{ muted: tree.main || tree.missing }}>
                  {comparedText(tree)}
                </span>
                <span role="cell" classList={{ muted: !portOf(tree), "wt-port": !!portOf(tree) }}>
                  {portOf(tree) ?? "—"}
                </span>
                <span role="cell" class="muted">
                  {tree.missing ? "—" : tree.path in sizes ? formatSize(sizes[tree.path]) : "…"}
                </span>
                <span role="cell" class="muted">
                  {session() ? timeAgo(session()!.updatedAt, now()) : "—"}
                </span>
                <span role="cell">
                  <button
                    type="button"
                    class="wt-more"
                    aria-label={`Actions for ${branchName(tree)}`}
                    aria-haspopup="menu"
                    aria-expanded={menu()?.tree === tree}
                    onClick={(event) => openMenu(tree, event.currentTarget)}
                  >
                    <svg viewBox="0 0 16 16" aria-hidden="true">
                      <circle cx="3.5" cy="8" r="1.1" />
                      <circle cx="8" cy="8" r="1.1" />
                      <circle cx="12.5" cy="8" r="1.1" />
                    </svg>
                  </button>
                </span>
              </div>
            );
          }}
        </For>
      </div>

      <div class="wt-boxes">
        <section class="wt-box">
          <div class="wt-box-head">
            <h3>Setup script</h3>
            <button type="button" class="wt-button quiet" onClick={editScript}>
              {script.latest == null ? "Add" : "Edit"}
            </button>
          </div>
          <p>Runs in every new worktree, before the agent starts. Your .env files are copied first.</p>
          <pre class="wt-script">
            <span class="muted"># {SETUP_SCRIPT}</span>
            {"\n"}
            <Show when={script.latest?.trim()} fallback={<span class="muted">Nothing yet</span>}>
              {(text) => text()}
            </Show>
          </pre>
        </section>
        <section class="wt-box">
          <h3>Ports</h3>
          <p>Each worktree gets the next free one as PORT.</p>
          <div class="wt-value">
            <Show when={ports()} fallback="—">
              {(range) => (
                <>
                  {range().first} – {range().last}
                  <span class="wt-in-use">{range().inUse} in use</span>
                </>
              )}
            </Show>
          </div>
        </section>
        <section class="wt-box">
          <h3>Location</h3>
          <p>Next to your project, never inside it.</p>
          <div class="wt-value" data-tip-cut>
            {location()}
          </div>
        </section>
      </div>

      <Show when={merging()}>
        {(tree) => (
          <MergeDialog
            path={tree().path}
            onClose={() => setMerging(undefined)}
            onMerged={(result) => {
              setMerging(undefined);
              setError("");
              setMerged(result);
              void refetch();
            }}
          />
        )}
      </Show>
      <Show when={menu()}>
        {(open) => (
          <SessionMenu
            label={`Actions for ${branchName(open().tree)}`}
            at={open().at}
            trigger={open().trigger}
            actions={actions(open().tree)}
            onClose={(refocus) => {
              const trigger = open().trigger;
              setMenu(undefined);
              if (refocus) trigger.focus();
            }}
          />
        )}
      </Show>
    </div>
  );
}
