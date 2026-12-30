import { batch, createEffect, createRoot, createSignal, on, type Accessor } from "solid-js";
import { Channel, invoke } from "@tauri-apps/api/core";
import { Terminal, type IMarker } from "@xterm/xterm";
import { FitAddon } from "@xterm/addon-fit";
import { SearchAddon } from "@xterm/addon-search";
import { WebglAddon } from "@xterm/addon-webgl";
import { events, executeCommand, ownWindows, workspace } from "../../core";
import { askConfirm } from "../../ui/confirm";
import type { SessionPlace } from "../session/feature";
import { watchAddresses } from "./addresses";
import { busy } from "./busy";
import { MOST_LINES } from "../session";
import { filledIn, readable } from "./readable";
import { isReply, lineCount, terminalKey, tidyLines } from "./keys";
import { shells, terminalSettings } from "./settings";
import { isWsl, POWERSHELL, shellName } from "./shells";
import { commandName, MAX_TABS, programName, type TerminalTab } from "./tabs";
import { terminalTabs } from "./tabStore";
import { terminalTheme } from "./theme";
import "@xterm/xterm/css/xterm.css";

const SCROLLBACK = 10_000;

type TerminalEvent = { kind: "output"; data: string } | { kind: "exit"; code: number | null };

/** What a tab runs instead of a shell to type in. */
export type TabRun = { kind: "command"; command: string; folder: string } | { kind: "setup" };

type SpawnError = { kind: "missing"; program: string } | { kind: "failed"; message: string };

export type ShellState =
  | { kind: "idle" }
  | { kind: "running" }
  | { kind: "exited"; code: number | null }
  | { kind: "missing"; program: string };

export interface SessionTerminal {
  readonly id: string;
  readonly sessionId: string;
  readonly element: HTMLDivElement;
  readonly term: Terminal;
  readonly search: SearchAddon;
  /** Set for a tab that runs one command and ends. */
  readonly run: TabRun | null;
  state: Accessor<ShellState>;
  /** The first local address a command of its own printed. */
  address: Accessor<string | null>;
  /** What Find starts with, or null while it's closed. */
  finding: Accessor<string | null>;
  setFinding(text: string | null): void;
  copySelection(): void;
  /** Puts lines in the message box: what is selected, or the end of the output. */
  sendToClaude(): void;
  /** Starts it without showing it, which is `unseen` when no window shows it either. */
  begin(unseen?: boolean): void;
  /** The end of the output, once all of it arrived. */
  lastOutput(): Promise<string>;
  /** Puts the terminal on screen inside `host`, starting its shell the first time. */
  show(host: HTMLElement): void;
  fit(): void;
  restart(): void;
  clear(): void;
  focus(): void;
  /** Whether anything was typed into this shell. */
  used(): boolean;
}

const open = new Map<string, SessionTerminal>();
/** The size of the last one on screen, which others start with until they are shown. */
let usual: { cols?: number; rows?: number } = {};

const report = (what: string) => (error: unknown) => console.error(`[terminal] ${what}`, error);

