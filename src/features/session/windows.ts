import { invoke } from "@tauri-apps/api/core";
import { listen } from "@tauri-apps/api/event";
import { createEffect, createRoot, createSignal } from "solid-js";
import { unwrap } from "solid-js/store";
import {
  executeCommand,
  listenToWindows,
  onWindowMessage,
  ownWindow,
  ownWindows,
  tellWindow,
  toDisposable,
  workspace,
  type FeatureContext,
  type SavedWindow,
} from "../../core";
import { claudeAccounts } from "../accounts/store";
import { plan, takeUsage } from "../usage";
import { current } from "./current";
import { drafts, type Draft } from "./drafts";
import type { ChannelEvent } from "./feature";
import { sessionTitle, type SessionSummary } from "./history";
import { queues } from "./messageQueue";
import { applyMirrored } from "./mirror";
import type { SessionOptions } from "./protocol";
import type { SessionQueue } from "./queue";
import { runs, type SessionRun } from "./runs";
import { noteBackup, sessionSettings } from "./sessionSettings";
import { shownFiles, type ShownFile } from "./shownFile";
import { shownOutputs, type ShownOutput } from "./shownOutput";
import { shownSubagents } from "./shownSubagent";
import { taskOutputs } from "./taskOutputs";

interface Handover {
  run: SessionRun | null;
  queue: SessionQueue;
  options: SessionOptions;
  draft: Draft | null;
  file: ShownFile | null;
  output: ShownOutput | null;
  subagent: string | null;
}

declare module "../../core/ownWindow" {
  interface WindowMessages {
    hello: null;
    state: Handover;
    /** What Claude Code reports. `reread` leaves a message out that Claude is about to read again. */
    event: { event: ChannelEvent; reread: boolean };
    queue: SessionQueue;
    focus: boolean;
    back: SavedWindow;
  }
}

/** Commands only the main window runs, as it has the list, the pages and the settings sessions go on with. */
const MAIN_ONLY =
  /^(session\.(start|setModel|setEffort|startInWorktree|onBranch|new|switch|viewing|show|isVisible|showBeside|closeSide|archive|unarchive|setGroup|showArchived|delete|deleteConfirmed|markUnread|toggleList|filter|review|openWindow|inMain|resume|sendTurn|handOff|wakeNow|stopLoop|dropWaiting|reportsBack)|project\.(show\w+|openHome|switch|remove))$/;

/** Commands a pane by itself leaves to the window its session is in. */
const BESIDE_CHAT = /^session\.(draft|attachLines|attachParts|focusMessage|showFile|showSubagent|showOutput)$/;

/** Commands with something to see in the main window. */
const SHOWS_MAIN = /^(session\.(review|inMain|show|onBranch)|project\.|settings\.|config\.|github\.|artifacts\.)/;

/** The panes that have something to show after a restart. */
const LASTING = new Set(["terminal", "diff", "file"]);

export const keptInOwnWindow = (id: string) =>
  !MAIN_ONLY.test(id) && !(ownWindow?.pane && BESIDE_CHAT.test(id)) && id !== "terminal.openPreview";

const plain = <T>(value: T): T => JSON.parse(JSON.stringify(unwrap(value))) as T;
const NO_QUEUE: SessionQueue = { messages: [], editing: null, endedBy: "stopped" };
const queueOf = (id: string) => plain(queues.state(id) ?? NO_QUEUE);
const report = (error: unknown) => console.error("[window]", error);

const concerns = ({ payload }: ChannelEvent, sessionId: string) => {
  const { sessionId: of, command } = payload as { sessionId?: string; command?: { sessionId?: string } };
  const owner = of ?? (typeof command === "object" ? command?.sessionId : undefined);
  return !owner || owner === sessionId;
};

/** Passes on what Claude Code reports, so the windows see it in the order this one does. */
export function relayToWindows(event: ChannelEvent, reread: boolean) {
  for (const { label, sessionId } of ownWindows.all()) {
    if (concerns(event, sessionId)) tellWindow(label, "event", { event, reread });
  }
}

