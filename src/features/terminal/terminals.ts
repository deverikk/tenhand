import { createSignal, type Accessor } from "solid-js";
import { Channel, invoke } from "@tauri-apps/api/core";
import { Terminal } from "@xterm/xterm";
import { FitAddon } from "@xterm/addon-fit";
import { SearchAddon } from "@xterm/addon-search";
import { WebglAddon } from "@xterm/addon-webgl";
import { events, executeCommand } from "../../core";
import { askConfirm } from "../../ui/confirm";
import type { SessionPlace } from "../session/feature";
import { watchAddresses } from "./addresses";
import { lineCount, terminalKey } from "./keys";
import { terminalTheme } from "./theme";
import "@xterm/xterm/css/xterm.css";

const SCROLLBACK = 10_000;

type TerminalEvent = { kind: "output"; data: string } | { kind: "exit"; code: number | null };

export type ShellState = { kind: "idle" } | { kind: "running" } | { kind: "exited"; code: number | null };

export interface SessionTerminal {
  readonly place: SessionPlace;
  readonly element: HTMLDivElement;
  readonly term: Terminal;
  readonly search: SearchAddon;
  state: Accessor<ShellState>;
  finding: Accessor<boolean>;
  setFinding(open: boolean): void;
  /** Puts the terminal on screen inside `host`, starting its shell the first time. */
  show(host: HTMLElement): void;
  fit(): void;
  restart(): void;
  focus(): void;
}

const open = new Map<string, SessionTerminal>();

const report = (what: string) => (error: unknown) => console.error(`[terminal] ${what}`, error);

function create(place: SessionPlace): SessionTerminal {
  const element = document.createElement("div");
  element.className = "terminal-screen";
  const term = new Terminal({
    fontFamily: '"Cascadia Mono", "Cascadia Code", Consolas, monospace',
    fontSize: 12,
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
  const [finding, setFinding] = createSignal(false);
  const id = place.sessionId;
  let opened = false;

  watchAddresses(term, {
    port: place.port,
    open: (url) => void executeCommand("terminal.openPreview", { url }).catch(report("could not open the preview")),
    found(url) {
      const onScreen = element.isConnected && element.offsetParent !== null;
      if (!onScreen) events.emit("terminal.address", { sessionId: id, url, branch: place.branch });
    },
  });

  const start = () => {
    const events = new Channel<TerminalEvent>();
    events.onmessage = (event) => {
      if (event.kind === "output") term.write(event.data);
      else setState({ kind: "exited", code: event.code });
    };
    setState({ kind: "running" });
    invoke("spawn_terminal", {
      request: { id, cwd: place.cwd, port: place.port, cols: term.cols, rows: term.rows },
      onEvent: events,
    }).catch((error) => {
      term.write(`\r\n\x1b[31m${String(error)}\x1b[0m\r\n`);
      setState({ kind: "exited", code: null });
    });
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

  term.attachCustomKeyEventHandler((e) => {
    const action = terminalKey(e, term.hasSelection());
    if (action === "shell") return true;
    if (action === "app" || action === "paste") return false;
    e.preventDefault();
    if (e.type !== "keydown") return false;
    if (action === "copy") {
      const selected = term.getSelection();
      if (selected) void navigator.clipboard.writeText(selected).catch(report("copy failed"));
      term.clearSelection();
    } else setFinding(true);
    return false;
  });
  term.onData((data) => {
    if (state().kind === "running") invoke("write_terminal", { id, data }).catch(report("write failed"));
  });
  term.onResize(({ cols, rows }) => {
    if (state().kind === "running") invoke("resize_terminal", { id, cols, rows }).catch(report("resize failed"));
  });

  const fit = () => {
    // A hidden or detached pane measures 0, which would shrink the shell to one column.
    if (!opened || !element.isConnected || !element.clientWidth || !element.clientHeight) return;
    fitAddon.fit();
  };

  return {
    place,
    element,
    term,
    search,
    state,
    finding,
    setFinding,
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
      if (state().kind === "idle") start();
    },
    fit,
    restart() {
      term.write("\r\n");
      start();
      term.focus();
    },
    focus: () => term.focus(),
  };
}

export function terminalFor(place: SessionPlace) {
  let terminal = open.get(place.sessionId);
  if (!terminal) {
    terminal = create(place);
    open.set(place.sessionId, terminal);
  }
  return terminal;
}

export function retheme() {
  const theme = terminalTheme();
  for (const terminal of open.values()) terminal.term.options.theme = theme;
}

export function closeTerminal(sessionId: string) {
  const terminal = open.get(sessionId);
  if (!terminal) return;
  open.delete(sessionId);
  invoke("kill_terminal", { id: sessionId }).catch(report("kill failed"));
  terminal.term.dispose();
  terminal.element.remove();
}
