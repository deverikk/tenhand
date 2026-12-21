import { createSignal, onMount, Show } from "solid-js";
import { Portal } from "solid-js/web";
import "../../ui/Confirm.css";
import { Switch } from "../../ui/SettingRow";
import { board, type Card } from "./cards";
import "./TaskDialog.css";

export function TaskDialog(props: { card?: Card; onClose(): void }) {
  let dialog!: HTMLDivElement;
  let titleInput!: HTMLInputElement;
  const returnTo = document.activeElement as HTMLElement | null;
  const [title, setTitle] = createSignal(props.card?.title ?? "");
  const [prompt, setPrompt] = createSignal(props.card?.prompt ?? "");
  const [planFirst, setPlanFirst] = createSignal(props.card?.planFirst ?? false);
  const [saving, setSaving] = createSignal(false);
  const [error, setError] = createSignal("");

  onMount(() => titleInput.focus());

  const close = () => {
    props.onClose();
    returnTo?.focus();
  };
  const canSave = () => !!title().trim() && !saving();

  const save = async () => {
    if (!canSave()) return;
    setSaving(true);
    setError("");
    try {
      const draft = { title: title(), prompt: prompt(), planFirst: planFirst() };
      if (props.card) await board.update(props.card.id, draft);
      else await board.create(draft);
      close();
    } catch (reason) {
      setError(String(reason));
      setSaving(false);
    }
  };

  const onKeyDown = (e: KeyboardEvent) => {
    if (e.key === "Escape") {
      e.preventDefault();
      e.stopPropagation();
      close();
    } else if (e.key === "Enter" && (e.ctrlKey || e.target === titleInput)) {
      e.preventDefault();
      void save();
    } else if (e.key === "Tab") {
      const stops = [...dialog.querySelectorAll<HTMLElement>("input, textarea, button:not(:disabled)")];
      const index = stops.indexOf(document.activeElement as HTMLElement);
      e.preventDefault();
      stops[(index + (e.shiftKey ? -1 : 1) + stops.length) % stops.length]?.focus();
    }
  };

  return (
    <Portal>
      <div class="confirm-layer" onKeyDown={onKeyDown}>
        <div class="confirm-scrim" onPointerDown={close} />
        <div
          class="confirm task-dialog"
          role="dialog"
          aria-modal="true"
          aria-labelledby="task-dialog-title"
          ref={dialog}
        >
          <h2 id="task-dialog-title">{props.card ? "Edit task" : "New task"}</h2>
          <div class="task-fields">
            <label class="task-field">
              <span class="task-label">Title</span>
              <input
                ref={titleInput}
                class="task-input"
                value={title()}
                placeholder="Tray icon with agent status"
                onInput={(e) => setTitle(e.currentTarget.value)}
              />
            </label>
            <label class="task-field">
              <span class="task-label">What should the agent do?</span>
              <textarea
                class="task-input area"
                rows={4}
                value={prompt()}
                onInput={(e) => setPrompt(e.currentTarget.value)}
              />
            </label>
            <div class="task-options">
              <Switch label="Plan first" checked={planFirst()} onChange={setPlanFirst} />
              <span>Plan first</span>
              <span class="muted">The agent writes a plan for you to approve before it changes anything.</span>
            </div>
          </div>
          <Show when={error()}>
            <p class="task-error" role="alert">
              {error()}
            </p>
          </Show>
          <div class="confirm-foot">
            <button type="button" class="confirm-cancel" onClick={close}>
              Cancel
            </button>
            <button type="button" class="confirm-action" disabled={!canSave()} onClick={() => void save()}>
              {props.card ? "Save" : "Add to Backlog"}
            </button>
          </div>
        </div>
      </div>
    </Portal>
  );
}
