import { timeAgo, type SessionSummary } from "./history";
import { cut, fromOthers, inSession, lastMessages, lastReply, MOST_IN_REPLY, USUAL_MESSAGES } from "./linkedReading";
import { messageText, notesText, titleLine, type LinkedNote, type NoteState } from "./linkedText";
import type { Turn } from "./messages";
import { isSessionMode } from "./modes";
import type { SessionPhase } from "./phase";
import { projectKey } from "./projects";
import type { NewSession, SessionMode, SessionsReply, SessionsRequest } from "./protocol";
import { branchFromMessage } from "./worktrees";

export interface Link {
  sessionId: string;
  /** The session that started it. */
  starter: string;
  title: string;
  prompt: string;
  /** The branch its worktree gets; null works in the project's own folder. */
  branch: string | null;
  mode: SessionMode;
  waiting: boolean;
  /** Its starter gets a note once it is done with what was asked. */
  owed: boolean;
}

export type NewLink = Omit<Link, "starter" | "waiting" | "owed">;

export interface Found {
  id: string;
  title: string;
  snippet: string;
}

export interface LinkHost {
  now(): number;
  newId(): string;
  links(): readonly Link[];
  save(starter: string, sessions: NewLink[]): Promise<void>;
  update(sessionId: string, changes: Partial<Pick<Link, "waiting" | "owed">>): Promise<void>;
  /** Forgets the ones that never became a session. */
  unlink(sessionIds: string[]): Promise<void>;
  sessions(): Promise<SessionSummary[]>;
  phase(sessionId: string): SessionPhase | null;
  mode(sessionId: string): string | null;
  defaultMode(folder: string): Promise<SessionMode | null>;
  turns(sessionId: string): Promise<Turn[]>;
  /** The turns already read, without opening the session. */
  shown(sessionId: string): readonly Turn[];
  search(text: string, folder: string): Promise<Found[]>;
  /** The names of the project's branches, or null when it can't have worktrees. */
  branches(folder: string): Promise<string[] | null>;
  start(link: Link, folder: string): Promise<void>;
  /** Whether one more may work, next to this many that are about to. */
  hasRoom(starting: number): boolean;
  /** The plan's limit is reached, so nothing new should begin. */
  planHeld(): boolean;
  /** Working, or held up by a limit, so a message has to wait in line. */
  busy(sessionId: string): boolean;
  waits(sessionId: string): boolean;
  tell(sessionId: string, text: string, mode: SessionMode | null): Promise<void>;
  queue(sessionId: string, text: string): void;
}

const MOST_AT_ONCE = 8;
const MOST_IN_A_ROW = 20;
const JOIN_FOR = 4_000;
const NOTHING_SAVED = "Tenhand was closed while it was being set up.";

// From what asks for most to what goes ahead by itself.
const MODES: SessionMode[] = ["plan", "default", "acceptEdits", "auto"];

/** The project's mode, but never one that lets more through than the starter's own. */
export function childMode(project: SessionMode | null, starter: string | null): SessionMode {
  const wanted = project ?? "default";
  const most = starter === "bypassPermissions" ? "auto" : isSessionMode(starter) ? starter : "default";
  return MODES[Math.min(MODES.indexOf(wanted), MODES.indexOf(most))];
}

type State = "working" | "asks" | "failed" | "limit" | "sleeping" | "done" | "stopped";

const STATE_WORDS: Record<State, string> = {
  working: "working",
  asks: "needs the user",
  failed: "failed",
  limit: "stopped at its spending limit",
  sleeping: "sleeping",
  done: "done",
  stopped: "stopped by the user",
};

export function stateOf(phase: SessionPhase | null, saved?: SessionSummary): State {
  switch (phase?.kind) {
    case "starting":
      return "working";
    case "running":
      return phase.sleeping ? "sleeping" : "working";
    case "permission":
    case "question":
    case "plan":
    case "setup-failed":
      return "asks";
    case undefined:
      if (saved?.limitReached) return "limit";
      return saved?.outcome === "failed" || saved?.outcome === "stopped" ? saved.outcome : "done";
    default:
      return phase!.kind;
  }
}

const list = (titles: string[]) => titles.map((title) => `“${title}”`).join(", ");
const refuse = (error: string): SessionsReply => ({ error });
const problem = (error: unknown) => (error instanceof Error ? error.message : String(error));

function freeName(wanted: string, taken: Set<string>): string {
  let name = wanted;
  for (let count = 2; taken.has(name.toLowerCase()); count++) name = `${wanted}-${count}`;
  taken.add(name.toLowerCase());
  return name;
}

