import { createSignal, For, onMount, Show, type JSX } from "solid-js";
import { executeCommand, withShortcut } from "../../core";
import { Spinner } from "../../ui/Spinner";
import { SessionMenu, type MenuAction } from "../session";
import type { SessionPlace } from "../session/feature";
import { busy } from "./busy";
import { ChevronIcon, ClearIcon, CloseIcon, EyeIcon, PlusIcon, RenameIcon, SettingsIcon, ShellIcon } from "./icons";
import { filledIn, readable } from "./readable";
import { shells } from "./settings";
import { createTabDrag } from "./tabDrag";
import { MAX_TABS, type TerminalTab } from "./tabs";
import { terminalTabs } from "./tabStore";
import { closeTab, openTab, tabName, tabRun, terminalFor, terminalState } from "./terminals";
import "./TabStrip.css";

const FULL = `${MAX_TABS} terminals is the most. Close one first`;

function TabMark(props: { id: string }) {
  const failed = () => {
    const state = terminalState(props.id);
    return state.kind === "missing" || (state.kind === "exited" && state.code !== 0);
  };
  const running = () =>
    tabRun(props.id) ? terminalState(props.id).kind === "running" : busy.program(props.id) !== undefined;
  return (
    <Show when={!failed()} fallback={<span class="terminal-tab-failed" role="img" aria-label="Failed" />}>
      <Show when={running()} fallback={<ShellIcon />}>
        <Spinner />
      </Show>
    </Show>
  );
}

function NameInput(props: { name: string; onDone(name: string | null): void }) {
  let input!: HTMLInputElement;
  let done = false;
  const finish = (name: string | null) => {
    if (done) return;
    done = true;
    props.onDone(name);
  };
  onMount(() => {
    input.focus();
    input.select();
  });
  return (
    <input
      ref={input}
      class="terminal-tab-name"
      aria-label="Terminal name"
      value={props.name}
      maxLength={40}
      size={Math.max(props.name.length, 8)}
      spellcheck={false}
      onPointerDown={(e) => e.stopPropagation()}
      onBlur={() => finish(input.value)}
      onKeyDown={(e) => {
        e.stopPropagation();
        if (e.key === "Enter") finish(input.value);
        else if (e.key === "Escape") finish(null);
      }}
    />
  );
}

