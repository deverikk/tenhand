import { invoke } from "@tauri-apps/api/core";
import { createMemo, createRoot, createSignal } from "solid-js";
import { events, executeCommand } from "../../core";
import {
  branchFromMessage,
  currentProject,
  projectFor,
  sessionAsks,
  sessionCost,
  sessionPhaseOf,
  sessionSleeping,
  tellSession,
  type Branches,
  type EffortLevel,
  type StartInFolder,
  type StartInWorktree,
} from "../session";
import { nearLimits } from "../usage/limits";
import { plan } from "../usage";
import { createEngine, folderKey, loopKey, type LoopHost, type Report, type Waiting } from "./engine";
import {
  MOST_STRIKES,
  needsYou,
  PLAN_SHARE,
  stateOf,
  type Change,
  type Listed,
  type Loop,
  type OpenPass,
  type Pass,
} from "./loops";

const CHECK_EVERY = 5_000;

type OpenedSession = { worktreeGone: boolean; costUsd: number; options: { limit: number | null } };

function planUntil(): number | null {
  const near = nearLimits(plan.usage(), Date.now(), PLAN_SHARE);
  const resets = near.map(({ resetsAt }) => (resetsAt ? Date.parse(resetsAt) : 0)).filter((time) => time > 0);
  return resets.length ? Math.max(...resets) : null;
}

function post(folder: string, name: string, title: string, body: string) {
  const open = { command: "loops.open", args: { folder, name } };
  events.emit("notifications.post", {
    sessionId: null,
    kind: "failed",
    title,
    body,
    urgent: true,
    open,
    actions: [{ label: "Open", ...open }],
  });
}

async function startSession(folder: string, loop: Listed, sessionId: string, title: string, prompt: string) {
  const chosen = {
    sessionId,
    repo: folder,
    prompt,
    permissionMode: loop.permissionMode,
    model: loop.model,
    effort: loop.effort as EffortLevel | undefined,
  };
  if (loop.worktree) {
    const [branches, script] = await Promise.all([
      executeCommand<Branches>("project.listBranches", { repo: folder }),
      executeCommand<string | null>("project.readSetupScript", { repo: folder }).catch(() => null),
    ]);
    await executeCommand("session.startInWorktree", {
      ...chosen,
      branch: branchFromMessage(title) || "chore/loop",
      startFrom: branches.current ?? "HEAD",
      runSetupScript: !!script,
    } satisfies StartInWorktree);
  } else await executeCommand("session.startInFolder", chosen satisfies StartInFolder);
  await executeCommand("session.rename", { sessionId, title }).catch(() => {});
}

