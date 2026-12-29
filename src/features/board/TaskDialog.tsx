import { createSignal, onCleanup, onMount, Show } from "solid-js";
import { Portal } from "solid-js/web";
import "../../ui/Confirm.css";
import { askConfirm } from "../../ui/confirm";
import { SelectMenu, type SelectOption } from "../../ui/SelectMenu";
import { Switch } from "../../ui/SettingRow";
import { exitDialog } from "../../ui/motion";
import {
  createModelList,
  DEFAULT_EFFORT,
  effortLevel,
  effortLevels,
  modeLabel,
  MODE_OPTIONS,
  projectFor,
  projectSettings,
  SessionMenu,
  SessionOptions,
  type MenuAction,
  type SessionMode,
} from "../session";
import { board, type Card } from "./cards";
import { canWaitFor, columnTitle } from "./columns";
import { createTaskFiles, pasteIntoTask, TaskFiles } from "./TaskFiles";
import { Blanks } from "./BlankField";
import { MoreIcon } from "./icons";
import { SaveTemplate } from "./SaveTemplate";
import { editTemplate, ownTemplates, removeTemplate, templates } from "./templateStore";
import { blankFrom, BLANK, BUILT_IN, type Template, type TemplateContent } from "./templates";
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

  onMount(() => {
    templates.refresh();
    titleInput.focus();
  });

  const [template, setTemplate] = createSignal<Pick<Template, "id" | "name"> & TemplateContent>();
  const filled = () => template() ?? BLANK;
  const [open, setOpen] = createSignal<{ label: string; anchor: HTMLElement; actions: MenuAction[] }>();
  const [savingAs, setSavingAs] = createSignal(false);

  const goTo = (field: HTMLInputElement | HTMLTextAreaElement, from: number) => {
    const blank = blankFrom(field.value, from);
    if (!blank) return false;
    field.setSelectionRange(blank.start, blank.end);
    // Focus is what scrolls the field to its selection.
    field.blur();
    field.focus();
    return true;
  };
  const nextBlank = (target: EventTarget | null) =>
    (target === titleInput && (goTo(titleInput, titleInput.selectionEnd ?? 0) || goTo(promptInput, 0))) ||
    (target === promptInput && goTo(promptInput, promptInput.selectionEnd));

  const use = async (next: Template | undefined) => {
    const last = filled();
    const to = next ?? BLANK;
    const wrote = prompt().trim() && prompt() !== last.prompt;
    if (
      wrote &&
      !(await askConfirm({
        title: next ? `Use “${next.name}”?` : "Start blank?",
        body: "It replaces what you wrote for the agent. The title stays.",
        action: "Replace",
      }))
    )
      return;
    if (!title().trim() || title() === last.title) setTitle(to.title);
    setPrompt(to.prompt);
    setPlanFirst(to.planFirst);
    if (to.model || model() === last.model) pickModel(to.model);
    if (to.effort || effort() === last.effort) setEffort(to.effort);
    if (to.permissionMode || permissionMode() === last.permissionMode) setPermissionMode(to.permissionMode);
    if (to.permissionMode) setMore(true);
    setTemplate(next);
    if (!title() || !(goTo(titleInput, 0) || goTo(promptInput, 0))) titleInput.focus();
  };

  const asked = (work: Promise<void>) => void work.catch((reason) => setError(String(reason)));
  const choices = (): MenuAction[] => {
    const choice = (one: Template, heading?: string): MenuAction => ({
      label: one.name,
      note: one.note,
      heading,
      checked: template()?.id === one.id,
      run: () => asked(use(one)),
    });
    const own = [false, true].flatMap((project) =>
      templates
        .listed()
        .filter(({ file }) => file.project === project)
        .map(({ file, template: one }, index): MenuAction => {
          const heading = index ? undefined : project ? "This project" : "Every project";
          return one
            ? choice(one, heading)
            : { label: `Can't read ${file.file}`, note: "Open", heading, run: () => asked(editTemplate(file)) };
        }),
    );
    return [
      { label: "Blank", checked: !template(), run: () => asked(use(undefined)) },
      ...BUILT_IN.map((one) => choice(one)),
      ...own,
    ];
  };
  const showMenu = (label: string, anchor: HTMLElement, actions: MenuAction[]) => {
    if (open()?.label === label) return setOpen();
    setOpen({ label, anchor, actions });
  };
  const moreActions = (anchor: HTMLElement): MenuAction[] => {
    const none = templates.listed().length ? undefined : "You haven't saved any yet";
    const later = (label: string, actions: MenuAction[]) => queueMicrotask(() => showMenu(label, anchor, actions));
    return [
      {
        label: "Save as a template…",
        disabledReason: title().trim() || prompt().trim() ? undefined : "Write something first",
        run: () => setSavingAs(true),
      },
      {
        label: "Edit a template",
        disabledReason: none,
        run: () =>
          later(
            "Edit a template",
            ownTemplates((file) => asked(editTemplate(file))),
          ),
      },
      {
        label: "Remove a template",
        disabledReason: none,
        run: () =>
          later(
            "Remove a template",
            ownTemplates((file, name) => asked(removeTemplate(file, name))),
          ),
      },
    ];
  };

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
    if (e.defaultPrevented) return;
    if (e.key === "Escape") {
      e.preventDefault();
      e.stopPropagation();
      close();
    } else if (e.key === "Enter" && (e.ctrlKey || e.target === titleInput)) {
      e.preventDefault();
      void save();
    } else if (e.key === "Tab" && !e.shiftKey && nextBlank(e.target)) {
      e.preventDefault();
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
      <div class="confirm-layer" ref={exitDialog} onKeyDown={onKeyDown}>
        <div class="confirm-scrim" onPointerDown={close} />
        <div
          class="confirm task-dialog"
          role="dialog"
          aria-modal="true"
          aria-labelledby="task-dialog-title"
          ref={dialog}
        >
          <div class="task-head">
            <h2 id="task-dialog-title">{props.card ? "Edit task" : "New task"}</h2>
            <Show when={!props.card}>
              <button
                type="button"
                class="menu-trigger task-template"
                aria-label={`Template: ${template()?.name ?? "Blank"}`}
                aria-haspopup="menu"
                aria-expanded={open()?.label === "Templates"}
                onClick={(e) => showMenu("Templates", e.currentTarget, choices())}
              >
                <span>{template()?.name ?? "Template"}</span>
                <svg class="menu-chevron" viewBox="0 0 16 16" aria-hidden="true">
                  <path d="M3.5 6l4.5 4.5L12.5 6" />
                </svg>
              </button>
            </Show>
            <button
              type="button"
              class="menu-trigger task-head-more"
              aria-label="More"
              aria-haspopup="menu"
              onClick={(e) => showMenu("More", e.currentTarget, moreActions(e.currentTarget))}
            >
              <MoreIcon />
            </button>
          </div>
          <div class="task-fields">
            <label class="task-field">
              <span class="task-label">Title</span>
              <span class="task-blanks">
                <Blanks text={title()} field={() => titleInput} />
                <input
                  ref={titleInput}
                  class="task-input"
                  value={title()}
                  placeholder="Tray icon with agent status"
                  onInput={(e) => setTitle(e.currentTarget.value)}
                />
              </span>
            </label>
            <label class="task-field">
              <span class="task-label">What should the agent do?</span>
              <span class="task-blanks">
                <Blanks text={prompt()} field={() => promptInput} />
                <textarea
                  ref={promptInput}
                  class="task-input area"
                  rows={template() ? 10 : 4}
                  value={prompt()}
                  onInput={(e) => setPrompt(e.currentTarget.value)}
                  onPaste={(e) => void pasteIntoTask(e, files)}
                />
              </span>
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
      <Show when={open()} keyed>
        {(menu) => (
          <SessionMenu
            class="over-dialog"
            label={menu.label}
            heading={menu.label.endsWith("template")}
            at={{ x: menu.anchor.getBoundingClientRect().left, y: menu.anchor.getBoundingClientRect().bottom + 6 }}
            trigger={menu.anchor}
            actions={menu.actions}
            onClose={(refocus) => {
              setOpen();
              if (refocus) menu.anchor.focus();
            }}
          />
        )}
      </Show>
      <Show when={savingAs()}>
        <SaveTemplate
          content={{
            title: title(),
            prompt: prompt(),
            planFirst: planFirst(),
            model: model(),
            effort: effort(),
            permissionMode: permissionMode(),
          }}
          leavesOut={!!files.tray.items().length || !!files.links().length}
          onClose={() => setSavingAs(false)}
        />
      </Show>
    </Portal>
  );
}
