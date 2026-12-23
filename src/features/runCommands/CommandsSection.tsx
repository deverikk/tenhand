import { invoke } from "@tauri-apps/api/core";
import { createSignal, For, onCleanup, Show } from "solid-js";
import type { SettingsSectionProps } from "../../core";
import { matchesQuery, SettingRow } from "../../ui/SettingRow";
import { currentProject, projectFor } from "../session";
import { PlusIcon } from "../terminal/icons";
import { lookAt } from "./commandActions";
import { commandStore } from "./commandStore";
import { lineText } from "./commandText";
import { openDialog } from "./dialogs";
import { MoveIcon } from "./icons";
import "./RunCommands.css";

/** Moving a row by its handle. It lands where it's dropped. */
function createRowDrag(list: () => HTMLElement, onDrop: (name: string, index: number) => void) {
  const [moving, setMoving] = createSignal<string | null>(null);
  const [target, setTarget] = createSignal<number | null>(null);
  const onMove = (e: PointerEvent) => {
    const others = [...list().querySelectorAll<HTMLElement>("[data-command]")].filter(
      (row) => row.dataset.command !== moving(),
    );
    const above = (row: HTMLElement) => {
      const box = row.getBoundingClientRect();
      return box.top + box.height / 2 < e.clientY;
    };
    setTarget(others.filter(above).length);
  };
  const stop = () => {
    setMoving(null);
    setTarget(null);
    removeEventListener("pointermove", onMove);
    removeEventListener("pointerup", onUp);
    removeEventListener("pointercancel", stop);
  };
  const onUp = () => {
    const name = moving();
    const index = target();
    stop();
    if (name !== null && index !== null) onDrop(name, index);
  };
  onCleanup(stop);
  return {
    moving,
    target,
    start(e: PointerEvent, name: string) {
      if (e.button !== 0) return;
      setMoving(name);
      addEventListener("pointermove", onMove);
      addEventListener("pointerup", onUp);
      addEventListener("pointercancel", stop);
    },
  };
}

export function CommandsSection(props: SettingsSectionProps) {
  let list!: HTMLDivElement;
  const folder = currentProject.folder;
  lookAt(folder);
  const [problem, setProblem] = createSignal("");
  const attempt = (work: Promise<unknown>) => {
    setProblem("");
    return work.catch((error) => void setProblem(String(error)));
  };
  const commands = () => commandStore.of(folder());
  const move = (name: string, index: number) => {
    if (commands().findIndex((command) => command.name === name) !== index) {
      return attempt(commandStore.move(folder(), name, index));
    }
  };
  const drag = createRowDrag(
    () => list,
    (name, index) => void move(name, index),
  );
  const marked = (name: string) => {
    const at = drag.target();
    if (at === null) return null;
    const others = commands().filter((command) => command.name !== drag.moving());
    if (others[at]?.name === name) return "before";
    return at === others.length && others.at(-1)?.name === name ? "after" : null;
  };
  const moveByKey = async (e: KeyboardEvent, name: string, index: number) => {
    const step = e.key === "ArrowDown" ? 1 : e.key === "ArrowUp" ? -1 : 0;
    if (!step) return;
    e.preventDefault();
    const to = index + step;
    if (to < 0 || to >= commands().length) return;
    await move(name, to);
    list.querySelector<HTMLElement>(`[data-command="${CSS.escape(name)}"] .launch-move`)?.focus();
  };
  const editFile = (command: "edit_setup_script" | "edit_checks") => void attempt(invoke(command, { repo: folder() }));
  const shown = () =>
    commands().filter((command) => matchesQuery(props.query, command.name, command.command, "commands"));

  return (
    <Show when={folder()} fallback={<p class="launch-hint">Open a project to save commands for it.</p>}>
      <p class="launch-hint launch-project">
        For {projectFor(folder()).name}. Kept in .tenhand/project.json, so your team has them as well.
      </p>
      <Show when={problem() || commandStore.problem(folder())}>
        {(text) => (
          <p class="launch-hint bad" role="alert">
            {text()}
          </p>
        )}
      </Show>
      <div ref={list}>
        <For each={shown()}>
          {(command, index) => (
            <div
              class="setting-row launch-saved"
              classList={{
                moving: drag.moving() === command.name,
                before: marked(command.name) === "before",
                after: marked(command.name) === "after",
              }}
              data-command={command.name}
            >
              <span class="setting-text">
                <span class="setting-label">{command.name}</span>
                <span class="setting-description">
                  {lineText(command)}
                  {command.allowed ? "" : " · asks before it runs"}
                </span>
              </span>
              <button
                type="button"
                class="launch-button"
                aria-label={`Edit ${command.name}`}
                onClick={() => openDialog({ kind: "edit", folder: folder(), was: command })}
              >
                Edit
              </button>
              <Show when={!props.query.trim()}>
                <button
                  type="button"
                  class="launch-move"
                  aria-label={`Move ${command.name}`}
                  data-tip="Drag, or press ↑ and ↓. Start runs the first one"
                  onPointerDown={(e) => drag.start(e, command.name)}
                  onKeyDown={(e) => void moveByKey(e, command.name, index())}
                >
                  <MoveIcon />
                </button>
              </Show>
            </div>
          )}
        </For>
      </div>
      <Show when={!props.query.trim() && !commandStore.problem(folder())}>
        <div class="setting-row launch-add">
          <button
            type="button"
            class="launch-button"
            onClick={() => openDialog({ kind: "edit", folder: folder(), was: null })}
          >
            <PlusIcon />
            Add a command
          </button>
          <button
            type="button"
            class="launch-button quiet"
            onClick={() => openDialog({ kind: "suggest", folder: folder() })}
          >
            Find them for me
          </button>
        </div>
      </Show>
      <SettingRow query={props.query} label="Setup script" description="Runs in every new worktree">
        <button type="button" class="launch-button" onClick={() => editFile("edit_setup_script")}>
          Edit
        </button>
      </SettingRow>
      <SettingRow query={props.query} label="Checks" description="What a task must pass before it reaches Review">
        <button type="button" class="launch-button" onClick={() => editFile("edit_checks")}>
          Edit
        </button>
      </SettingRow>
    </Show>
  );
}