function create(place: SessionPlace, tab: TerminalTab, run: TabRun | null = null): SessionTerminal {
  const element = document.createElement("div");
  element.className = "terminal-screen";
  const term = new Terminal({
    ...usual,
    fontFamily: '"Cascadia Mono", "Cascadia Code", Consolas, monospace',
    fontSize: terminalSettings.value().textSize,
    lineHeight: 1.25,
    scrollback: SCROLLBACK,
    cursorBlink: true,
    allowProposedApi: true,
    theme: terminalTheme(),
  });
  const fitAddon = new FitAddon();
  const search = new SearchAddon();
  term.loadAddon(fitAddon);
  term.loadAddon(search);

  const [state, setState] = createSignal<ShellState>({ kind: "idle" });
  const [finding, setFinding] = createSignal<string | null>(null);
  const [address, setAddress] = createSignal<string | null>(null);
  const { id } = tab;
  const { sessionId } = place;
  const shell = () => terminalTabs.of(sessionId).tabs.find((other) => other.id === id)?.shell ?? tab.shell;
  let opened = false;
  let joining = false;
  let replaying = false;
  let used = false;
  // Its first question comes before any window shows it, so nobody else answers.
  let unanswered = false;
  let prompt: { line: IMarker; x: number } | undefined;
  let typed: string | null = null;

  watchAddresses(term, {
    port: place.port,
    open: (url) => void executeCommand("terminal.openPreview", { url }).catch(report("could not open the preview")),
    found(url) {
      if (run) return void setAddress((first) => first ?? url);
      const onScreen = element.isConnected && element.offsetParent !== null;
      if (!onScreen) events.emit("terminal.address", { sessionId, url, branch: place.branch });
    },
  });

  let listening: Channel<TerminalEvent> | undefined;
  const listen = (replays = false) => {
    let clean = !replays;
    const events = new Channel<TerminalEvent>();
    listening = events;
    events.onmessage = (event) => {
      if (listening !== events) return;
      if (event.kind === "output") {
        if (!clean) term.reset();
        else return term.write(event.data);
        clean = true;
        replaying = true;
        term.write(event.data, () => (replaying = false));
      } else {
        busy.unwatch(id);
        setState({ kind: "exited", code: event.code });
      }
    };
    return events;
  };

  /** Shows a shell that another window started. False when there is none to show. */
  const join = async () => {
    const before = listening;
    const events = listen(true);
    const joined = await invoke<boolean>("attach_terminal", { id, onEvent: events });
    if (!joined) {
      listening = before;
      return false;
    }
    used = true;
    setState({ kind: "running" });
    const { cols, rows } = term;
    await invoke("resize_terminal", { id, cols, rows });
    watchBusy();
    return true;
  };

  const watchBusy = () => {
    // wsl.exe always has a helper process, so it would look busy forever.
    if (state().kind === "running" && !run && !isWsl(shell())) busy.watch(id, named);
  };

  const start = () => {
    const events = listen();
    used = false;
    prompt = undefined;
    setAddress(null);
    setState({ kind: "running" });
    invoke("spawn_terminal", {
      request: { id, shell: shell(), cwd: tab.cwd, port: place.port, cols: term.cols, rows: term.rows, run },
      onEvent: events,
    })
      .then(() => {
        watchBusy();
      })
      .catch((error: SpawnError | string) => {
        if (typeof error === "object" && error.kind === "missing") return setState(error);
        term.write(`\r\n\x1b[31m${typeof error === "object" ? error.message : error}\x1b[0m\r\n`);
        setState({ kind: "exited", code: null });
      });
  };

  const named = (program: string) =>
    terminalTabs.change(sessionId, id, { command: typed ?? programName(program).slice(0, 40) });

  /** Remembers the line typed at the prompt, as its command may give the tab its name. */
  const follow = (data: string) => {
    if (data === "\x03" || data === "\f") {
      prompt?.line.dispose();
      prompt = undefined;
      return;
    }
    if (run || busy.program(id)) return;
    const buffer = term.buffer.active;
    if (buffer.type !== "normal") return;
    if (!prompt) {
      const line = term.registerMarker(0);
      if (line) prompt = { line, x: buffer.cursorX };
    }
    if (!data.includes("\r")) return;
    typed = prompt ? commandName(textFrom(term, prompt.line.line, prompt.x)) : null;
    prompt?.line.dispose();
    prompt = undefined;
  };

  // The browser's own paste event needs no clipboard permission; xterm pastes from it unless a
  // multi-line paste is held back here to ask first.
  element.addEventListener(
    "paste",
    (e) => {
      const text = e.clipboardData?.getData("text/plain") ?? "";
      const lines = lineCount(text);
      if (lines < 2) return;
      e.preventDefault();
      e.stopImmediatePropagation();
      void askConfirm({
        title: `Paste ${lines} lines?`,
        body: "Each line runs as soon as it reaches the shell.",
        action: "Paste",
      }).then((sure) => {
        if (sure) term.paste(text);
        term.focus();
      });
    },
    { capture: true },
  );

  const copySelection = () => {
    const selected = term.getSelection();
    if (selected) void navigator.clipboard.writeText(selected).catch(report("copy failed"));
  };

  const sendToClaude = () => {
    const text = tidyLines(term.getSelection() || lastLines(term, MOST_LINES));
    const current = terminalTabs.of(sessionId).tabs.find((other) => other.id === id);
    if (!text || !current) return;
    term.clearSelection();
    executeCommand("session.attachLines", { sessionId, terminal: tabName(current), text }).catch(
      report("could not add the lines to the message"),
    );
  };

  term.attachCustomKeyEventHandler((e) => {
    const action = terminalKey(e, term.hasSelection());
    if (action === "shell") return true;
    if (action === "app" || action === "paste") return false;
    e.preventDefault();
    if (e.type !== "keydown") return false;
    if (action === "copy") {
      copySelection();
      term.clearSelection();
    } else if (action === "send") sendToClaude();
    else setFinding("");
    return false;
  });
  // A shell's question gets one answer, though every window that shows it would give one.
  const answers = () => !replaying && !ownWindows.all().some((window) => window.sessionId === sessionId);
  term.onData((data) => {
    if (isReply(data)) {
      if (!unanswered && !answers()) return;
      unanswered = false;
    } else {
      follow(data);
      used = true;
      if (/[\r\n\x03]/.test(data)) filledIn.stop(id);
    }
    if (state().kind === "running") invoke("write_terminal", { id, data }).catch(report("write failed"));
  });
  term.onResize(({ cols, rows }) => {
    if (state().kind === "running") invoke("resize_terminal", { id, cols, rows }).catch(report("resize failed"));
  });

  const fit = () => {
    // A hidden or detached pane measures 0, which would shrink the shell to one column.
    if (!opened || !element.isConnected || !element.clientWidth || !element.clientHeight) return;
    fitAddon.fit();
    usual = { cols: term.cols, rows: term.rows };
  };

  return {
    id,
    sessionId,
    element,
    term,
    search,
    run,
    state,
    address,
    finding,
    setFinding,
    copySelection,
    sendToClaude,
    begin(unseen = false) {
      if (state().kind !== "idle" || joining) return;
      unanswered = unseen;
      start();
    },
    lastOutput: () => new Promise((resolve) => term.write("", () => resolve(tidyLines(lastLines(term, MOST_LINES))))),
    show(host) {
      if (element.parentElement !== host) host.append(element);
      if (!opened) {
        term.open(element);
        try {
          const webgl = new WebglAddon();
          webgl.onContextLoss(() => webgl.dispose());
          term.loadAddon(webgl);
        } catch {
          // The DOM renderer xterm falls back to is slower but fine.
        }
        opened = true;
      }
      fit();
      if (state().kind === "running") {
        // Another window may have given it another size.
        const { cols, rows } = term;
        invoke("resize_terminal", { id, cols, rows }).catch(report("resize failed"));
      }
      if (state().kind === "running" || state().kind === "missing" || joining) return;
      joining = true;
      void join()
        .catch(() => false)
        .then((joined) => {
          joining = false;
          if (!joined && state().kind === "idle") start();
        });
    },
    fit,
    restart() {
      term.write("\r\n");
      start();
      term.focus();
    },
    clear() {
      // An idle shell redraws its own prompt, so its idea of the screen stays right.
      if (state().kind === "running" && !run && !busy.program(id) && shell() !== "cmd") {
        invoke("write_terminal", { id, data: "\f" }).catch(report("write failed"));
        term.write("\x1b[3J");
      } else term.clear();
      term.focus();
    },
    focus: () => term.focus(),
    used: () => used,
  };
}

