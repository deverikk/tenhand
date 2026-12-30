import { nextTime, repeat } from "./cron";
import type { ChannelEvent } from "./feature";
import type { PermissionMode, SDKMessage } from "./protocol";

/** When a session asked to be woken, and what it is told then. */
export interface Wakeup {
  id: string;
  at: number;
  prompt: string;
  reason: string;
  /** Set for a job that comes back at fixed times. */
  cron: string | null;
  /** When such a job ends by itself. */
  ends: number | null;
  /** How the session asked for permission, which it goes on with. */
  mode: PermissionMode | null;
  /** Why the session couldn't be woken. */
  problem: string | null;
}

export interface SleepingSession {
  sessionId: string;
  wakeups: Wakeup[];
}

export interface WakeupHost {
  now(): number;
  get(sessionId: string): readonly Wakeup[];
  set(sessionId: string, wakeups: Wakeup[]): void;
  /** Working, or about to go on by itself. */
  busy(sessionId: string): boolean;
  mode(sessionId: string): PermissionMode | null;
  wake(sessionId: string, wakeup: Wakeup): Promise<void>;
  failed(sessionId: string, problem: string): void;
}

const NEXT_PASS = "next";
// The clock of Claude Code can be a little ahead.
const EARLY = 2_000;

const TOOLS = new Set(["ScheduleWakeup", "CronCreate", "CronDelete"]);

interface Asked {
  sessionId: string;
  name: string;
  input: Record<string, unknown>;
}

/** What a live run is about to do, to tell a turn Claude Code starts by itself from one it was asked for. */
interface Live {
  /** Why the next turn starts, when it isn't a wake-up. */
  asked: boolean;
}

export const soonest = (wakeups: readonly Wakeup[]): Wakeup | null =>
  wakeups.reduce<Wakeup | null>((first, one) => (!first || one.at < first.at ? one : first), null);

// Claude Code only knows these words inside the process that set them.
const outside = (prompt: string) =>
  prompt === "<<autonomous-loop-dynamic>>"
    ? "/loop"
    : prompt === "<<autonomous-loop>>"
      ? "It's time for the next pass of your loop. See whether there is something to do, and do it."
      : prompt;

const text = (value: unknown) => (typeof value === "string" ? value : "");
const time = (value: unknown) => (typeof value === "number" && value > 0 ? value : null);

