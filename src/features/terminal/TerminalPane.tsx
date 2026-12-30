import { invoke } from "@tauri-apps/api/core";
import { createMemo, createSignal, Match, onCleanup, onMount, Show, Switch } from "solid-js";
import { events, executeCommand, ownWindow, ownWindows, type PaneProps } from "../../core";
import { EmptyState } from "../../ui/EmptyState";
import { Strip } from "../../ui/Strip";
import { commandActions, lookAt } from "../runCommands";
import { SessionMenu, type MenuAction } from "../session";
import type { SessionPlace } from "../session/feature";
import { EyeIcon, TerminalIcon } from "./icons";
import { filledIn, readable } from "./readable";
import { terminalSettings } from "./settings";
import { isWsl, mountedPath, POWERSHELL, shellName } from "./shells";
import type { TerminalTab } from "./tabs";
import { terminalTabs } from "./tabStore";
import { SelectionBar } from "./SelectionBar";
import { TabStrip } from "./TabStrip";
import { openTab, terminalFor, type SessionTerminal } from "./terminals";
import { findColors } from "./theme";
import "./TerminalPane.css";

let shown: SessionTerminal | undefined;

/** The terminal on screen, for the toggle shortcut. */
export const shownTerminal = () => shown;

const folderName = (path: string | null) => path?.split(/[\\/]/).filter(Boolean).pop() ?? null;

export function TerminalPane(_props: PaneProps) {
  const [place, setPlace] = createSignal<SessionPlace | null | undefined>(undefined);
  const refresh = () =>
    executeCommand<SessionPlace | null>("session.place")
      .then((next) => setPlace((previous) => (previous?.sessionId === next?.sessionId ? previous : next)))
      .catch(() => setPlace(null));
  onMount(() => {
    void refresh();
    const viewed = events.on("session.viewed", () => void refresh());
    onCleanup(() => viewed.dispose());
  });

  return (
    <Switch>
      <Match when={place() && ownWindows.has(place()!.sessionId, "terminal")}>
        <EmptyState
          class="terminal-empty"
          icon={<TerminalIcon />}
          title="In its own window"
          body="This session's terminal is in a window of its own."
          action={
            <button
              type="button"
              class="empty-state-button"
              onClick={() => ownWindows.focus(place()!.sessionId, "terminal")}
            >
              Show it
            </button>
          }
        />
      </Match>
      <Match when={place()} keyed>
        {(current) => <SessionTerminalView place={current} />}
      </Match>
      <Match when={place() === null}>
        <EmptyState
          class="terminal-empty"
          icon={<TerminalIcon />}
          title="No session open"
          body="Open a session, and its terminal opens in the folder it works in."
        />
      </Match>
    </Switch>
  );
}

function SessionTerminalView(props: { place: SessionPlace }) {
  const state = () => terminalTabs.of(props.place.sessionId);
  if (!state().tabs.length) openTab(props.place);
  lookAt(() => props.place.cwd);
  const activeId = createMemo(() => state().active);
  const active = () => state().tabs.find((tab) => tab.id === activeId());
  const where = () => props.place.branch ?? folderName(props.place.cwd);
  const chip = () => [where(), props.place.port ? `PORT ${props.place.port}` : null].filter(Boolean).join(" · ");

  return (
    <div class="terminal-pane">
      <TabStrip place={props.place} commands={ownWindow ? [] : commandActions(props.place, true)}>
        <Show when={chip()}>
          <span class="terminal-chip">{chip()}</span>
        </Show>
      </TabStrip>
      <Show when={activeId()} keyed>
        <TabView place={props.place} tab={active()!} />
      </Show>
    </div>
  );
}

const [readNotes, setReadNotes] = createSignal<ReadonlySet<string>>(new Set());

function noteFor(tab: TerminalTab): string | null {
  if (terminalTabs.fromBefore(tab.id) && tab.command) {
    return `Back in its folder. ${tab.command} stopped when Tenhand closed.`;
  }
  const mounted = isWsl(tab.shell) && tab.cwd ? mountedPath(tab.cwd) : null;
  return mounted && `This folder is ${mounted} in ${shellName(tab.shell)}. Files there are slower to read.`;
}