/** The last lines of the output, with a line that wrapped as one. */
function lastLines(term: Terminal, most: number) {
  const buffer = term.buffer.active;
  const lines: string[] = [];
  let part = "";
  for (let y = buffer.baseY + buffer.cursorY; y >= 0 && lines.length < most; y--) {
    const line = buffer.getLine(y);
    if (!line) continue;
    part = line.translateToString(!part) + part;
    if (line.isWrapped) continue;
    lines.unshift(part);
    part = "";
  }
  return lines.join("\n");
}

export const wholeOutput = (term: Terminal) => tidyLines(lastLines(term, SCROLLBACK));

/** What a terminal of this window shows, or null when it never ran here. */
export async function ownOutput(id: string): Promise<string | null> {
  const terminal = open.get(id);
  if (!terminal || terminal.state().kind === "idle" || terminal.state().kind === "missing") return null;
  await new Promise<void>((done) => terminal.term.write("", done));
  return wholeOutput(terminal.term);
}

/** What is typed from a place in the buffer on, without the greyed suggestion a shell may show after it. */
function textFrom(term: Terminal, row: number, x: number) {
  const buffer = term.buffer.active;
  let text = "";
  for (let y = Math.max(row, 0); y <= buffer.baseY + buffer.cursorY; y++) {
    const line = buffer.getLine(y);
    if (!line || (y > row && !line.isWrapped)) break;
    for (let column = y === row ? x : 0; column < line.length; column++) {
      const cell = line.getCell(column);
      if (cell && !cell.isDim()) text += cell.getChars() || (cell.getWidth() ? " " : "");
    }
  }
  return text;
}

