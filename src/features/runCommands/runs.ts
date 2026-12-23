import { invoke } from "@tauri-apps/api/core";
import { batch, createEffect, createRoot, createSignal, on, onCleanup, untrack, type Accessor } from "solid-js";
import { activePage, events, executeCommand, workspace } from "../../core";
import type { SessionPlace } from "../session/feature";
import { localPort } from "../terminal/links";
import { dropTab, openRun, showTab, tabIsOpen, type SessionTerminal } from "../terminal/terminals";
import { commandStore } from "./commandStore";
import { lastLine, needsPort, takenPort, type ListedCommand, type SavedCommand } from "./commandText";

const LOOK_EVERY = 500;
const SLOW_AFTER = 60_000;
const SETUP = "Setup script";

type Phase = "starting" | "running" | "ready" | "done" | "failed";

interface Ended {
  at: number;
  code: number | null;
  /** The last line it printed. */
  line: string;
  packages: { missing: boolean; script: boolean };
}

/** One command started in a terminal tab. */
export interface CommandRun {
  readonly id: string;
  readonly name: string;
  readonly sessionId: string;
  readonly place: SessionPlace;
  /** Null for the setup script. */
  readonly command: SavedCommand | null;
  startedAt: Accessor<number>;
  readonly terminal: SessionTerminal;
  phase: Accessor<Phase>;
  /** The address that answers, or that it printed. */
  address: Accessor<string | null>;
  slow: Accessor<boolean>;
  ended: Accessor<Ended | null>;
  dispose(): void;
}

/** Why a command didn't start, or what it needs first. */
export type Held =
  | { kind: "ask"; name: string; commands: ListedCommand[] }
  | { kind: "port"; command: SavedCommand; port: number; own: boolean; by: CommandRun | null; free: number | null }
  | { kind: "problem"; title: string; body: string };

const report = (what: string) => (error: unknown) => console.error(`[commands] ${what}`, error);

const store = createRoot(() => {
  const [runs, setRuns] = createSignal<CommandRun[]>([]);
  const [held, setHeld] = createSignal<Record<string, Held | undefined>>({});
  createEffect(() => {
    const gone = runs().filter((run) => run.phase() !== "done" && !tabIsOpen(run.sessionId, run.id));
    if (!gone.length) return;
    for (const run of gone) run.dispose();
    setRuns((all) => all.filter((run) => !gone.includes(run)));
  });
  return { runs, setRuns, held, setHeld };
});

const isLive = (run: CommandRun) => run.phase() !== "done" && run.phase() !== "failed";
const portOf = (run: CommandRun) => {
  const address = run.address();
  return address ? localPort(address) : null;
};

export const commandRuns = {
  /** Those that still run, over every project. */
  live: () => store.runs().filter(isLive),
  of: (sessionId: string) => store.runs().filter((run) => run.sessionId === sessionId),
  named: (sessionId: string, name: string) =>
    store.runs().find((run) => run.sessionId === sessionId && run.name === name),
  held: (sessionId: string) => store.held()[sessionId] ?? null,
  letGo: (sessionId: string) => hold(sessionId, undefined),
  dismiss: (run: CommandRun) => forget(run),
};

const hold = (sessionId: string, why: Held | undefined) =>
  store.setHeld((all) => ({ ...all, [sessionId]: why ?? undefined }));
const forget = (run: CommandRun) => {
  run.dispose();
  store.setRuns((all) => all.filter((other) => other !== run));
};

/** Only for the session on screen, and never over a page you went to. */
const canShowPreview = async (sessionId: string) =>
  activePage.get() === null && (await executeCommand<string | null>("session.viewing")) === sessionId;

function follow(
  terminal: SessionTerminal,
  place: SessionPlace,
  name: string,
  command: SavedCommand | null,
  onDone?: () => void,
): CommandRun {
  const { id } = terminal;
  const { sessionId } = place;
  return createRoot((dispose) => {
    const [startedAt, setStartedAt] = createSignal(Date.now());
    const [answered, setAnswered] = createSignal<string | null>(null);
    const [slow, setSlow] = createSignal(false);
    const [ended, setEnded] = createSignal<Ended | null>(null);
    const awaited = command?.preview === true;

    const phase = (): Phase => {
      const end = ended();
      if (end) return end.code === 0 ? "done" : "failed";
      return answered() ? "ready" : awaited ? "starting" : "running";
    };
    const run: CommandRun = {
      id,
      name,
      sessionId,
      place,
      command,
      startedAt,
      terminal,
      phase,
      address: () => answered() ?? terminal.address(),
      slow: () => slow() && phase() === "starting",
      ended,
      dispose,
    };

    const showPreview = async (url: string) => {
      if (await canShowPreview(sessionId)) await executeCommand("terminal.openPreview", { url });
      else events.emit("terminal.address", { sessionId, url, branch: place.branch });
    };
    const look = async () => {
      const printed = terminal.address();
      const port = printed ? localPort(printed) : awaited ? place.port : null;
      const there = port !== null && (await invoke<boolean>("port_in_use", { port }).catch(() => false));
      if (!there || ended() || answered()) return;
      const url = printed ?? `http://localhost:${port}/`;
      setAnswered(url);
      if (awaited) showPreview(url).catch(report("could not show the preview"));
    };

    createEffect(
      on([answered, ended], ([url, end]) => {
        if (url || end) return;
        const looking = setInterval(() => void look(), LOOK_EVERY);
        const late = setTimeout(() => setSlow(true), SLOW_AFTER);
        onCleanup(() => (clearInterval(looking), clearTimeout(late)));
      }),
    );
    createEffect(
      on(terminal.state, async (state) => {
        // Restarted from its tab.
        if (state.kind === "running" && ended()) {
          batch(() => (setEnded(null), setAnswered(null), setSlow(false), setStartedAt(Date.now())));
        }
        if (state.kind !== "exited") return;
        const at = Date.now();
        const output = await terminal.lastOutput();
        const packages = await invoke<Ended["packages"] | null>("run_packages", { folder: place.cwd }).catch(
          () => null,
        );
        const { code } = state;
        const failed = code !== 0;
        const port = failed && command ? takenPort(output) : null;
        if (!tabIsOpen(sessionId, id) || terminal.state() !== state) return;
        setEnded({ at, code, line: lastLine(output), packages: packages ?? { missing: false, script: false } });
        if (port && command) await holdForPort(place, command, port);
        // A tab you're looking at stays, so its output doesn't go from under your eyes.
        else if (!failed && !terminal.element.isConnected) dropTab(sessionId, id);
        if (failed || !onDone) return;
        forget(run);
        onDone();
      }),
    );
    return run;
  });
}

