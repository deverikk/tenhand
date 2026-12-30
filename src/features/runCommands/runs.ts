import { invoke } from "@tauri-apps/api/core";
import { batch, createEffect, createRoot, createSignal, on, onCleanup, untrack, type Accessor } from "solid-js";
import { activePage, events, executeCommand, workspace } from "../../core";
import type { SessionPlace } from "../session/feature";
import { localPort } from "../terminal/links";
import { dropTab, openRun, showTab, tabIsOpen, type SessionTerminal } from "../terminal/terminals";
import { commandStore } from "./commandStore";
import {
  expectedAddress,
  fixedPort,
  lastLine,
  needsPort,
  takenPort,
  type CommandLine,
  type ListedCommand,
  type SavedCommand,
} from "./commandText";

const LOOK_EVERY = 500;
const SLOW_AFTER = 60_000;
const SETUP = "Setup script";

export type Phase = "starting" | "running" | "ready" | "done" | "failed";

interface Ended {
  at: number;
  code: number | null;
  output: string;
  /** The last line it printed. */
  line: string;
  packages: { missing: boolean; script: boolean };
}

type Starter = "user" | "claude";

/** One command started in a terminal tab. */
export interface CommandRun {
  readonly id: string;
  readonly name: string;
  readonly sessionId: string;
  readonly place: SessionPlace;
  /** Null for the setup script. */
  readonly command: SavedCommand | null;
  readonly by: Starter;
  /** Whether it should answer at an address. */
  readonly awaited: boolean;
  startedAt: Accessor<number>;
  readonly terminal: SessionTerminal;
  phase: Accessor<Phase>;
  /** The address that answers, or that it printed. */
  address: Accessor<string | null>;
  slow: Accessor<boolean>;
  ended: Accessor<Ended | null>;
  dispose(): void;
}

export interface HeldPort {
  kind: "port";
  command: SavedCommand;
  port: number;
  own: boolean;
  by: CommandRun | null;
  free: number | null;
}

/** Why a command didn't start, or what it needs first. */
export type Held =
  | { kind: "ask"; name: string; commands: ListedCommand[] }
  | HeldPort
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

export const isLive = (run: CommandRun) => run.phase() !== "done" && run.phase() !== "failed";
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
  by: Starter,
  onDone?: () => void,
): CommandRun {
  const { id } = terminal;
  const { sessionId } = place;
  return createRoot((dispose) => {
    const [startedAt, setStartedAt] = createSignal(Date.now());
    const [answered, setAnswered] = createSignal<string | null>(null);
    const [slow, setSlow] = createSignal(false);
    const [ended, setEnded] = createSignal<Ended | null>(null);
    const preview = command?.preview === true;
    const awaited = preview || (!!command && fixedPort(command) !== null);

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
      by,
      awaited,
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
      const expected = expectedAddress(command, terminal.address(), place.port);
      const there = expected && (await invoke<boolean>("port_in_use", { port: expected.port }).catch(() => false));
      if (!there || ended() || answered()) return;
      setAnswered(expected.url);
      if (preview) showPreview(expected.url).catch(report("could not show the preview"));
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
        setEnded({
          at,
          code,
          output,
          line: lastLine(output),
          packages: packages ?? { missing: false, script: false },
        });
        if (port && command) hold(sessionId, await portTaken(place, command, port));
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

export async function portTaken(place: SessionPlace, command: SavedCommand, port: number): Promise<HeldPort> {
  const by = commandRuns.live().find((run) => portOf(run) === port) ?? null;
  const own = place.port === port && fixedPort(command) !== port;
  const free = own ? await invoke<number>("free_port").catch(() => null) : null;
  return { kind: "port", command, port, own, by, free };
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

const problem = (name: string, body: string): Held => ({ kind: "problem", title: `“${name}” didn't start`, body });

function open(
  place: SessionPlace,
  name: string,
  command: SavedCommand | null,
  by: Starter,
  onDone?: () => void,
): CommandRun | Held {
  const tab = command ? { kind: "command" as const, ...lineOf(command) } : { kind: "setup" as const };
  const terminal = openRun(place, name, tab, by === "claude");
  if (!terminal) return problem(name, "Eight terminals are open in this session. Close one first.");
  const run = follow(terminal, place, name, command, by, onDone);
  store.setRuns((all) => [...all, run]);
  return run;
}

const lineOf = ({ command, folder }: SavedCommand) => ({ command, folder });

const sameLine = (one: CommandLine, other: CommandLine) => one.command === other.command && one.folder === other.folder;

interface Launch {
  port?: number;
  by?: Starter;
  /** The line the user was shown and said yes to. */
  allowed?: CommandLine;
}

export const isRun = (outcome: CommandRun | Held): outcome is CommandRun => !("kind" in outcome);

/** Starts a saved command, or says what it needs first. Null while it is being started already. */
export async function launch(place: SessionPlace, name: string, how: Launch = {}): Promise<CommandRun | Held | null> {
  const { port, by = "user", allowed } = how;
  const { sessionId, cwd } = place;
  const earlier = commandRuns.named(sessionId, name);
  if (earlier && isLive(earlier)) return earlier;
  const key = `${sessionId}|${name}`;
  if (!cwd || starting.has(key)) return null;
  starting.add(key);
  try {
    const { commands, problem: unread } = await commandStore.look(cwd);
    if (unread) return problem(name, unread);
    const command = commands.find((one) => one.name === name);
    if (!command) return problem(name, "It isn't saved for this project any more.");
    if (!command.allowed) {
      // The file can change while you read, so a yes only counts for the line you were shown.
      if (!allowed || !sameLine(command, allowed)) {
        return { kind: "ask", name, commands: commands.filter((one) => !one.allowed) };
      }
      await commandStore.allow(cwd, [command]);
    }
    const fixed = fixedPort(command);
    const given =
      fixed ?? port ?? place.port ?? (needsPort(command.command) ? await invoke<number>("free_port") : null);
    const there = { ...place, port: given };
    if ((command.preview || fixed) && given && (await staysTaken(given))) return await portTaken(there, command, given);
    return batch(() => {
      if (earlier) drop(earlier);
      return open(there, name, command, by);
    });
  } catch (error) {
    return problem(name, String(error));
  } finally {
    starting.delete(key);
  }
}

/**
 * Starts a saved command in the session's folder, or goes to its tab when it runs already. One that came
 * with the project's files waits for your yes first.
 */
export async function startCommand(place: SessionPlace, name: string, port?: number) {
  const { sessionId } = place;
  const earlier = commandRuns.named(sessionId, name);
  if (earlier && isLive(earlier)) return showRun(earlier);
  if (!starting.has(`${sessionId}|${name}`)) hold(sessionId, undefined);
  const outcome = await launch(place, name, { port });
  if (outcome && !isRun(outcome)) hold(sessionId, outcome);
}

/** Runs the project's setup script, then what waited for it. */
export function runSetup(run: CommandRun) {
  batch(() => {
    drop(run);
    const outcome = open(run.place, SETUP, null, "user", () => void startCommand(run.place, run.name));
    if (!isRun(outcome)) hold(run.sessionId, outcome);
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
