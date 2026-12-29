import { createResource, createSignal, createUniqueId, For, Match, onMount, Show, Switch, type JSX } from "solid-js";
import { Portal } from "solid-js/web";
import { executeCommand } from "../../core";
import { Spinner } from "../../ui/Spinner";
import { createTicking } from "../../ui/ticking";
import { exitDialog } from "../../ui/motion";
import "../../ui/Confirm.css";
import { trapFocus } from "../config/dialog";
import { sessionTitle, type SessionSummary } from "../session";
import { commandStore } from "./commandStore";
import { lineText, NEW_COMMAND, type SavedCommand } from "./commandText";
import { closeDialog, dialog, type Dialog } from "./dialogs";
import { runNote } from "./RunRow";
import { commandRuns, showRun, startCommand, stopRun } from "./runs";
import "./RunCommands.css";

function Frame(props: { title: string; about?: string; problem?: string; children: JSX.Element; foot: JSX.Element }) {
  const id = createUniqueId();
  let frame!: HTMLDivElement;
  const returnTo = document.activeElement as HTMLElement | null;
  const close = () => {
    closeDialog();
    returnTo?.focus();
  };
  onMount(() => (frame.querySelector<HTMLElement>("[data-first]") ?? frame).focus());
  return (
    <Portal>
      <div class="confirm-layer" ref={exitDialog} onKeyDown={(e) => trapFocus(e, frame, close)}>
        <div class="confirm-scrim" onPointerDown={close} />
        <div
          class="confirm launch-dialog"
          role="dialog"
          aria-modal="true"
          aria-labelledby={id}
          tabIndex={-1}
          ref={frame}
        >
          <h2 id={id}>{props.title}</h2>
          <Show when={props.about}>
            <p>{props.about}</p>
          </Show>
          <div class="launch-body">{props.children}</div>
          <Show when={props.problem}>
            <p class="launch-problem" role="alert">
              {props.problem}
            </p>
          </Show>
          <div class="confirm-foot">{props.foot}</div>
        </div>
      </div>
    </Portal>
  );
}

const Cancel = (props: { label?: string }) => (
  <button type="button" class="confirm-cancel" onClick={closeDialog}>
    {props.label ?? "Cancel"}
  </button>
);

/** Does the work, then closes, or says what went wrong. */
function createWork() {
  const [working, setWorking] = createSignal(false);
  const [problem, setProblem] = createSignal("");
  return {
    working,
    problem,
    async run(work: () => Promise<unknown>) {
      if (working()) return;
      setWorking(true);
      setProblem("");
      try {
        await work();
        closeDialog();
      } catch (error) {
        setProblem(error instanceof Error ? error.message : String(error));
      } finally {
        setWorking(false);
      }
    },
  };
}

function AllowDialog(props: { about: Dialog & { kind: "allow" } }) {
  const { place, name, commands } = props.about;
  const work = createWork();
  const allow = async () => {
    await commandStore.allow(place.cwd!, commands);
    void startCommand(place, name);
  };
  return (
    <Frame
      title="Allow these commands?"
      about="They come from .tenhand/project.json and can do anything on this computer that you can. You're asked again when one changes."
      problem={work.problem()}
      foot={
        <>
          <Cancel />
          <button type="button" class="confirm-action" disabled={work.working()} onClick={() => void work.run(allow)}>
            Allow and start “{name}”
          </button>
        </>
      }
    >
      <div class="launch-list">
        <For each={commands}>
          {(command) => (
            <div class="launch-item">
              <b>{command.name}</b>
              <Show when={command.was}>
                {(was) => (
                  <span class="launch-line was">
                    <span class="launch-tag">Before</span>
                    {lineText(was())}
                  </span>
                )}
              </Show>
              <span class="launch-line">
                <Show when={command.was}>
                  <span class="launch-tag">Now</span>
                </Show>
                {lineText(command)}
              </span>
            </div>
          )}
        </For>
      </div>
    </Frame>
  );
}

