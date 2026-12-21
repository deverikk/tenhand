import { createRoot } from "solid-js";
import { createStore, produce } from "solid-js/store";
import type { Notice } from "./Banner";
import type { ChannelEvent } from "./feature";
import { applyMessage, finishTurn, newTurn, type Turn, type TurnStatus } from "./messages";
import type { PermissionMode, PermissionRequest } from "./protocol";
import type { WorktreeSetup } from "./setup";
import { nextUsage, type SessionUsage } from "./usage";

export interface SessionRun {
  turns: Turn[];
  hasHistory: boolean;
  folder: string | null;
  workingIn: string;
  mode: PermissionMode | null;
  model: string | null;
  stopping: boolean;
  permissions: PermissionRequest[];
  answering: boolean;
  usage: SessionUsage | null;
  notice: Notice | null;
  setup: WorktreeSetup | null;
}

const emptyRun = (): SessionRun => ({
  turns: [],
  hasHistory: false,
  folder: null,
  workingIn: "",
  mode: null,
  model: null,
  stopping: false,
  permissions: [],
  answering: false,
  usage: null,
  notice: null,
  setup: null,
});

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

  const finish = (run: SessionRun, status: TurnStatus, detail?: string) => {
    run.stopping = false;
    run.permissions = [];
    run.answering = false;
    const last = run.turns.at(-1);
    if (last) finishTurn(last, status, detail);
  };

  const needsYou = (run: SessionRun | undefined) =>
    !!run && (run.permissions.length > 0 || run.setup?.status === "failed");

  const isRunning = (id: string) => all[id]?.turns.at(-1)?.status === "running";

  function handle(event: ChannelEvent) {
    if (event.type === "sidecar.exited") {
      setAll(
        produce((runs) => {
          for (const run of Object.values(runs)) finish(run, "failed", "The connection to Claude Code was lost");
        }),
      );
    } else if (event.type === "error") {
      const { command, message } = event.payload;
      if (typeof command !== "object" || command.type !== "session.start" || !("sessionId" in command)) return;
      const text = message || "Claude Code could not start this reply.";
      change(command.sessionId, (run) => {
        finish(run, "failed", text);
        run.notice = failure(text);
      });
    } else if (event.type === "session.message") {
      const { sessionId, message } = event.payload;
      change(sessionId, (run) => {
        run.hasHistory = true;
        if ("parent_tool_use_id" in message && message.parent_tool_use_id) return;
        if (message.type === "system" && message.subtype === "init") {
          run.workingIn = message.cwd;
          run.mode = message.permissionMode;
          run.model = message.model;
        } else if (message.type === "system" && message.subtype === "status") {
          if (message.permissionMode) run.mode = message.permissionMode;
        } else {
          if (message.type === "result") run.usage = nextUsage(run.usage, message);
          const last = run.turns.at(-1);
          if (last) applyMessage(last, message, run.workingIn);
        }
      });
    } else if (event.type === "permission.requested") {
      change(event.payload.sessionId, (run) => run.permissions.push(event.payload));
    } else if (event.type === "permission.settled") {
      const { sessionId, requestId } = event.payload;
      change(sessionId, (run) => {
        if (run.permissions[0]?.requestId === requestId) run.answering = false;
        run.permissions = run.permissions.filter((request) => request.requestId !== requestId);
      });
    } else if (event.type === "session.ended") {
      const { sessionId, reason, error } = event.payload;
      change(sessionId, (run) => {
        if (reason === "stopped") finish(run, "stopped", "Stopped");
        else finish(run, reason === "failed" ? "failed" : "done", error);
        if (reason === "failed") run.notice = failure(error ?? "Claude Code stopped with an error.");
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
    begin(id: string, prompt: string, folder: string | null) {
      change(id, (run) => {
        run.turns.push(newTurn(prompt));
        run.folder ??= folder;
        if (run.notice?.source === "session") run.notice = null;
      });
    },
    restore(id: string, turns: Turn[]) {
      change(id, (run) => {
        run.turns = turns;
        run.hasHistory = turns.length > 0;
      });
    },
    truncate(id: string, keep: number) {
      change(id, (run) => void run.turns.splice(keep));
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
    setNotice: (id: string, notice: Notice | null) => change(id, (run) => (run.notice = notice)),
    setStopping: (id: string, stopping: boolean) => change(id, (run) => (run.stopping = stopping)),
    setAnswering: (id: string, answering: boolean) => change(id, (run) => (run.answering = answering)),
    forget(id: string) {
      if (isRunning(id)) return;
      setAll(produce((runs) => void delete runs[id]));
    },
  };
}

export type Runs = ReturnType<typeof createRuns>;

export const runs = createRoot(createRuns);
