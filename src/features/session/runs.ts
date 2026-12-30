import { createRoot } from "solid-js";
import { createStore, produce } from "solid-js/store";
import { applyToTasks, endTasks, type BackgroundTask } from "./backgroundTasks";
import type { Notice } from "./Banner";
import { mirrored } from "./mirror";
import type { ChannelEvent } from "./feature";
import { finishTurn, newTurn, readMidTurn, restartClock, type Turn, type TurnStatus } from "./messages";
import type {
  Attachment,
  EventPayloads,
  FastModeDisabledReason,
  FastModeState,
  HistoryMessage,
  PermissionMode,
  PermissionRequest,
  SDKMessage,
} from "./protocol";
import type { WorktreeSetup } from "./setup";
import { applyToTurns, commandOf, endSubagents, savedTurns, subagentsIn } from "./subagents";
import { nextUsage, tokensAfter, type SessionUsage } from "./usage";
import {
  cutOffFailure,
  failureOf,
  isApiError,
  refusedBy,
  retryWait,
  type Failure,
  type UsageWait,
  type Wait,
} from "./waits";

/** The part of a long chat that isn't loaded. */
export interface Earlier {
  /** Asks for the part before what is loaded. */
  cursor: string;
  /** How many of the first turns are only there in outline. */
  turns: number;
  cwd: string;
  /** What was said about background tasks that ended. */
  notices: HistoryMessage[];
  state: "idle" | "loading" | "failed";
}

export interface SessionRun {
  turns: Turn[];
  earlier: Earlier | null;
  hasHistory: boolean;
  tasks: BackgroundTask[];
  folder: string | null;
  workingIn: string;
  /** Set when Claude Code starts in another folder than the one it works in. */
  elsewhere: { start: string; work: string } | null;
  mode: PermissionMode | null;
  model: string | null;
  stopping: boolean;
  /** Claude has answered; only what it left in the background goes on. */
  replied: boolean;
  /** Why it is being stopped, when it wasn't the Stop button. */
  stopNote?: string;
  permissions: PermissionRequest[];
  answering: boolean;
  usage: SessionUsage | null;
  notice: Notice | null;
  setup: WorktreeSetup | null;
  wait: Wait | null;
  failure: Failure | null;
  retries: { count: number; since: number } | null;
  refused: UsageWait | null;
  hitLimit: boolean;
  /** Its spending limit cut the last reply off. */
  limited: boolean;
  /** What it has cost since its first message, in US dollars. */
  spent: number;
  /** Whether fast replies work, as Claude Code last said. */
  fast: { state: FastModeState; reason?: FastModeDisabledReason } | null;
  /** Tokens in the context window after Claude's latest message, until the session is read again. */
  filled: number | null;
  /** What the user may want to say next, as Claude Code guesses after a reply. */
  suggestion: string | null;
}

const emptyRun = (): SessionRun => ({
  turns: [],
  earlier: null,
  hasHistory: false,
  tasks: [],
  folder: null,
  workingIn: "",
  elsewhere: null,
  mode: null,
  model: null,
  stopping: false,
  replied: false,
  permissions: [],
  answering: false,
  usage: null,
  notice: null,
  setup: null,
  wait: null,
  failure: null,
  retries: null,
  refused: null,
  hitLimit: false,
  limited: false,
  spent: 0,
  fast: null,
  filled: null,
  suggestion: null,
});

/** Paused at a plan limit: nothing runs until it resets, but the turn isn't over. */
export const isPaused = (run: SessionRun | undefined) => run?.wait?.kind === "limit" && run.wait.ended;

const failure = (message: string): Notice => ({ source: "session", tone: "error", message });