/** The main window's part: it hands sessions over, does what the others ask and takes sessions back. */
export function serveWindows(ctx: FeatureContext, showPane: () => void) {
  const byLabel = (label: string) => ownWindows.all().find((one) => one.label === label);
  const sent = new Map<string, string>();

  onWindowMessage("hello", (_, from) => {
    const window = byLabel(from);
    if (!window) return;
    const { sessionId } = window;
    const run = runs.get(sessionId);
    const queue = queueOf(sessionId);
    sent.set(from, JSON.stringify(queue));
    tellWindow(from, "state", {
      run: run ? plain({ ...unwrap(run), notice: null, setup: null }) : null,
      queue,
      options: plain(sessionSettings.of(sessionId)),
      draft: drafts.get(sessionId) ?? null,
      file: shownFiles.get(sessionId),
      output: shownOutputs.get(sessionId),
      subagent: shownSubagents.get(sessionId),
    });
  });
  onWindowMessage("mirror", applyMirrored);
  onWindowMessage("draft", drafts.adopt);
  onWindowMessage("focus", (focused, from) => {
    if (focused) ownWindows.setFocused(from);
    else if (ownWindows.focused() === from) ownWindows.setFocused(null);
  });
  onWindowMessage("back", ({ sessionId, pane }, from) => {
    ownWindows.forget(from);
    current.open(sessionId);
    showPane();
    if (pane) workspace.open(pane);
    void invoke("show_window");
  });
  onWindowMessage("run", ({ id, args, call }, from) => {
    const window = byLabel(from);
    if (!window) return;
    const { sessionId } = window;
    const work = async () => {
      if (BESIDE_CHAT.test(id)) {
        const chat = ownWindows.all().find((one) => one.sessionId === sessionId && !one.pane);
        if (chat) {
          tellWindow(chat.label, "run", { id, args, call: 0 });
          return void ownWindows.focus(sessionId);
        }
        current.open(sessionId);
        showPane();
        await invoke("show_window");
      }
      const result = await executeCommand(id, id === "session.review" ? { sessionId, ...(args as object) } : args);
      if (SHOWS_MAIN.test(id)) await invoke("show_window");
      return result;
    };
    work().then(
      (result) => tellWindow(from, "answer", { call, result }),
      (error: unknown) => tellWindow(from, "answer", { call, error: error instanceof Error ? error.message : error }),
    );
  });

  const closed = listen<string>("window://closed", ({ payload: label }) => {
    sent.delete(label);
    ownWindows.forget(label);
  });
  ctx.track(toDisposable(() => void closed.then((stop) => stop())));
  createRoot((dispose) => {
    createEffect(() => {
      for (const { label, sessionId } of ownWindows.all()) {
        const queue = queueOf(sessionId);
        // Read as text, so every part of it is followed.
        const now = JSON.stringify(queues.state(sessionId) ?? NO_QUEUE);
        if (sent.has(label) && sent.get(label) !== now) {
          sent.set(label, now);
          tellWindow(label, "queue", queue);
        }
      }
    });
    ctx.track(toDisposable(dispose));
  });

  void listenToWindows()
    .then(async () => {
      const before = ownWindows.saved();
      if (!before.length) return;
      const sessions = await invoke<SessionSummary[]>("list_sessions");
      for (const saved of before) {
        if (saved.pane && !LASTING.has(saved.pane)) continue;
        const session = sessions.find(({ id }) => id === saved.sessionId);
        if (session && !session.archivedAt) await ownWindows.open(saved, sessionTitle(session));
      }
    })
    .catch(report);
}

const [joined, setJoined] = createSignal(false);
export { joined };

/** A window's own part: it takes the session over, then follows what the main window passes on. */
export function joinMain(ctx: FeatureContext, sessionId: string) {
  current.restore([sessionId], 0);
  onWindowMessage("state", ({ run, queue, options, draft, file, output, subagent }) => {
    if (run) runs.adopt(sessionId, run);
    queues.adopt(sessionId, queue);
    sessionSettings.load(sessionId, options);
    if (file) shownFiles.show(sessionId, file);
    if (output) shownOutputs.show(sessionId, output);
    if (subagent) shownSubagents.show(sessionId, subagent);
    drafts.load(draft ? [draft] : []);
    setJoined(true);
  });
  onWindowMessage("mirror", applyMirrored);
  onWindowMessage("queue", (queue) => queues.adopt(sessionId, queue));
  onWindowMessage("event", ({ event, reread }) => {
    if (event.type === "session.message") noteBackup(event.payload.sessionId, event.payload.message);
    if (!reread) runs.handle(event);
    taskOutputs.handle(event);
    if (event.type === "plan.usage") takeUsage(event.payload.account, event.payload.usage);
    ctx.events.emit("sidecar.event", event);
  });
  onWindowMessage("run", ({ id, args }) => void executeCommand(id, args).catch(report));
  void listenToWindows().then(() => tellWindow("main", "hello", null), report);
  claudeAccounts.follow();
  plan.refresh();

  const focused = () => tellWindow("main", "focus", true);
  const blurred = () => tellWindow("main", "focus", false);
  addEventListener("focus", focused);
  addEventListener("blur", blurred);
  if (document.hasFocus()) focused();
}