export function terminalFor(place: SessionPlace, tab: TerminalTab) {
  let terminal = open.get(tab.id);
  if (!terminal) {
    terminal = create(place, tab);
    open.set(tab.id, terminal);
  }
  return terminal;
}

export const terminalState = (id: string): ShellState => open.get(id)?.state() ?? { kind: "idle" };

export function openTab(place: SessionPlace, shell = shells.preferred()) {
  if (terminalTabs.of(place.sessionId).tabs.length >= MAX_TABS) return null;
  return terminalTabs.add(place.sessionId, { shell, cwd: place.cwd });
}

/**
 * Runs a command, or a shell without one, in a tab of its own and without opening the terminal pane.
 * In the background, the tab on screen stays there. A shell starts once it is shown or told to begin.
 * Null when no more tabs fit.
 */
export function openRun(
  place: SessionPlace,
  name: string,
  run: TabRun | null,
  background = false,
): SessionTerminal | null {
  const { sessionId, cwd } = place;
  if (terminalTabs.of(sessionId).tabs.length >= MAX_TABS) return null;
  return batch(() => {
    const command = run?.kind === "command" ? commandName(run.command) : null;
    const shell = run ? POWERSHELL : shells.preferred();
    const tab = terminalTabs.add(sessionId, { shell, cwd, name, command }, background);
    const terminal = create(place, tab, run);
    open.set(tab.id, terminal);
    if (run) terminal.begin(background);
    return terminal;
  });
}

export const tabRun = (id: string) => open.get(id)?.run ?? null;

export const tabIsOpen = (sessionId: string, id: string) =>
  terminalTabs.of(sessionId).tabs.some((tab) => tab.id === id);

export const showTab = (sessionId: string, id: string) => terminalTabs.show(sessionId, id);

/** Ends and closes a tab without asking. */
export function dropTab(sessionId: string, id: string) {
  const onScreen = open.get(id)?.element.isConnected;
  end(id);
  terminalTabs.close(sessionId, id);
  if (onScreen && !terminalTabs.of(sessionId).tabs.length) workspace.close("terminal");
}

export function retheme() {
  const theme = terminalTheme();
  for (const terminal of open.values()) terminal.term.options.theme = theme;
}

createRoot(() =>
  createEffect(
    on(
      () => terminalSettings.value().textSize,
      (size) => {
        for (const terminal of open.values()) {
          terminal.term.options.fontSize = size;
          terminal.fit();
        }
      },
      { defer: true },
    ),
  ),
);

function end(id: string) {
  const terminal = open.get(id);
  if (!terminal) return;
  open.delete(id);
  busy.unwatch(id);
  readable.stop(id);
  filledIn.stop(id);
  invoke("kill_terminal", { id }).catch(report("kill failed"));
  terminal.term.dispose();
  terminal.element.remove();
}

async function stillRuns(tab: TerminalTab): Promise<string | null> {
  if (terminalState(tab.id).kind !== "running") return null;
  if (isWsl(tab.shell)) {
    return open.get(tab.id)?.used()
      ? `Tenhand can't see whether something still runs in ${shellName(tab.shell)}.`
      : null;
  }
  const program = await busy.check(tab.id);
  if (!program) return null;
  return `${(busy.program(tab.id) && tab.command) || programName(program)} still runs in it.`;
}

export const tabName = (tab: TerminalTab) => tab.name ?? tab.command ?? shellName(tab.shell);

export async function closeTab(sessionId: string, tab: TerminalTab) {
  const running = terminalSettings.value().askBeforeClosing ? await stillRuns(tab) : null;
  if (running) {
    const sure = await askConfirm({ title: `Close “${tabName(tab)}”?`, body: running, action: "Stop and close" });
    if (!sure) return;
  }
  dropTab(sessionId, tab.id);
}

export function closeSession(sessionId: string) {
  for (const tab of terminalTabs.of(sessionId).tabs) {
    end(tab.id);
    terminalTabs.close(sessionId, tab.id);
  }
}