export const loops = createRoot(() => {
  const [byFolder, setByFolder] = createSignal<Record<string, Listed[]>>({});
  const [failure, setFailure] = createSignal("");
  const [open, setOpen] = createSignal<OpenPass[]>([]);
  const [checking, setChecking] = createSignal<ReadonlySet<string>>(new Set());
  const [waiting, setWaiting] = createSignal<Record<string, Waiting[]>>({});
  const [version, setVersion] = createSignal(0);
  const [now, setNow] = createSignal(Date.now());
  const [chosen, setChosen] = createSignal("");

  const project = () => projectFor(currentProject.folder()).path ?? "";
  const read = async (folder: string) => {
    const found = await invoke<Listed[]>("loops", { folder });
    const key = folderKey(folder);
    if (JSON.stringify(byFolder()[key]) !== JSON.stringify(found)) setByFolder((all) => ({ ...all, [key]: found }));
    return found;
  };

  const host: LoopHost = {
    now: Date.now,
    projects: () => invoke<string[]>("loop_projects"),
    loops: read,
    check: (folder, name) => invoke("check_loop", { folder, name }),
    passes: (folder, name) => invoke<Pass[]>("loop_passes", { folder, name }),
    openPasses: () => invoke<OpenPass[]>("open_loop_passes"),
    startPass: (folder, name, item, title, sessionId) =>
      invoke<number>("start_loop_pass", { folder, name, itemId: item?.id ?? null, title, sessionId }),
    finishPass: (id, outcome, summary, costUsd) => invoke("finish_loop_pass", { id, outcome, summary, costUsd }),
    foundNothing: (folder, name) => invoke("note_idle_check", { folder, name }),
    save: (folder, name, progress) => invoke("save_loop_state", { folder, name, ...progress }),
    saveNotes: (folder, name, notes) => invoke("save_loop_notes", { folder, name, notes }),
    addChanges: (folder, name, sessionId, changes) => invoke("add_loop_changes", { folder, name, sessionId, changes }),
    start: startSession,
    tell: (sessionId, prompt) => tellSession(sessionId, prompt),
    async costIfUsable(sessionId) {
      const session = await executeCommand<OpenedSession>("session.open", { sessionId }).catch(() => null);
      const { limit = null } = session?.options ?? {};
      if (!session || session.worktreeGone || (limit !== null && session.costUsd >= limit)) return null;
      return session.costUsd;
    },
    phase: sessionPhaseOf,
    sleeping: sessionSleeping,
    cost: (sessionId) => sessionCost(sessionId) ?? 0,
    planUntil,
    stuck: (folder, { name }, note) => post(folder, name, `“${name}” stopped after ${MOST_STRIKES} failures`, note),
    ranOut: (folder, { name }, need) => post(folder, name, `${need} ended`, `“${name}” waits until it's renewed`),
    changed(folder) {
      setVersion((count) => count + 1);
      void read(folder).catch(() => {});
    },
    live: {
      open(passes) {
        setOpen(passes);
        setVersion((count) => count + 1);
      },
      checking: (key, on) =>
        setChecking((all) => new Set(on ? [...all, key] : [...all].filter((other) => other !== key))),
      waiting: (key, items) => setWaiting((all) => ({ ...all, [key]: items })),
    },
  };
  const engine = createEngine(host);

  const openOf = (folder: string, name: string) =>
    open().filter((pass) => loopKey(pass.folder, pass.loop) === loopKey(folder, name));
  const state = (folder: string, loop: Listed) =>
    stateOf(loop, {
      now: now(),
      open: openOf(folder, loop.name),
      checking: checking().has(loopKey(folder, loop.name)),
      asks: sessionAsks,
      planUntil: planUntil(),
    });
  const asking = createMemo(() =>
    Object.entries(byFolder()).flatMap(([folder, all]) =>
      all.filter((loop) => needsYou(state(folder, loop), loop)).map((loop) => ({ folder, loop })),
    ),
  );

  const refresh = () => {
    const folder = project();
    if (!folder) return Promise.resolve();
    return read(folder).then(
      () => void setFailure(""),
      (error) => void setFailure(String(error)),
    );
  };
  const then = async (work: Promise<unknown>) => {
    await work;
    await refresh();
    setVersion((count) => count + 1);
    void engine.look();
  };

  return {
    project,
    now,
    version,
    failure,
    refresh,
    chosen,
    choose: setChosen,
    here: () => byFolder()[folderKey(project())],
    everywhere: () => Object.values(byFolder()).flat(),
    asking,
    state,
    openOf: (name: string) => openOf(project(), name),
    waiting: (name: string) => waiting()[loopKey(project(), name)] ?? [],
    passes: (name: string) => host.passes(project(), name),
    changes: (name: string) => invoke<Change[]>("loop_changes", { folder: project(), name }),
    inLoop: engine.inLoop,
    report: (sessionId: string, report: Report) => engine.report(sessionId, report),
    checkNow: (name: string) => engine.checkNow(project(), name),
    async save(was: string | null, edited: Loop, renew: string[]) {
      const folder = project();
      await invoke("save_loop", { folder, was, edited });
      const { name } = edited;
      for (const need of renew) await invoke("renew_loop_need", { folder, name, need });
      if (was === null) await invoke("set_loop_on", { folder, name, on: true });
      setChosen(name.trim());
      await then(Promise.resolve());
    },
    turn: (name: string, on: boolean) => then(invoke("set_loop_on", { folder: project(), name, on })),
    allow: (loop: Loop) =>
      then(
        invoke("allow_loop", { folder: project(), shown: loop }).then(() =>
          invoke("set_loop_on", { folder: project(), name: loop.name, on: true }),
        ),
      ),
    renew: (name: string, need: string) => then(invoke("renew_loop_need", { folder: project(), name, need })),
    remove: (name: string) => then(invoke("remove_loop", { folder: project(), name })),
    run() {
      let ended = false;
      let timer: ReturnType<typeof setTimeout> | undefined;
      const tick = async () => {
        setNow(Date.now());
        await engine.look().catch((error: unknown) => console.error("[loops]", error));
        if (!ended) timer = setTimeout(tick, CHECK_EVERY);
      };
      timer = setTimeout(tick, CHECK_EVERY);
      return () => {
        ended = true;
        clearTimeout(timer);
      };
    },
  };
});