export function TabStrip(props: {
  place: SessionPlace;
  /** The project's own, for the menu of new terminals. */
  commands?: MenuAction[];
  children?: JSX.Element;
}) {
  let strip!: HTMLDivElement;
  let more!: HTMLButtonElement;
  const sessionId = props.place.sessionId;
  const state = () => terminalTabs.of(sessionId);
  const [renaming, setRenaming] = createSignal<string | null>(null);
  const [menu, setMenu] = createSignal<{ at: { x: number; y: number }; tab: TerminalTab | null } | null>(null);
  const drag = createTabDrag((id, index) => terminalTabs.move(sessionId, id, index));
  const full = () => state().tabs.length >= MAX_TABS;

  const focusTab = (id: string | null) =>
    queueMicrotask(() => strip.querySelector<HTMLElement>(`[data-terminal="${id}"]`)?.focus());
  const show = (tab: TerminalTab) => {
    terminalTabs.show(sessionId, tab.id);
    terminalFor(props.place, tab).focus();
  };
  const add = (shell?: string) => {
    const tab = openTab(props.place, shell);
    if (tab) terminalFor(props.place, tab).focus();
  };
  const rename = (tab: TerminalTab, name: string | null) => {
    setRenaming(null);
    if (name !== null && name.trim() !== tabName(tab)) {
      terminalTabs.change(sessionId, tab.id, { name: name.trim() || null });
    }
    focusTab(tab.id);
  };

  const onKeyDown = (e: KeyboardEvent, tab: TerminalTab) => {
    const { tabs } = state();
    const index = tabs.findIndex(({ id }) => id === tab.id);
    const step = e.key === "ArrowRight" ? 1 : e.key === "ArrowLeft" ? -1 : 0;
    if (step && e.ctrlKey && e.shiftKey) {
      terminalTabs.move(sessionId, tab.id, index + step);
      focusTab(tab.id);
    } else if (step && !e.ctrlKey && !e.altKey && !e.shiftKey) {
      const next = tabs[(index + step + tabs.length) % tabs.length];
      terminalTabs.show(sessionId, next.id);
      focusTab(next.id);
    } else if (e.key === "F2") setRenaming(tab.id);
    else if (e.key === "Delete") void closeTab(sessionId, tab);
    else if (e.key === "Enter" || e.key === " ") show(tab);
    else return;
    e.preventDefault();
    e.stopPropagation();
  };

  const tabActions = (tab: TerminalTab): MenuAction[] => [
    { label: "Rename", icon: <RenameIcon />, shortcut: "F2", run: () => queueMicrotask(() => setRenaming(tab.id)) },
    {
      label: "Clear",
      icon: <ClearIcon />,
      run: () => {
        terminalTabs.show(sessionId, tab.id);
        terminalFor(props.place, tab).clear();
      },
    },
    { label: "Close", icon: <CloseIcon />, run: () => void closeTab(sessionId, tab) },
  ];
  const shellActions = (): MenuAction[] => [
    ...shells.found().map((shell) => ({
      label: shell.name,
      icon: <ShellIcon />,
      shortcut: shell.id === shells.preferred() ? "Default" : shell.wsl ? "WSL" : undefined,
      disabledReason: full() ? FULL : undefined,
      run: () => add(shell.id),
    })),
    ...(props.commands ?? []),
    {
      label: "Change the default…",
      icon: <SettingsIcon />,
      separated: true,
      run: () =>
        void executeCommand("settings.open", { section: "terminal" }).catch((error) =>
          console.error("[terminal] could not open the settings", error),
        ),
    },
  ];
  const openShells = async () => {
    if (menu()) return setMenu(null);
    await shells.look();
    const box = more.getBoundingClientRect();
    setMenu({ at: { x: box.left, y: box.bottom + 4 }, tab: null });
  };

  return (
    <div class="terminal-bar">
      <div class="terminal-tabs" role="tablist" aria-label="Terminals" ref={strip}>
        <For each={state().tabs}>
          {(tab) => (
            <div
              class="terminal-tab"
              classList={{
                dragged: drag.dragging() === tab.id,
                before: drag.mark(tab.id) === "before",
                after: drag.mark(tab.id) === "after",
              }}
              role="tab"
              data-terminal={tab.id}
              aria-selected={state().active === tab.id}
              tabIndex={state().active === tab.id ? 0 : -1}
              onPointerDown={(e) => renaming() !== tab.id && drag.start(e, tab.id, strip)}
              onClick={() => renaming() !== tab.id && show(tab)}
              onDblClick={() => setRenaming(tab.id)}
              onAuxClick={(e) => e.button === 1 && void closeTab(sessionId, tab)}
              onContextMenu={(e) => {
                e.preventDefault();
                setMenu({ at: { x: e.clientX, y: e.clientY }, tab });
              }}
              onKeyDown={(e) => onKeyDown(e, tab)}
            >
              <TabMark id={tab.id} />
              <Show
                when={renaming() === tab.id}
                fallback={
                  <span class="terminal-tab-text" data-tip-cut data-tip={tabName(tab)}>
                    {tabName(tab)}
                  </span>
                }
              >
                <NameInput name={tabName(tab)} onDone={(name) => rename(tab, name)} />
              </Show>
              <Show when={filledIn.has(tab.id)}>
                <span
                  class="terminal-tab-filled"
                  role="img"
                  aria-label="Waits for you"
                  data-tip="Claude filled in a command for you"
                />
              </Show>
              <Show when={readable.has(tab.id)}>
                <span
                  class="terminal-tab-read"
                  role="img"
                  aria-label="Claude can read it"
                  data-tip="Claude can read this tab"
                >
                  <EyeIcon />
                </span>
              </Show>
              <button
                type="button"
                class="terminal-tab-close"
                aria-label={`Close ${tabName(tab)}`}
                tabIndex={-1}
                onPointerDown={(e) => e.stopPropagation()}
                onDblClick={(e) => e.stopPropagation()}
                onClick={(e) => {
                  e.stopPropagation();
                  void closeTab(sessionId, tab);
                }}
              >
                <CloseIcon />
              </button>
            </div>
          )}
        </For>
      </div>
      <button
        type="button"
        class="terminal-new"
        aria-label="New terminal"
        aria-disabled={full() ? "true" : undefined}
        data-tip={full() ? FULL : withShortcut("New terminal", "terminal.new")}
        onClick={() => add()}
      >
        <PlusIcon />
      </button>
      <button
        type="button"
        class="terminal-new choose"
        ref={more}
        aria-label="Choose a shell"
        aria-haspopup="menu"
        aria-expanded={menu()?.tab === null}
        data-tip="Choose a shell"
        onClick={() => void openShells()}
      >
        <ChevronIcon />
      </button>
      {props.children}
      <Show when={menu()} keyed>
        {(shown) => (
          <SessionMenu
            label={shown.tab ? tabName(shown.tab) : "New terminal"}
            class={!shown.tab && props.commands?.length ? "launch-menu" : undefined}
            at={shown.at}
            trigger={shown.tab ? undefined : more}
            actions={shown.tab ? tabActions(shown.tab) : shellActions()}
            onClose={(refocus) => {
              setMenu(null);
              if (!refocus) return;
              if (shown.tab) focusTab(shown.tab.id);
              else more.focus();
            }}
          />
        )}
      </Show>
    </div>
  );
}
