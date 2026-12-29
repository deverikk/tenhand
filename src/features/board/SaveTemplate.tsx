import { createSignal, onMount, Show } from "solid-js";
import { Portal } from "solid-js/web";
import { exitDialog } from "../../ui/motion";
import "../../ui/Confirm.css";
import { board } from "./cards";
import { templates } from "./templateStore";
import type { TemplateContent } from "./templates";
import "./StartPopover.css";
import "./TaskDialog.css";

export function SaveTemplate(props: { content: TemplateContent; leavesOut: boolean; onClose(): void }) {
  let dialog!: HTMLDivElement;
  let nameInput!: HTMLInputElement;
  const returnTo = document.activeElement as HTMLElement | null;
  const [name, setName] = createSignal("");
  const [inProject, setInProject] = createSignal(!!board.project());
  const [busy, setBusy] = createSignal(false);
  const [error, setError] = createSignal("");

  onMount(() => nameInput.focus());

  const close = () => {
    props.onClose();
    returnTo?.focus();
  };
  const save = async () => {
    if (!name().trim() || busy()) return;
    setBusy(true);
    try {
      await templates.save(name().trim(), inProject(), props.content);
      close();
    } catch (reason) {
      setError(String(reason));
      setBusy(false);
    }
  };

  const onKeyDown = (e: KeyboardEvent) => {
    if (e.key === "Escape") close();
    else if (e.key === "Enter" && e.target === nameInput) void save();
    else if (e.key === "Tab") {
      const stops = [...dialog.querySelectorAll<HTMLElement>("input, button:not(:disabled)")];
      const index = stops.indexOf(document.activeElement as HTMLElement);
      stops[(index + (e.shiftKey ? -1 : 1) + stops.length) % stops.length]?.focus();
    } else return;
    e.preventDefault();
    e.stopPropagation();
  };

  return (
    <Portal>
      <div class="confirm-layer" ref={exitDialog} onKeyDown={onKeyDown}>
        <div class="confirm-scrim" onPointerDown={close} />
        <div class="confirm" role="dialog" aria-modal="true" aria-labelledby="save-template-title" ref={dialog}>
          <h2 id="save-template-title">Save as a template</h2>
          <div class="task-fields">
            <label class="task-field">
              <span class="task-label">Name</span>
              <input
                ref={nameInput}
                class="task-input"
                value={name()}
                placeholder="New screen"
                onInput={(e) => {
                  setName(e.currentTarget.value);
                  setError("");
                }}
              />
            </label>
            <label class="board-tick">
              <input type="checkbox" checked={inProject()} onChange={(e) => setInProject(e.currentTarget.checked)} />
              <span>
                Only in this project
                <small>
                  {inProject()
                    ? "Kept in .tenhand/tasks, so it can be shared through git"
                    : "Kept on this computer, for every project"}
                </small>
              </span>
            </label>
          </div>
          <Show when={props.leavesOut || (inProject() && props.content.permissionMode)}>
            <p>
              {[
                props.leavesOut && "Its files and links aren't saved with it.",
                inProject() && props.content.permissionMode && "In a project's template, permissions aren't followed.",
              ]
                .filter(Boolean)
                .join(" ")}
            </p>
          </Show>
          <Show when={error()}>
            <p class="task-error" role="alert">
              {error()}
            </p>
          </Show>
          <div class="confirm-foot">
            <button type="button" class="confirm-cancel" onClick={close}>
              Cancel
            </button>
            <button
              type="button"
              class="confirm-action"
              disabled={!name().trim() || busy()}
              onClick={() => void save()}
            >
              Save
            </button>
          </div>
        </div>
      </div>
    </Portal>
  );
}