export function createRuns() {
  const [all, setAll] = createStore<Record<string, SessionRun>>({});

  const change = (id: string, edit: (run: SessionRun) => void) =>
    setAll(
      produce((runs) => {
        if (!runs[id]) runs[id] = emptyRun();
        edit(runs[id]);
      }),
    );

  const settle = (run: SessionRun) => {
    run.wait = null;
    run.failure = null;
    run.retries = null;
    run.hitLimit = false;
    run.limited = false;
    run.suggestion = null;
  };

  const follow = (run: SessionRun, message: SDKMessage) => {
    if (message.type === "prompt_suggestion") {
      run.suggestion = message.suggestion.trim().replace(/\s+/g, " ") || null;
    } else if (message.type === "rate_limit_event") {
      run.refused = refusedBy(message.rate_limit_info);
    } else if (message.type === "system" && message.subtype === "api_retry") {
      const now = Date.now();
      run.retries = { count: message.attempt, since: run.retries?.since ?? now };
      run.wait = retryWait(message, now);
    } else if (message.type === "system" && message.subtype === "status") {
      if (message.status === "compacting") run.wait = { kind: "compacting", since: Date.now() };
      else if (message.status === null && run.wait?.kind === "compacting") run.wait = null;
    } else if (message.type === "assistant" && isApiError(message)) {
      run.failure = failureOf(message, run.retries?.count ?? 0, run.retries?.since ?? null, Date.now());
      run.hitLimit = message.error === "rate_limit";
    } else if (message.type === "assistant" || message.type === "stream_event") {
      settle(run);
    }
  };

  const finish = (run: SessionRun, status: Exclude<TurnStatus, "running">, detail?: string) => {
    if (status !== "failed") run.failure = null;
    if (status !== "done") run.suggestion = null;
    run.wait = null;
    run.stopping = false;
    run.permissions = [];
    run.answering = false;
    run.replied = false;
    endSubagents(run.turns, status);
    endTasks(run.tasks);
    const last = run.turns.at(-1);
    if (!last) return;
    finishTurn(last, status, detail);
    if (run.failure) last.detail = "";
  };

  const needsYou = (run: SessionRun | undefined) =>
    !!run && (run.permissions.length > 0 || run.limited || run.setup?.status === "failed");

  const isRunning = (id: string) => all[id]?.turns.at(-1)?.status === "running";

  /** Puts a part in the place of its outline. A window that shows the same session may have asked for it. */
  function addEarlier({ sessionId, before, messages, subagents, earlier }: EventPayloads["session.history"]) {
    if (!before || all[sessionId]?.earlier?.cursor !== before) return;
    change(sessionId, (run) => {
      const { turns: outlined, cwd, notices } = run.earlier!;
      const turns = savedTurns({ messages, subagents, notices }, cwd, null);
      const from = earlier ? Math.max(0, outlined - turns.length) : 0;
      turns.forEach((turn, index) => (turn.id = run.turns[from + index]?.id ?? turn.id));
      run.turns.splice(from, outlined - from, ...turns);
      run.earlier = earlier && from ? { ...run.earlier!, cursor: earlier.cursor, turns: from, state: "idle" } : null;
    });
  }

  function handle(event: ChannelEvent) {
    if (event.type === "sidecar.exited") {
      setAll(
        produce((runs) => {
          for (const run of Object.values(runs)) {
            if (isPaused(run)) continue;
            if (run.hasHistory && run.turns.at(-1)?.status === "running") run.failure = cutOffFailure("helper");
            finish(run, "failed", "The connection to Claude Code was lost");
          }
        }),
      );
    } else if (event.type === "error") {
      const { command, message } = event.payload;
      if (typeof command === "object" && command.type === "session.stopTask") {
        return change(command.sessionId, (run) => {
          const tool = subagentsIn(run.turns).find(({ agent }) => agent?.taskId === command.taskId);
          if (tool?.agent) tool.agent.stopping = false;
          const task = run.tasks.find(({ id }) => id === command.taskId);
          if (task) task.stopping = undefined;
          run.notice = failure(`Couldn't stop it: ${message}`);
        });
      }
      if (typeof command !== "object" || command.type !== "session.start" || !("sessionId" in command)) return;
      const text = message || "Claude Code could not start this reply.";
      change(command.sessionId, (run) => {
        finish(run, "failed", text);
        run.notice = failure(text);
      });
    } else if (event.type === "session.started") {
      const { sessionId, startFolder: start, workFolder: work } = event.payload;
      if (all[sessionId]) change(sessionId, (run) => (run.elsewhere = start && work ? { start, work } : null));
    } else if (event.type === "session.message") {
      const { sessionId, message } = event.payload;
      change(sessionId, (run) => {
        run.hasHistory = true;
        if ("parent_tool_use_id" in message && message.parent_tool_use_id) {
          return applyToTurns(run.turns, message, run.workingIn);
        }
        if (message.type === "system") run.tasks = applyToTasks(run.tasks, message, (id) => commandOf(run.turns, id));
        if (message.type === "result") run.replied = true;
        else if (message.type === "assistant" || message.type === "stream_event") run.replied = false;
        follow(run, message);
        if ("fast_mode_state" in message && message.fast_mode_state) {
          run.fast = { state: message.fast_mode_state, reason: message.fast_mode_disabled_reason };
        }
        if (message.type === "assistant" && isApiError(message)) return;
        if (message.type === "assistant") run.filled = tokensAfter(message) ?? run.filled;
        if (message.type === "system" && message.subtype === "init") {
          run.workingIn = run.elsewhere?.work ?? message.cwd;
          run.mode = message.permissionMode;
          run.model = message.model;
        } else if (message.type === "system" && message.subtype === "status") {
          if (message.permissionMode) run.mode = message.permissionMode;
        } else {
          if (message.type === "system" && message.subtype === "model_refusal_fallback" && message.scope !== "local") {
            run.model = message.fallback_model;
          }
          if (message.type === "result") {
            run.usage = nextUsage(run.usage, message);
            run.spent = Math.max(run.spent, message.total_cost_usd);
          }
          applyToTurns(run.turns, message, run.workingIn);
        }
      });
    } else if (event.type === "session.history") {
      addEarlier(event.payload);
    } else if (event.type === "session.spent") {
      const { sessionId, usd } = event.payload;
      change(sessionId, (run) => (run.spent = Math.max(run.spent, usd)));
    } else if (event.type === "session.context") {
      change(event.payload.sessionId, (run) => (run.filled = null));
    } else if (event.type === "session.messagesRead") {
      const { sessionId, text, attachments, ownTurn } = event.payload;
      change(sessionId, (run) => {
        const last = run.turns.at(-1);
        if (last && !ownTurn) return readMidTurn(last, text, attachments);
        if (last) finishTurn(last, "done");
        settle(run);
        run.turns.push(newTurn(text, attachments));
      });
    } else if (event.type === "permission.requested") {
      change(event.payload.sessionId, (run) => run.permissions.push(event.payload));
    } else if (event.type === "permission.settled") {
      const { sessionId, requestId } = event.payload;
      change(sessionId, (run) => {
        if (run.permissions[0]?.requestId === requestId) run.answering = false;
        const last = run.turns.at(-1);
        // The sidecar names a permission request after the step that asked.
        if (last) restartClock(last, requestId);
        run.permissions = run.permissions.filter((request) => request.requestId !== requestId);
      });
    } else if (event.type === "session.ended") {
      const { sessionId, reason, error } = event.payload;
      change(sessionId, (run) => {
        if (reason === "failed" && run.hitLimit && run.refused && run.refused.until > Date.now()) {
          endSubagents(run.turns, "failed");
          endTasks(run.tasks);
          run.wait = { ...run.refused };
          run.failure = null;
          run.stopping = false;
          return;
        }
        if (reason === "limit") {
          finish(run, "stopped", "Stopped at its spending limit");
          run.limited = true;
        } else if (reason === "stopped") finish(run, "stopped", run.stopNote ?? "Stopped");
        else finish(run, reason === "failed" ? "failed" : "done", error);
        if (reason === "failed" && !run.failure) run.notice = failure(error ?? "Claude Code stopped with an error.");
      });
    }
  }

  return {
    get: (id: string): SessionRun | undefined => all[id],
    ids: () => Object.keys(all),
    running: isRunning,
    needsYou: (id: string) => needsYou(all[id]),
    waiting: () => Object.values(all).filter(needsYou).length,
    handle,
    begin(id: string, prompt: string, folder: string | null, attachments?: Attachment[]) {
      change(id, (run) => {
        settle(run);
        run.turns.push(newTurn(prompt, attachments));
        run.folder ??= folder;
        if (run.notice?.source === "session") run.notice = null;
      });
    },
    setAttachments(id: string, attachments: Attachment[]) {
      change(id, (run) => {
        const last = run.turns.at(-1);
        if (last) last.attachments = attachments;
      });
    },
    /** Takes the last turn up again where it stopped. */
    resume(id: string) {
      change(id, (run) => {
        settle(run);
        const last = run.turns.at(-1);
        if (last) Object.assign(last, { status: "running", detail: "" });
        if (run.notice?.source === "session") run.notice = null;
      });
    },
    holdWait: (id: string, held: boolean) =>
      change(id, (run) => {
        if (run.wait?.kind === "limit") run.wait.held = held;
      }),
    stopWaiting: (id: string) => change(id, (run) => finish(run, "stopped", "Stopped waiting for the limit to reset")),
    addEarlier,
    setEarlier: (id: string, state: Earlier["state"]) =>
      change(id, (run) => {
        if (run.earlier) run.earlier.state = state;
      }),
    restore(
      id: string,
      turns: Turn[],
      hasHistory: boolean,
      failure: Failure | null = null,
      earlier: Earlier | null = null,
      elsewhere: SessionRun["elsewhere"] = null,
    ) {
      if (isRunning(id)) return;
      change(id, (run) => {
        run.failure = failure;
        run.turns = turns;
        run.earlier = earlier;
        run.hasHistory = hasHistory;
        run.elsewhere = elsewhere;
      });
    },
    truncate(id: string, keep: number) {
      change(id, (run) => {
        run.turns.splice(keep);
        if (!keep) run.earlier = null;
        run.failure = null;
        run.limited = false;
      });
    },
    fail(id: string, message: string) {
      change(id, (run) => {
        finish(run, "failed", message);
        run.notice = failure(message);
      });
    },
    startSetup: (id: string, setup: WorktreeSetup) => change(id, (run) => (run.setup = setup)),
    editSetup(id: string, edit: (setup: WorktreeSetup) => void) {
      change(id, (run) => run.setup && edit(run.setup));
    },
    /** What a session that is opened again had cost, and whether its limit cut it off. */
    setSpent: (id: string, spent: number, limited: boolean) =>
      change(id, (run) => {
        run.spent = Math.max(run.spent, spent);
        if (!isRunning(id)) run.limited ||= limited;
      }),
    /** The model was changed while Claude works, which it only repeats with its next turn. */
    setModel: (id: string, model: string) => all[id] && change(id, (run) => (run.model = model)),
    /** Once for each turn: Claude tries its own model again with the next one. */
    noteBackup: (id: string, from: string, by: string) =>
      change(id, (run) => {
        const items = run.turns.at(-1)?.items;
        if (items && !items.some((item) => item.kind === "tookOver" && !item.declined))
          items.push({ kind: "tookOver", from, by });
      }),
    dropSuggestion: (id: string) => all[id]?.suggestion && change(id, (run) => (run.suggestion = null)),
    setNotice: (id: string, notice: Notice | null) => change(id, (run) => (run.notice = notice)),
    setStopping: (id: string, stopping: boolean, note?: string) =>
      change(id, (run) => Object.assign(run, { stopping, stopNote: note })),
    stopTask: (id: string, taskId: string) =>
      change(id, (run) => {
        const tool = subagentsIn(run.turns).find(({ agent }) => agent?.taskId === taskId);
        if (tool?.agent) tool.agent.stopping = true;
        const task = run.tasks.find((found) => found.id === taskId);
        if (task) task.stopping = Date.now();
      }),
    /** Its output was read, or it was taken off the list. */
    putAwayTask: (id: string, taskId: string) =>
      change(id, (run) => {
        const task = run.tasks.find((found) => found.id === taskId);
        if (task && task.status !== "running") task.away = true;
      }),
    setAnswering: (id: string, answering: boolean) => change(id, (run) => (run.answering = answering)),
    /** Takes a session over as another window has it. */
    adopt: (id: string, run: SessionRun) =>
      setAll(id, { ...run, earlier: run.earlier && { ...run.earlier, state: "idle" } }),
    forget(id: string) {
      if (isRunning(id)) return;
      setAll(produce((runs) => void delete runs[id]));
    },
  };
}

export type Runs = ReturnType<typeof createRuns>;

export const runs = createRoot(() =>
  mirrored("runs", createRuns(), [
    "begin",
    "setAttachments",
    "resume",
    "holdWait",
    "stopWaiting",
    "restore",
    "truncate",
    "fail",
    "setSpent",
    "setModel",
    "dropSuggestion",
    "setStopping",
    "stopTask",
    "putAwayTask",
    "setAnswering",
  ]),
);