/** Remembers when sessions want to be woken, and wakes those whose process has ended by then. */
export function createWakeups(host: WakeupHost) {
  const asked = new Map<string, Asked>();
  const live = new Map<string, Live>();
  const waking = new Set<string>();

  const put = (sessionId: string, wakeup: Wakeup) =>
    host.set(sessionId, [...host.get(sessionId).filter(({ id }) => id !== wakeup.id), wakeup]);
  const drop = (sessionId: string, id: string) => {
    const left = host.get(sessionId).filter((one) => one.id !== id);
    if (left.length !== host.get(sessionId).length) host.set(sessionId, left);
  };

  /** Takes a wake-up off, or moves it to its next time. */
  const spend = (sessionId: string, wakeup: Wakeup) => {
    const at = wakeup.cron === null ? null : repeat(wakeup.cron, wakeup.at, host.now());
    if (at === null || (wakeup.ends !== null && at > wakeup.ends)) drop(sessionId, wakeup.id);
    else put(sessionId, { ...wakeup, at, problem: null });
  };

  const answered = ({ sessionId, name, input }: Asked, result: Record<string, unknown>) => {
    const mode = host.mode(sessionId);
    if (name === "ScheduleWakeup") {
      const at = time(result.scheduledFor);
      if (result.stopped === true) drop(sessionId, NEXT_PASS);
      else if (at) {
        const [prompt, reason] = [outside(text(input.prompt)), text(input.reason)];
        if (prompt) put(sessionId, { id: NEXT_PASS, at, prompt, reason, cron: null, ends: null, mode, problem: null });
      }
    } else if (name === "CronDelete") drop(sessionId, text(input.id));
    else {
      const [id, schedule, prompt] = [text(result.id), text(input.cron), outside(text(input.prompt))];
      const at = time(result.nextFireAt) ?? nextTime(schedule, host.now());
      if (!id || !prompt || at === null) return;
      const cron = input.recurring === false ? null : schedule;
      const lasts = time(result.maxAgeMs);
      const ends = cron && lasts ? host.now() + lasts : null;
      put(sessionId, { id, at, prompt, reason: text(result.humanSchedule), cron, ends, mode, problem: null });
    }
  };

  const follow = (sessionId: string, message: SDKMessage) => {
    if (message.type === "assistant" && !message.parent_tool_use_id) {
      for (const block of message.message.content) {
        if (block.type !== "tool_use" || !TOOLS.has(block.name)) continue;
        asked.set(block.id, { sessionId, name: block.name, input: block.input as Record<string, unknown> });
      }
    } else if (message.type === "user" && !message.parent_tool_use_id && Array.isArray(message.message.content)) {
      for (const block of message.message.content) {
        if (block.type !== "tool_result") continue;
        const ask = asked.get(block.tool_use_id);
        asked.delete(block.tool_use_id);
        const result = message.tool_use_result;
        if (ask && !block.is_error && result && typeof result === "object") {
          answered(ask, result as Record<string, unknown>);
        }
      }
    } else if (message.type === "system") {
      const run = live.get(sessionId);
      if (message.subtype === "task_notification" && run) run.asked = true;
      if (message.subtype !== "init" || !run) return;
      if (run.asked) run.asked = false;
      else for (const due of dueIn(sessionId)) spend(sessionId, due);
    }
  };

  const dueIn = (sessionId: string) => host.get(sessionId).filter(({ at }) => at <= host.now() + EARLY);

  async function wake(sessionId: string, wakeup: Wakeup) {
    if (waking.has(sessionId)) return;
    waking.add(sessionId);
    // The session may have stopped its loop or set another time meanwhile.
    const unchanged = () => host.get(sessionId).some(({ id, at }) => id === wakeup.id && at === wakeup.at);
    try {
      await host.wake(sessionId, wakeup);
      // Only now, so the session never looks finished in between.
      if (unchanged()) spend(sessionId, wakeup);
    } catch (error) {
      if (host.busy(sessionId) || !unchanged()) return;
      const problem = error instanceof Error ? error.message : String(error);
      put(sessionId, { ...wakeup, problem });
      host.failed(sessionId, problem);
    } finally {
      waking.delete(sessionId);
    }
  }

  return {
    handle(event: ChannelEvent) {
      if (event.type === "session.started") live.set(event.payload.sessionId, { asked: true });
      else if (event.type === "session.message") follow(event.payload.sessionId, event.payload.message);
      else if (event.type === "session.messagesRead" && event.payload.ownTurn) {
        const run = live.get(event.payload.sessionId);
        if (run) run.asked = true;
      } else if (event.type === "session.ended") {
        live.delete(event.payload.sessionId);
        for (const [id, { sessionId }] of asked) if (sessionId === event.payload.sessionId) asked.delete(id);
      } else if (event.type === "sidecar.exited") {
        live.clear();
        asked.clear();
      }
    },
    /** Wakes every session whose time has come. One that was missed several times wakes once. */
    look(sessionIds: readonly string[]) {
      const now = host.now();
      return Promise.all(
        sessionIds.map((sessionId) => {
          const next = soonest(host.get(sessionId).filter(({ problem }) => !problem));
          if (next && next.at <= now && !host.busy(sessionId)) return wake(sessionId, next);
        }),
      );
    },
    async wakeNow(sessionId: string) {
      const next = soonest(host.get(sessionId));
      if (next && !host.busy(sessionId)) await wake(sessionId, next);
    },
    stop: (sessionId: string) => host.set(sessionId, []),
  };
}
