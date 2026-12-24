import { createSignal, Show } from "solid-js";
import { SessionMenu } from "../session";
import type { SessionPlace } from "../session/feature";
import { ChevronIcon, SettingsIcon } from "../terminal/icons";
import { commandActions, lookAt } from "./commandActions";
import { commandStore } from "./commandStore";
import { lineText } from "./commandText";
import { editCommands } from "./dialogs";
import { PlayIcon, StopIcon } from "./icons";
import { commandRuns, startCommand, stopRun } from "./runs";
import "./RunCommands.css";

/** Start, and the project's other commands, for a session's header. */
export function RunControls(props: { place: SessionPlace }) {
  let more!: HTMLButtonElement;
  const [menuAt, setMenuAt] = createSignal<{ x: number; y: number } | null>(null);
  const folder = () => props.place.cwd ?? "";
  lookAt(folder);
  const first = () => commandStore.of(folder())[0];
  const running = () => {
    const run = first() && commandRuns.named(props.place.sessionId, first().name);
    return run && run.phase() !== "done" && run.phase() !== "failed" ? run : null;
  };
  const openMenu = () => {
    const box = more.getBoundingClientRect();
    setMenuAt(menuAt() ? null : { x: box.left, y: box.bottom + 6 });
  };

  return (
    <Show when={commandStore.known(folder())}>
      <Show
        when={first()}
        fallback={
          <button
            type="button"
            class="launch-button"
            data-tip={commandStore.problem(folder()) ?? "Save this project's commands, then start them here"}
            onClick={editCommands}
          >
            <PlayIcon />
            Start
          </button>
        }
      >
        {(command) => (
          <span class="launch-controls">
            <Show
              when={running()}
              fallback={
                <button
                  type="button"
                  class="launch-button primary"
                  data-tip={`${command().name}\n${lineText(command())}`}
                  onClick={() => void startCommand(props.place, command().name)}
                >
                  <PlayIcon />
                  Start
                </button>
              }
            >
              {(run) => (
                <button
                  type="button"
                  class="launch-button"
                  data-tip={`Stop “${command().name}”`}
                  onClick={() => stopRun(run())}
                >
                  <StopIcon />
                  Stop
                </button>
              )}
            </Show>
            <button
              type="button"
              class="launch-more"
              ref={more}
              aria-label="Other commands"
              aria-haspopup="menu"
              aria-expanded={Boolean(menuAt())}
              data-tip="Other commands"
              onClick={openMenu}
            >
              <ChevronIcon />
            </button>
          </span>
        )}
      </Show>
      <Show when={menuAt()}>
        {(at) => (
          <SessionMenu
            class="launch-menu"
            label="Commands"
            at={at()}
            trigger={more}
            actions={[
              ...commandActions(props.place),
              { label: "Edit commands…", icon: <SettingsIcon />, separated: true, run: editCommands },
            ]}
            onClose={(refocus) => {
              setMenuAt(null);
              if (refocus) more.focus();
            }}
          />
        )}
      </Show>
    </Show>
  );
}