async function holdForPort(place: SessionPlace, command: SavedCommand, port: number) {
  const by = commandRuns.live().find((run) => portOf(run) === port) ?? null;
  const own = place.port === port;
  const free = own ? await invoke<number>("free_port").catch(() => null) : null;
  hold(place.sessionId, { kind: "port", command, port, own, by, free });
}

/** What was stopped a moment ago can hold its port a little longer. */
async function staysTaken(port: number) {
  for (let tries = 3; await invoke<boolean>("port_in_use", { port }); tries--) {
    if (!tries) return true;
    await new Promise((resolve) => setTimeout(resolve, LOOK_EVERY));
  }
  return false;
}

const starting = new Set<string>();

function open(place: SessionPlace, name: string, command: SavedCommand | null, onDone?: () => void) {
  const { sessionId } = place;
  const terminal = openRun(place, name, command ? { kind: "command", ...lineOf(command) } : { kind: "setup" });
  if (!terminal) {
    hold(sessionId, {
      kind: "problem",
      title: `“${name}” didn't start`,
      body: "Eight terminals are open in this session. Close one first.",
    });
    return;
  }
  const run = follow(terminal, place, name, command, onDone);
  store.setRuns((all) => [...all, run]);
}

const lineOf = ({ command, folder }: SavedCommand) => ({ command, folder });

/**
 * Starts a saved command in the session's folder, or goes to its tab when it runs already. One that came
 * with the project's files waits for your yes first.
 */
export async function startCommand(place: SessionPlace, name: string, port?: number) {
  const { sessionId, cwd } = place;
  const earlier = commandRuns.named(sessionId, name);
  if (earlier && isLive(earlier)) return showRun(earlier);
  const key = `${sessionId}|${name}`;
  if (!cwd || starting.has(key)) return;
  starting.add(key);
  try {
    hold(sessionId, undefined);
    const { commands, problem } = await commandStore.look(cwd);
    if (problem) return hold(sessionId, { kind: "problem", title: `“${name}” didn't start`, body: problem });
    const command = commands.find((one) => one.name === name);
    if (!command) return;
    if (!command.allowed) {
      return hold(sessionId, { kind: "ask", name, commands: commands.filter((one) => !one.allowed) });
    }
    const given = port ?? place.port ?? (needsPort(command.command) ? await invoke<number>("free_port") : null);
    const there = { ...place, port: given };
    if (command.preview && given && (await staysTaken(given))) {
      return await holdForPort(there, command, given);
    }
    batch(() => {
      if (earlier) drop(earlier);
      open(there, name, command);
    });
  } catch (error) {
    hold(sessionId, { kind: "problem", title: `“${name}” didn't start`, body: String(error) });
  } finally {
    starting.delete(key);
  }
}

/** Runs the project's setup script, then what waited for it. */
export function runSetup(run: CommandRun) {
  batch(() => {
    drop(run);
    open(run.place, SETUP, null, () => void startCommand(run.place, run.name));
  });
}

function drop(run: CommandRun) {
  forget(run);
  dropTab(run.sessionId, run.id);
}

export const stopRun = (run: CommandRun) => batch(() => drop(run));

export function sendToClaude(run: CommandRun) {
  run.terminal.sendToClaude();
}

export async function showRun(run: CommandRun) {
  await executeCommand("session.show", { sessionId: run.sessionId });
  showTab(run.sessionId, run.id);
  activePage.showWorkspace();
  workspace.open("terminal");
}

export function stopForArchive(sessionIds: string[]) {
  for (const run of untrack(store.runs)) {
    if (sessionIds.includes(run.sessionId) && run.command?.stopOnArchive !== false) stopRun(run);
  }
}
