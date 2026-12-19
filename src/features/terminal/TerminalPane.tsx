import { createSignal, Match, onCleanup, onMount, Show, Switch } from "solid-js";
import { events, executeCommand, type PaneProps } from "../../core";
import { EmptyState } from "../../ui/EmptyState";
import type { SessionPlace } from "../session/feature";
import { terminalFor, type SessionTerminal } from "./terminals";
import { findColors } from "./theme";
import "./TerminalPane.css";

export function TerminalIcon() {
  return (
    <svg viewBox="0 0 16 16" aria-hidden="true">
      <path d="m3.5 5 3 3-3 3M8.5 11.5h4" />
    </svg>
  );
}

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
  const terminal = terminalFor(props.place);
  let host!: HTMLDivElement;
  const where = () => props.place.branch ?? folderName(props.place.cwd);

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

  return (
    <div class="terminal-pane">
      <Show when={where() || props.place.port}>
        <div class="terminal-bar">
          <span class="terminal-chip">
            {[where(), props.place.port ? `PORT ${props.place.port}` : null].filter(Boolean).join(" · ")}
          </span>
        </div>
      </Show>
      <div class="terminal-host" ref={host} />
      <Show when={terminal.finding()}>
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
          </div>
        )}
      </Show>
    </div>
  );
}

function FindBox(props: { terminal: SessionTerminal }) {
  const { search, term } = props.terminal;
  const [query, setQuery] = createSignal("");
  const [results, setResults] = createSignal<{ index: number; count: number } | null>(null);
  let input!: HTMLInputElement;

  const options = () => ({ decorations: findColors() });
  const next = () => query() && search.findNext(query(), options());
  const previous = () => query() && search.findPrevious(query(), options());
  const close = () => {
    search.clearDecorations();
    props.terminal.setFinding(false);
    term.focus();
  };

  onMount(() => {
    input.focus();
    const changed = search.onDidChangeResults(({ resultIndex, resultCount }) =>
      setResults({ index: resultIndex, count: resultCount }),
    );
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