function TabView(props: { place: SessionPlace; tab: TerminalTab }) {
  const { tab } = props;
  const terminal = terminalFor(props.place, tab);
  let host!: HTMLDivElement;
  const note = () => (readNotes().has(tab.id) ? null : noteFor(tab));

  const [menuAt, setMenuAt] = createSignal<{ x: number; y: number } | null>(null);
  const menuActions = (): MenuAction[] => [
    {
      label: "Copy",
      shortcut: "Ctrl+Shift+C",
      disabledReason: terminal.term.hasSelection() ? undefined : "Nothing is selected",
      run: terminal.copySelection,
    },
    {
      label: "Paste",
      shortcut: "Ctrl+V",
      run: () => void invoke("edit_page", { edit: "paste" }).catch((error) => console.error("[terminal]", error)),
    },
    { label: "Send to Claude", separated: true, run: terminal.sendToClaude },
    { label: "Find", shortcut: "Ctrl+F", run: () => terminal.setFinding("") },
    { label: "Clear", separated: true, run: terminal.clear },
  ];

  onMount(() => {
    shown = terminal;
    terminal.show(host);
    const observer = new ResizeObserver(() => terminal.fit());
    observer.observe(host);
    onCleanup(() => {
      observer.disconnect();
      if (shown === terminal) shown = undefined;
      terminal.element.remove();
    });
  });

  const exit = () => {
    const state = terminal.state();
    return state.kind === "exited" ? state : null;
  };
  const missing = () => {
    const state = terminal.state();
    return state.kind === "missing" ? state : null;
  };
  const dismiss = () => setReadNotes((read) => new Set(read).add(tab.id));
  const usePowerShell = () => {
    dismiss();
    terminalTabs.change(props.place.sessionId, tab.id, { shell: POWERSHELL });
    if (terminalSettings.value().shell === tab.shell) terminalSettings.update({ shell: POWERSHELL });
    terminal.restart();
  };

  return (
    <div class="terminal-body">
      <Show when={note()}>
        {(text) => (
          <div class="terminal-note">
            <span>{text()}</span>
            <button
              type="button"
              class="terminal-find-button"
              aria-label="Dismiss"
              onClick={() => {
                dismiss();
                terminal.focus();
              }}
            >
              <svg viewBox="0 0 16 16" aria-hidden="true">
                <path d="m4.5 4.5 7 7m0-7-7 7" />
              </svg>
            </button>
          </div>
        )}
      </Show>
      <Show when={missing()}>
        {(gone) => (
          <div class="terminal-missing">
            <Strip
              failed
              title={`Couldn't start ${shellName(tab.shell)}`}
              body={`${gone().program} isn't there any more`}
            >
              <button type="button" class="strip-button" onClick={usePowerShell}>
                Use PowerShell
              </button>
            </Strip>
          </div>
        )}
      </Show>
      <Show when={readable.has(tab.id)}>
        <div class="terminal-missing">
          <Strip icon={<EyeIcon />} title="Claude can read this tab" body="In this session">
            <button type="button" class="strip-button" onClick={() => readable.stop(tab.id)}>
              Stop
            </button>
          </Strip>
        </div>
      </Show>
      <div
        class="terminal-host"
        ref={host}
        onContextMenu={(e) => {
          e.preventDefault();
          setMenuAt({ x: e.clientX, y: e.clientY });
        }}
      />
      <Show when={menuAt()}>
        {(at) => (
          <SessionMenu
            label="Terminal"
            at={at()}
            actions={menuActions()}
            onClose={(refocus) => {
              setMenuAt(null);
              if (refocus) terminal.focus();
            }}
          />
        )}
      </Show>
      <Show when={filledIn.has(tab.id)}>
        <div class="terminal-exit terminal-filled" role="status">
          <span>Claude filled this in. Press Enter to run it.</span>
          <button
            type="button"
            class="terminal-find-button"
            aria-label="Dismiss"
            onClick={() => {
              filledIn.stop(tab.id);
              terminal.focus();
            }}
          >
            <svg viewBox="0 0 16 16" aria-hidden="true">
              <path d="m4.5 4.5 7 7m0-7-7 7" />
            </svg>
          </button>
        </div>
      </Show>
      <SelectionBar terminal={terminal} />
      <Show when={terminal.finding() !== null}>
        <FindBox terminal={terminal} />
      </Show>
      <Show when={exit()}>
        {(ended) => (
          <div class="terminal-exit" classList={{ failed: ended().code !== 0 }} role="status">
            <Show when={ended().code !== 0}>
              <svg class="terminal-exit-mark" viewBox="0 0 10 10" aria-hidden="true">
                <path d="M5 .8 9.2 5 5 9.2.8 5z" />
              </svg>
            </Show>
            <span>
              {ended().code === 0
                ? "Done"
                : ended().code === null
                  ? "The shell stopped"
                  : `Exited with code ${ended().code}`}
            </span>
            <button type="button" class="terminal-exit-action" onClick={() => terminal.restart()}>
              Restart
            </button>
            <Show when={ended().code}>
              <button type="button" class="terminal-exit-action primary" onClick={() => terminal.sendToClaude()}>
                Send to Claude
              </button>
            </Show>
          </div>
        )}
      </Show>
    </div>
  );
}

