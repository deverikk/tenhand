import { invoke } from "@tauri-apps/api/core";
import { createRoot, createSignal } from "solid-js";
import { executeCommand } from "../../core";
import { turnsToExport } from "./exporting";
import type { GitStatus } from "./feature";
import type { SearchHit, SessionSummary } from "./history";
import { createLinkedSessions, type Found, type Link, type NewLink } from "./linkedSessions";
import { queues } from "./messageQueue";
import { mirrored } from "./mirror";
import { sessionPhase, type SessionPhase } from "./phase";
import { projectSettings } from "./projectSettings";
import type { SessionsReply, SessionsRequest } from "./protocol";
import { isPaused, runs } from "./runs";
import { sessionSettings } from "./sessionSettings";
import type { StartInFolder, StartInWorktree } from "./startInWorktree";
import { tellSession } from "./tellSession";
import { sleeping } from "./wakeupStore";
import type { Branches } from "./worktrees";

const LOOK_EVERY = 2_000;

const [links, setLinks] = createRoot(() => createSignal<readonly Link[]>([]));
const read = async () => void setLinks(await invoke<Link[]>("linked_sessions"));

interface Room {
  hasRoom(starting: number): boolean;
  planHeld(): boolean;
}
let room: Room = { hasRoom: () => true, planHeld: () => false };
/** Asked before a session that another one started may begin, as the board counts how many work. */
export const shareRoom = (own: Room) => void (room = own);

const phaseOf = (id: string): SessionPhase | null => {
  const phase = sessionPhase(runs.get(id));
  return phase?.kind === "done" && sleeping(id) ? { kind: "running", sleeping: true } : phase;
};

const plainSnippet = (hit: SearchHit): Found => ({
  id: hit.id,
  title: hit.title.replace(/[\u0002\u0003]/g, ""),
  snippet: hit.snippet.replace(/[\u0002\u0003]/g, "").replace(/\s+/g, " "),
});

async function startLinked({ sessionId, title, prompt, branch, mode }: Link, folder: string) {
  const chosen = { sessionId, repo: folder, prompt, permissionMode: mode };
  if (branch === null) await executeCommand("session.startInFolder", chosen satisfies StartInFolder);
  else {
    const [branches, script] = await Promise.all([
      executeCommand<Branches>("project.listBranches", { repo: folder }),
      executeCommand<string | null>("project.readSetupScript", { repo: folder }).catch(() => null),
    ]);
    await executeCommand("session.startInWorktree", {
      ...chosen,
      branch,
      startFrom: branches.current ?? "HEAD",
      runSetupScript: !!script,
    } satisfies StartInWorktree);
  }
  await executeCommand("session.rename", { sessionId, title }).catch(() => {});
}

const linked = createLinkedSessions({
  now: Date.now,
  newId: () => crypto.randomUUID(),
  links,
  async save(starter, sessions: NewLink[]) {
    await invoke("link_sessions", { starter, sessions });
    await read();
  },
  async update(sessionId, changes) {
    await invoke("update_link", { sessionId, ...changes });
    await read();
  },
  async unlink(sessionIds) {
    await invoke("unlink_sessions", { sessionIds });
    await read();
  },
  sessions: () => invoke<SessionSummary[]>("list_sessions"),
  phase: phaseOf,
  mode: (id) => runs.get(id)?.mode ?? null,
  async defaultMode(folder) {
    await projectSettings.load(folder);
    return projectSettings.of(folder).permissionMode;
  },
  turns: turnsToExport,
  shown: (id) => runs.get(id)?.turns ?? [],
  search: async (query, folder) => (await invoke<SearchHit[]>("search_sessions", { query, folder })).map(plainSnippet),
  async branches(folder) {
    const status = await executeCommand<GitStatus | null>("project.gitStatus", { path: folder });
    if (!status?.commit) return null;
    return (await executeCommand<Branches>("project.listBranches", { repo: folder })).all;
  },
  start: startLinked,
  hasRoom: (starting) => room.hasRoom(starting),
  planHeld: () => room.planHeld(),
  busy: (id) => {
    const run = runs.get(id);
    return runs.running(id) || isPaused(run) || !!run?.limited || sessionSettings.atLimit(id);
  },
  waits: (id) => queues.messages(id).some(({ unsent }) => !unsent),
  tell: tellSession,
  queue: (id, text) => void queues.add(id, text),
});

const { userWrote } = mirrored("linked", { userWrote: linked.userWrote }, ["userWrote"]);
export { userWrote };

export async function answerSessions(request: SessionsRequest) {
  const reply: SessionsReply = await linked.answer(request);
  await invoke("respond_sessions", { requestId: request.requestId, ...reply }).catch((error) =>
    console.error("[sessions] could not answer Claude", error),
  );
}

export const waitingFor = (starter: string) => links().filter((link) => link.waiting && link.starter === starter);
export const dropWaiting = linked.dropWaiting;

/** Its starter gets a note when it ends, so the user needn't hear of it too. */
export const reportsBack = (sessionId: string) =>
  links().some(
    (link) => link.sessionId === sessionId && link.owed && !link.waiting && phaseOf(link.starter)?.kind !== "stopped",
  );

export const readLinks = () => read().catch((error: unknown) => console.error("[sessions]", error));

/** Starts what waits and passes on how started sessions went, also after Tenhand was closed. */
export function followLinked() {
  let timer: ReturnType<typeof setInterval> | undefined;
  let ended = false;
  void readLinks().then(() => {
    if (!ended) timer = setInterval(() => void linked.look().catch(console.error), LOOK_EVERY);
  });
  return () => {
    ended = true;
    clearInterval(timer);
  };
}