/** Sessions that know of each other: they start others, write to them and hear how they went. */
export function createLinkedSessions(host: LinkHost) {
  const starting = new Set<string>();
  const pending = new Map<string, { since: number; notes: Map<string, LinkedNote> }>();
  const askedFor = new Set<string>();
  const inARow = new Map<string, number>();

  const linkOf = (id: string) => host.links().find((link) => link.sessionId === id);
  const pair = (a: string, b: string) => [a, b].sort().join(" ");

  /** The session that asks, and the others of its project. */
  async function around(sessionId: string) {
    const all = await host.sessions();
    const own = all.find(({ id }) => id === sessionId);
    const key = projectKey(own?.folder ?? null);
    if (!own?.folder || !key) return null;
    const others = all.filter((one) => one.id !== sessionId && !one.archivedAt && projectKey(one.folder) === key);
    return { own, folder: own.folder, others };
  }

  async function listed(sessionId: string): Promise<SessionsReply> {
    const project = await around(sessionId);
    if (!project) return refuse("This session isn't in a project.");
    const mine = (id: string) => linkOf(id)?.starter === sessionId;
    const lines = project.others.map((one) =>
      [
        `- “${titleLine(one.title ?? "")}” (${one.id}): ${STATE_WORDS[stateOf(host.phase(one.id), one)]}`,
        one.branch && `branch ${one.branch}`,
        timeAgo(one.updatedAt, host.now()).toLowerCase(),
        mine(one.id) && "started by this session",
      ]
        .filter(Boolean)
        .join(" · "),
    );
    const known = new Set(project.others.map(({ id }) => id));
    const coming = host
      .links()
      .filter((link) => mine(link.sessionId) && !known.has(link.sessionId) && (link.waiting || link.owed))
      .map(
        ({ title, sessionId, waiting }) =>
          `- “${titleLine(title)}” (${sessionId}): ${waiting ? "waits to start" : "being set up"} · started by this session`,
      );
    return { text: [...lines, ...coming].join("\n") || "This project has no other sessions." };
  }

  async function read(request: SessionsRequest): Promise<SessionsReply> {
    const project = await around(request.sessionId);
    if (!project) return refuse("This session isn't in a project.");
    const { search, session } = request;
    if (search?.trim()) {
      const known = new Map(project.others.map((one) => [one.id, one]));
      const hits = (await host.search(search, project.folder)).filter(
        ({ id }) => known.has(id) && (!session || id === session),
      );
      if (!hits.length) return { text: `No other session of this project says “${search}”.` };
      const lines = hits.map(({ id, title, snippet }) => `- “${titleLine(title)}” (${id}): ${snippet}`);
      return { text: fromOthers(`Found in ${hits.length} of this project's sessions.`, lines.join("\n")) };
    }
    if (!session) return refuse("Give a session's id, or some text to search for.");
    const target = project.others.find(({ id }) => id === session);
    if (!target) return refuse(notHere(request.sessionId, session));
    const turns = await host.turns(session);
    const said = lastMessages(turns, request.messages ?? USUAL_MESSAGES, target.worktree ?? target.folder ?? "");
    const state = STATE_WORDS[stateOf(host.phase(session), target)];
    return { text: fromOthers(inSession(target.title ?? "", state), said || "Nothing was said yet.") };
  }

  function notHere(asker: string, id: string) {
    if (id === asker) return "That is this session itself.";
    const link = linkOf(id);
    if (link?.starter === asker && link.waiting)
      return `“${link.title}” hasn't started yet; it waits for others to end.`;
    return "This project has no such session. See session_list for the ones there are.";
  }

  async function start(request: SessionsRequest): Promise<SessionsReply> {
    const { sessionId, allowed } = request;
    const sessions = (request.sessions ?? []).filter(({ title, prompt }) => title?.trim() && prompt?.trim());
    if (linkOf(sessionId)) return refuse("This session was started by another session, so it can't start others.");
    if (!sessions.length || sessions.length > MOST_AT_ONCE || sessions.length !== request.sessions?.length) {
      return refuse(`Give 1 to ${MOST_AT_ONCE} sessions, each with a title and a prompt.`);
    }
    const project = await around(sessionId);
    if (!project) return refuse("This session isn't in a project, so it can't start others.");
    const branches = await host.branches(project.folder);
    if (!allowed) {
      if (branches) return { ask: sessions.length === 1 ? "In its own worktree" : "Each in its own worktree" };
      return { ask: sessions.length === 1 ? "In the project's folder" : "In the project's folder, one after another" };
    }
    const mode = childMode(await host.defaultMode(project.folder), host.mode(sessionId));
    const waitingFor = host.links().flatMap(({ branch, waiting }) => (branch && waiting ? [branch] : []));
    const taken = new Set([...(branches ?? []), ...waitingFor].map((name) => name.toLowerCase()));
    const branchFor = ({ title, branch }: NewSession) =>
      branches ? freeName(branch?.trim() || branchFromMessage(title) || "feat/session", taken) : null;
    const added = sessions.map((session) => ({
      sessionId: host.newId(),
      title: titleLine(session.title),
      prompt: session.prompt.trim(),
      branch: branchFor(session),
      mode,
    }));
    await host.save(sessionId, added);
    await pump();
    const waits = added.filter((link) => linkOf(link.sessionId)?.waiting).map(({ title }) => title);
    return {
      text: [
        "The user said yes. These are on their way:",
        ...added.map(({ sessionId, title, branch }) =>
          [`- “${title}” (${sessionId})`, branch && `branch ${branch}`].filter(Boolean).join(" · "),
        ),
        ...(waits.length ? [`${list(waits)} will start as others end.`] : []),
        "You get a note when each is done, fails or needs the user. Don't wait for them: go on with your own work, or end your reply.",
      ].join("\n"),
    };
  }

  async function message(request: SessionsRequest): Promise<SessionsReply> {
    const { sessionId, session = "", text = "", allowed } = request;
    if (!text.trim()) return refuse("The message is empty.");
    const project = await around(sessionId);
    if (!project) return refuse("This session isn't in a project.");
    const target = project.others.find(({ id }) => id === session);
    if (!target) return refuse(notHere(sessionId, session));
    const title = titleLine(target.title ?? "");
    const both = pair(sessionId, session);
    if ((inARow.get(both) ?? 0) >= MOST_IN_A_ROW) {
      return refuse(
        `This session and “${title}” sent each other ${MOST_IN_A_ROW} messages without the user writing in either, so no more go out. Tell the user where things stand; you can go on once they write.`,
      );
    }
    const own = linkOf(session)?.starter === sessionId;
    const stopped = stateOf(host.phase(session), target) === "stopped";
    if ((!own || stopped) && !allowed) return { ask: title };
    inARow.set(both, (inARow.get(both) ?? 0) + 1);
    const sent = messageText({ id: sessionId, title: project.own.title ?? "" }, text);
    const at = await deliver(session, sent, linkOf(session)?.mode ?? null);
    if (own) {
      askedFor.delete(session);
      await host.update(session, { owed: true });
    }
    const note = own ? " You get a note when it is done." : "";
    return {
      text:
        at === "now" ? `Sent. “${title}” starts on it now.${note}` : `Sent. “${title}” reads it when it can.${note}`,
    };
  }

  async function deliver(id: string, text: string, mode: SessionMode | null): Promise<"now" | "queued"> {
    if (!host.busy(id)) {
      try {
        await host.tell(id, text, mode);
        return "now";
      } catch (error) {
        if (!host.busy(id)) throw error;
      }
    }
    host.queue(id, text);
    return "queued";
  }

  let pumping: Promise<unknown> = Promise.resolve();
  /** Starts what waits while there is room, the first in line first. */
  const pump = () => (pumping = pumping.then(startWaiting).catch((error) => console.error("[sessions]", error)));

  const inFolder = (link: Link) =>
    host
      .links()
      .some(
        (other) =>
          other.sessionId !== link.sessionId &&
          other.branch === null &&
          other.starter === link.starter &&
          !other.waiting &&
          (starting.has(other.sessionId) || ["working", "asks"].includes(liveState(other.sessionId) ?? "")),
      );

  const liveState = (id: string) => {
    const phase = host.phase(id);
    return phase && stateOf(phase);
  };

  async function startWaiting() {
    const waiting = host.links().filter((link) => link.waiting);
    if (!waiting.length) return;
    const sessions = await host.sessions();
    for (const link of waiting) {
      const notYetSeen = [...starting].filter((id) => !host.phase(id)).length;
      if (host.planHeld() || !host.hasRoom(notYetSeen)) return;
      if (link.branch === null && inFolder(link)) continue;
      const starter = sessions.find(({ id }) => id === link.starter);
      if (!starter?.folder || starter.archivedAt || !linkOf(link.sessionId)?.waiting) continue;
      await host.update(link.sessionId, { waiting: false });
      if (!linkOf(link.sessionId)) continue;
      starting.add(link.sessionId);
      void host
        .start(link, starter.folder)
        .catch((error) => note(link, "unstarted", problem(error)))
        .finally(() => starting.delete(link.sessionId));
    }
  }

  function note(link: Link, state: NoteState, text: string) {
    const waiting = pending.get(link.starter) ?? { since: host.now(), notes: new Map<string, LinkedNote>() };
    if (waiting.notes.get(link.sessionId)?.state === "unstarted") return;
    waiting.notes.set(link.sessionId, { id: link.sessionId, title: link.title, state, text: cut(text, MOST_IN_REPLY) });
    pending.set(link.starter, waiting);
  }

  /** Looks at how the started sessions are doing, for the notes their starters get. */
  async function watch(link: Link, saved?: SessionSummary) {
    const { sessionId } = link;
    const phase = host.phase(sessionId);
    if (link.waiting || !link.owed || starting.has(sessionId)) return;
    if (!phase && !saved?.outcome && !saved?.limitReached) return;
    const state = stateOf(phase, saved);
    if (state === "asks") {
      if (!askedFor.has(sessionId)) note(link, "asks", phase && "detail" in phase ? phase.detail : "");
      askedFor.add(sessionId);
      return;
    }
    if (state === "working" || state === "sleeping") return;
    askedFor.delete(sessionId);
    if (state === "stopped" || host.waits(sessionId)) return;
    const detail = phase?.kind === "failed" ? phase.detail : "";
    if (pending.get(link.starter)?.notes.get(sessionId)?.state === state) return;
    const turns = phase ? host.shown(sessionId) : await host.turns(sessionId).catch(() => []);
    note(link, state, [detail, lastReply(turns)].filter(Boolean).join("\n\n"));
  }

  const holds = ({ id, state }: LinkedNote) => {
    if (state === "unstarted") return true;
    const live = liveState(id);
    return live === null ? state !== "asks" : live === state;
  };

  async function sendNotes(starterId: string, sessions: SessionSummary[]) {
    const { notes } = pending.get(starterId)!;
    const starter = sessions.find(({ id }) => id === starterId);
    const settled = async () => {
      pending.delete(starterId);
      for (const { id, state } of notes.values()) {
        if (state === "unstarted" || state === "failed") await host.unlink([id]);
        if (state !== "asks") await host.update(id, { owed: false });
      }
    };
    if (!starter || starter.archivedAt) return settled();
    for (const each of [...notes.values()].filter((one) => !holds(one))) {
      notes.delete(each.id);
      if (each.state === "asks") askedFor.delete(each.id);
    }
    if (!notes.size) return void pending.delete(starterId);
    // One the user stopped stays stopped; it hears of this once they go on.
    if (stateOf(host.phase(starterId), starter) === "stopped") return;
    if (!host.busy(starterId) && host.planHeld()) return;
    const told = notesText([...notes.values()]);
    try {
      await deliver(starterId, told, null);
    } catch (error) {
      console.error("[sessions] could not tell a session how the ones it started went", error);
    }
    await settled();
  }

  function tellLost(sessions: SessionSummary[]) {
    const saved = new Set(sessions.map(({ id }) => id));
    for (const link of host.links()) {
      const lost = !link.waiting && link.owed && !saved.has(link.sessionId) && !host.phase(link.sessionId);
      if (lost && !starting.has(link.sessionId)) note(link, "unstarted", NOTHING_SAVED);
    }
  }

  let looked = false;
  let looking = false;
  async function look() {
    if (looking) return;
    looking = true;
    try {
      // Only a session from before Tenhand was closed is known by what was saved of it.
      const saved = looked ? [] : await host.sessions();
      if (!looked) tellLost(saved);
      looked = true;
      for (const link of host.links()) {
        await watch(
          link,
          saved.find(({ id }) => id === link.sessionId),
        );
      }
      const due = [...pending].filter(([, { since }]) => host.now() - since >= JOIN_FOR).map(([id]) => id);
      if (due.length) {
        const sessions = await host.sessions();
        for (const id of due) await sendNotes(id, sessions);
      }
      await pump();
    } finally {
      looking = false;
    }
  }

  return {
    async answer(request: SessionsRequest): Promise<SessionsReply> {
      try {
        const answers = { list: () => listed(request.sessionId), read, start, message };
        return await answers[request.action](request);
      } catch (error) {
        return refuse(problem(error));
      }
    },
    look,
    /** The user wrote in it, so sessions may write to it and from it again. */
    userWrote(sessionId: string) {
      for (const both of [...inARow.keys()]) if (both.split(" ").includes(sessionId)) inARow.delete(both);
    },
    async dropWaiting(starter: string) {
      const waiting = host.links().filter((link) => link.starter === starter && link.waiting);
      await host.unlink(waiting.map(({ sessionId }) => sessionId));
    },
  };
}