function FindBox(props: { terminal: SessionTerminal }) {
  const { search, term } = props.terminal;
  const [query, setQuery] = createSignal(props.terminal.finding() ?? "");
  const [results, setResults] = createSignal<{ index: number; count: number } | null>(null);
  let input!: HTMLInputElement;

  const options = () => ({ decorations: findColors() });
  const next = () => query() && search.findNext(query(), options());
  const previous = () => query() && search.findPrevious(query(), options());
  const close = () => {
    search.clearDecorations();
    props.terminal.setFinding(null);
    term.focus();
  };

  onMount(() => {
    input.focus();
    const changed = search.onDidChangeResults(({ resultIndex, resultCount }) =>
      setResults({ index: resultIndex, count: resultCount }),
    );
    if (query()) next();
    onCleanup(() => changed.dispose());
  });

  return (
    <div class="terminal-find" role="search">
      <input
        ref={input}
        class="terminal-find-input"
        type="text"
        placeholder="Find"
        aria-label="Find in terminal"
        value={query()}
        onInput={(e) => {
          setQuery(e.currentTarget.value);
          if (e.currentTarget.value) search.findNext(e.currentTarget.value, { ...options(), incremental: true });
          else {
            search.clearDecorations();
            setResults(null);
          }
        }}
        onKeyDown={(e) => {
          if (e.key === "Enter") {
            e.preventDefault();
            if (e.shiftKey) previous();
            else next();
          } else if (e.key === "Escape") {
            e.preventDefault();
            close();
          }
        }}
      />
      <span class="terminal-find-count">
        {(() => {
          const found = results();
          if (!query() || !found) return "";
          return found.count ? `${found.index + 1} of ${found.count}` : "No results";
        })()}
      </span>
      <button type="button" class="terminal-find-button" aria-label="Previous match" onClick={previous}>
        <svg viewBox="0 0 16 16" aria-hidden="true">
          <path d="m4 10 4-4 4 4" />
        </svg>
      </button>
      <button type="button" class="terminal-find-button" aria-label="Next match" onClick={next}>
        <svg viewBox="0 0 16 16" aria-hidden="true">
          <path d="m4 6 4 4 4-4" />
        </svg>
      </button>
      <button type="button" class="terminal-find-button" aria-label="Close find" onClick={close}>
        <svg viewBox="0 0 16 16" aria-hidden="true">
          <path d="m4.5 4.5 7 7m0-7-7 7" />
        </svg>
      </button>
    </div>
  );
}