function EditDialog(props: { about: Dialog & { kind: "edit" } }) {
  const { folder, was } = props.about;
  const id = createUniqueId();
  const work = createWork();
  const [command, setCommand] = createSignal<SavedCommand>(was ?? NEW_COMMAND);
  const change = (patch: Partial<SavedCommand>) => setCommand((current) => ({ ...current, ...patch }));
  const ready = () => !!command().name.trim() && !!command().command.trim() && !work.working();
  const save = () => {
    const { name, command: line, folder: inside, preview, stopOnArchive } = command();
    if (ready()) {
      void work.run(() =>
        commandStore.save(folder, was?.name ?? null, { name, command: line, folder: inside, preview, stopOnArchive }),
      );
    }
  };
  const field = (
    label: string,
    key: "name" | "command" | "folder",
    more: JSX.InputHTMLAttributes<HTMLInputElement>,
  ) => (
    <div class="launch-field">
      <label for={`${id}-${key}`}>{label}</label>
      <input
        id={`${id}-${key}`}
        type="text"
        spellcheck={false}
        autocomplete="off"
        value={command()[key]}
        onInput={(e) => change({ [key]: e.currentTarget.value })}
        onKeyDown={(e) => {
          if (e.key !== "Enter") return;
          e.preventDefault();
          save();
        }}
        {...more}
      />
    </div>
  );
  return (
    <Frame
      title={was?.name ?? "Add a command"}
      problem={work.problem()}
      foot={
        <>
          <Show when={was}>
            <button
              type="button"
              class="confirm-cancel launch-remove"
              onClick={() => void work.run(() => commandStore.remove(folder, was!.name))}
            >
              Remove
            </button>
          </Show>
          <Cancel />
          <button type="button" class="confirm-action" disabled={!ready()} onClick={save}>
            Save
          </button>
        </>
      }
    >
      {field("Name", "name", { placeholder: "Dev server", maxLength: 40, ...{ "data-first": was ? undefined : "" } })}
      {field("Command", "command", {
        class: "mono",
        placeholder: "npm run dev",
        ...{ "data-first": was ? "" : undefined },
      })}
      <span class="launch-hint">$PORT becomes the session's own port. It runs in PowerShell.</span>
      {field("Folder", "folder", { placeholder: "The worktree" })}
      <label class="launch-tick">
        <input
          type="checkbox"
          checked={command().preview}
          onChange={(e) => change({ preview: e.currentTarget.checked })}
        />
        <span>
          Open the preview when it answers
          <small>Looks for an address in the output</small>
        </span>
      </label>
      <label class="launch-tick">
        <input
          type="checkbox"
          checked={command().stopOnArchive}
          onChange={(e) => change({ stopOnArchive: e.currentTarget.checked })}
        />
        <span>Stop it when the session is archived</span>
      </label>
    </Frame>
  );
}

function SuggestDialog(props: { about: Dialog & { kind: "suggest" } }) {
  const { folder } = props.about;
  const work = createWork();
  const [found] = createResource(() => commandStore.suggest(folder));
  const [picked, setPicked] = createSignal<ReadonlySet<string>>(new Set());
  const toggle = (line: string) =>
    setPicked((lines) => {
      const next = new Set(lines);
      if (!next.delete(line)) next.add(line);
      return next;
    });
  const add = async () => {
    for (const command of found() ?? []) {
      if (picked().has(command.command)) await commandStore.save(folder, null, command);
    }
  };
  return (
    <Frame
      title="Found in this project"
      about="From package.json, Cargo.toml, a Makefile or compose.yaml. Pick what you want to keep."
      problem={found.error ? String(found.error) : work.problem()}
      foot={
        <>
          <Cancel />
          <button
            type="button"
            class="confirm-action"
            disabled={!picked().size || work.working()}
            onClick={() => void work.run(add)}
          >
            {picked().size > 1 ? `Add ${picked().size}` : "Add"}
          </button>
        </>
      }
    >
      <Show when={!found.error}>
        <Show when={!found.loading} fallback={<Spinner />}>
          <Show when={found()?.length} fallback={<span class="launch-hint">Nothing new was found.</span>}>
            <div class="launch-picks">
              <For each={found()}>
                {(command) => (
                  <label class="launch-tick">
                    <input
                      type="checkbox"
                      checked={picked().has(command.command)}
                      onChange={() => toggle(command.command)}
                    />
                    <span>
                      {command.name}
                      <small class="mono">{command.command}</small>
                    </span>
                  </label>
                )}
              </For>
            </div>
          </Show>
        </Show>
      </Show>
    </Frame>
  );
}

function RunningDialog() {
  const now = createTicking();
  const [sessions] = createResource(() => executeCommand<SessionSummary[]>("session.list").catch(() => []));
  const live = commandRuns.live;
  const titleOf = (sessionId: string) => {
    const session = sessions()?.find(({ id }) => id === sessionId);
    return session ? sessionTitle(session) : "New session";
  };
  return (
    <Frame
      title={live().length ? `Running now, ${live().length}` : "Running now"}
      foot={
        <>
          <Show when={live().length > 2}>
            <button type="button" class="confirm-cancel" onClick={() => live().forEach(stopRun)}>
              Stop all
            </button>
          </Show>
          <Cancel label="Close" />
        </>
      }
    >
      <Show when={live().length} fallback={<span class="launch-hint">No saved command runs in any project.</span>}>
        <div class="launch-list">
          <For each={live()}>
            {(run) => (
              <div class="launch-running">
                <Spinner />
                <button
                  type="button"
                  class="launch-go"
                  onClick={() => {
                    closeDialog();
                    void showRun(run);
                  }}
                >
                  <b>{run.name}</b>
                  <span>
                    {titleOf(run.sessionId)} · {runNote(run, now())}
                  </span>
                </button>
                <button
                  type="button"
                  class="launch-button"
                  aria-label={`Stop ${run.name}`}
                  onClick={() => stopRun(run)}
                >
                  Stop
                </button>
              </div>
            )}
          </For>
        </div>
      </Show>
    </Frame>
  );
}

export function RunDialogs() {
  return (
    <Show when={dialog()} keyed>
      {(shown) => (
        <Switch>
          <Match when={shown.kind === "allow" && shown}>{(about) => <AllowDialog about={about()} />}</Match>
          <Match when={shown.kind === "edit" && shown}>{(about) => <EditDialog about={about()} />}</Match>
          <Match when={shown.kind === "suggest" && shown}>{(about) => <SuggestDialog about={about()} />}</Match>
          <Match when={shown.kind === "running"}>
            <RunningDialog />
          </Match>
        </Switch>
      )}
    </Show>
  );
}
