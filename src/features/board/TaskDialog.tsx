import { createSignal, onCleanup, onMount, Show } from "solid-js";
import { Portal } from "solid-js/web";
import "../../ui/Confirm.css";
import { SelectMenu, type SelectOption } from "../../ui/SelectMenu";
import { Switch } from "../../ui/SettingRow";
import {
  createModelList,
  DEFAULT_EFFORT,
  effortLevel,
  effortLevels,
  modeLabel,
  MODE_OPTIONS,
  projectFor,
  projectSettings,
  SessionOptions,
  type SessionMode,
} from "../session";
import { board, type Card } from "./cards";
import { canWaitFor, columnTitle } from "./columns";
import { createTaskFiles, pasteIntoTask, TaskFiles } from "./TaskFiles";
import "./TaskDialog.css";

export function TaskDialog(props: { card?: Card; startsOver?: boolean; onClose(): void }) {
  let dialog!: HTMLDivElement;
  let titleInput!: HTMLInputElement;
  let promptInput!: HTMLTextAreaElement;
  const returnTo = document.activeElement as HTMLElement | null;
  const [title, setTitle] = createSignal(props.card?.title ?? "");
  const [prompt, setPrompt] = createSignal(props.card?.prompt ?? "");
  const [planFirst, setPlanFirst] = createSignal(props.card?.planFirst ?? false);
  const [waitsFor, setWaitsFor] = createSignal(props.card?.waitsFor ?? null);
  const [autoStart, setAutoStart] = createSignal(props.card?.autoStart ?? false);
  const models = createModelList();
  const [model, setModel] = createSignal(props.card?.model ?? null);
  const [effort, setEffort] = createSignal(props.card?.effort ?? null);
  const [permissionMode, setPermissionMode] = createSignal(props.card?.permissionMode ?? null);
  const canChoose = () => !props.card?.sessionId || !!props.startsOver;
  const [more, setMore] = createSignal(canChoose() && permissionMode() !== null);
  const project = () => projectSettings.of(board.project());
  const levels = () => effortLevels(models(), model() ?? project().model ?? "default");
  const pickModel = (value: string | null) => {
    setModel(value);
    const level = effort();
    if (level && !levels().includes(level)) setEffort(null);
  };
  // Planning has its own switch.
  const permissions = (): SelectOption<SessionMode | "">[] => [
    { value: "", label: "Same as the project", note: modeLabel(project().permissionMode ?? "default") },
    ...MODE_OPTIONS.filter((option) => option.mode !== "plan").map((option) => ({
      value: option.mode,
      label: option.label,
      detail: option.detail,
    })),
  ];
  const candidates = () => board.cards().filter((other) => canWaitFor(props.card?.id, other, board.cards()));
  const waitedFor = () => board.cards().find((other) => other.id === waitsFor());
  const [saving, setSaving] = createSignal(false);
  const [error, setError] = createSignal("");
  const files = createTaskFiles(props.card, (path) =>
    setPrompt((text) => (text && !/\s$/.test(text) ? `${text} ${path}` : text + path)),
  );
  let kept = false;
  onCleanup(() => {
    if (!kept) files.tray.discard();
  });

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
      if (!(await files.settle())) return void setSaving(false);
      const draft = {
        title: title(),
        prompt: prompt(),
        planFirst: planFirst(),
        waitsFor: waitsFor(),
        autoStart: autoStart(),
        model: model(),
        effort: effort(),
        permissionMode: permissionMode(),
        ...files.draft(),
      };
      if (props.card) await board.update(props.card.id, draft);
      else await board.create(draft);
      kept = true;
      files.tidy();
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
      const stops = [...dialog.querySelectorAll<HTMLElement>("input, textarea, button:not(:disabled)")].filter(
        (stop) => stop.tabIndex >= 0,
      );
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
                ref={promptInput}
                class="task-input area"
                rows={4}
                value={prompt()}
                onInput={(e) => setPrompt(e.currentTarget.value)}
                onPaste={(e) => void pasteIntoTask(e, files)}
              />
            </label>
            <TaskFiles files={files} dropTarget={() => dialog} onLeave={() => promptInput.focus()} onError={setError} />
            <div class="task-row">
              <Show when={canChoose()}>
                <SessionOptions
                  models={models()}
                  model={model() ?? project().model ?? "default"}
                  effort={effort() ?? project().effort ?? DEFAULT_EFFORT}
                  levels={models().length ? levels() : []}
                  boxed
                  follow={{
                    project: projectFor(board.project()).name,
                    model: { on: model() === null, value: project().model, onPick: () => pickModel(null) },
                    effort: { on: effort() === null, value: project().effort, onPick: () => setEffort(null) },
                  }}
                  onModel={pickModel}
                  onEffort={(choice) => setEffort(effortLevel(choice))}
                />
              </Show>
              <Show when={!props.card?.sessionId}>
                <SelectMenu
                  label="Waits for"
                  value={String(waitsFor() ?? "")}
                  text={`Waits for: ${waitedFor()?.title ?? "nothing"}`}
                  changed={waitsFor() !== null}
                  options={[
                    { value: "", label: "Nothing" },
                    ...candidates().map((other) => ({
                      value: String(other.id),
                      label: other.title,
                      detail: columnTitle(other.status),
                    })),
                  ]}
                  onSelect={(value) => setWaitsFor(value ? Number(value) : null)}
                />
              </Show>
              <span class="task-plan" data-tip="The agent writes a plan for you to approve before it changes anything.">
                <Switch label="Plan first" checked={planFirst()} onChange={setPlanFirst} />
                Plan first
              </span>
            </div>
            <Show when={!props.card?.sessionId && waitsFor() !== null}>
              <div class="task-options">
                <Switch label="Start on its own" checked={autoStart()} onChange={setAutoStart} />
                <span>Start on its own</span>
                <span class="muted">Starts the moment the task it waits for is done; off, it just tells you.</span>
              </div>
            </Show>
            <Show when={more()}>
              <div class="task-more" id="task-more">
                <span class="task-more-text">
                  <span>Permissions</span>
                  <Show when={planFirst()}>
                    <small>Once you approve the plan</small>
                  </Show>
                </span>
                <SelectMenu
                  label="Permissions"
                  value={permissionMode() ?? ""}
                  text={permissions().find((option) => option.value === (permissionMode() ?? ""))?.label ?? ""}
                  changed={permissionMode() !== null}
                  options={permissions()}
                  onSelect={(value) => setPermissionMode(value || null)}
                />
              </div>
            </Show>
          </div>
          <Show when={error()}>
            <p class="task-error" role="alert">
              {error()}
            </p>
          </Show>
          <div class="confirm-foot">
            <Show when={canChoose()}>
              <button
                type="button"
                class="task-more-toggle"
                aria-expanded={more()}
                aria-controls="task-more"
                onClick={() => setMore(!more())}
              >
                {more() ? "Fewer options" : "More options"}
              </button>
            </Show>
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
