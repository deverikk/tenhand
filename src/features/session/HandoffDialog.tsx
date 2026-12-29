import { createEffect, createMemo, createSignal, on, onCleanup, onMount, Show } from "solid-js";
import { executeCommand } from "../../core";
import { Spinner } from "../../ui/Spinner";
import { createTicking } from "../../ui/ticking";
import { exitDialog } from "../../ui/motion";
import { effortLevels } from "./effort";
import { draftHandoff, handingOff, setHandingOff, type Draft, type HandingOff, type StartHandoff } from "./handoff";
import { emptySummary, factsOf, filesChanged, handoffPrompt, nextTitle, tasksLeft } from "./handoffText";
import { createModelList } from "./modelList";
import { baseName } from "./paths";
import { runs } from "./runs";
import { SessionOptions } from "./SessionOptions";
import { stopSession } from "./stopSession";
import { stopwatch } from "./waits";
import "../../ui/Confirm.css";
import "./HandoffDialog.css";

type Phase = "waiting" | "writing" | "ready";

const TITLE = "Hand off to a fresh session";

function Check(props: { label: string; note: string; checked: boolean; onChange(on: boolean): void }) {
  return (
    <label class="handoff-check">
      <input type="checkbox" checked={props.checked} onChange={(e) => props.onChange(e.currentTarget.checked)} />
      <span>
        {props.label}
        <small>{props.note}</small>
      </span>
    </label>
  );
}

function Dialog(props: { of: HandingOff }) {
  const { of } = props;
  let dialog!: HTMLDivElement;
  let area: HTMLTextAreaElement | undefined;
  const returnTo = document.activeElement as HTMLElement | null;
  const models = createModelList();
  const turns = () => runs.get(of.sessionId)?.turns ?? [];
  const working = () => runs.running(of.sessionId);
  const [phase, setPhase] = createSignal<Phase>("waiting");
  const [text, setText] = createSignal("");
  const [problem, setProblem] = createSignal<string | null>(null);
  const [since, setSince] = createSignal(Date.now());
  const [along, setAlong] = createSignal({ tasks: true, files: true });
  const [archive, setArchive] = createSignal(false);
  const [model, setModel] = createSignal(of.model);
  const [effort, setEffort] = createSignal(of.effort);
  const now = createTicking();
  let draft: Draft | undefined;

  const left = createMemo(() => (working() ? [] : tasksLeft(turns())));
  const files = createMemo(() => (working() ? [] : filesChanged(turns(), of.cwd)));

  const close = () => setHandingOff(null);
  const stopDraft = () => {
    draft?.stop();
    draft = undefined;
  };

  const write = () => {
    stopDraft();
    setProblem(null);
    setText("");
    setSince(Date.now());
    setPhase("writing");
    draft = draftHandoff(of, setText, (reason) => {
      draft = undefined;
      if (reason !== undefined) {
        setProblem(reason);
        setText(factsOf(turns()));
      }
      setPhase("ready");
      queueMicrotask(() => area?.focus());
    });
  };
  const writeMyself = () => {
    stopDraft();
    setProblem(null);
    setText(emptySummary());
    setPhase("ready");
    queueMicrotask(() => {
      area?.focus();
      area?.setSelectionRange(5, 5);
    });
  };
  const typed = (value: string) => {
    stopDraft();
    setPhase("ready");
    setText(value);
  };
  createEffect(
    on(working, (busy) => {
      if (!busy && phase() === "waiting") write();
    }),
  );

  const start = () => {
    if (phase() !== "ready" || !text().trim()) return;
    const handoff: StartHandoff = {
      from: of.sessionId,
      title: nextTitle(of.title),
      place: of.place,
      archive: archive(),
      start: {
        id: crypto.randomUUID(),
        prompt: handoffPrompt({ title: of.title, turns: turns(), cwd: of.cwd }, text(), along()),
        mode: of.mode,
        model: model() ?? undefined,
        effort: effort(),
      },
    };
    void executeCommand("session.handOff", handoff).catch((error) => setProblem(String(error)));
    close();
  };

  onMount(() => dialog.focus());
  onCleanup(() => {
    stopDraft();
    if (returnTo?.isConnected) returnTo.focus();
  });

  const onKeyDown = (e: KeyboardEvent) => {
    e.stopPropagation();
    if (e.key === "Escape") {
      e.preventDefault();
      close();
    } else if (e.key === "Enter" && (e.ctrlKey || e.metaKey)) {
      e.preventDefault();
      start();
    } else if (e.key === "Tab") {
      const stops = [...dialog.querySelectorAll<HTMLElement>("button, input, textarea")].filter(
        (stop) => !(stop as HTMLButtonElement).disabled && stop.tabIndex >= 0,
      );
      const index = stops.indexOf(document.activeElement as HTMLElement);
      e.preventDefault();
      stops[(index + (e.shiftKey ? -1 : 1) + stops.length) % stops.length]?.focus();
    }
  };

  return (
    <div class="confirm-layer" ref={exitDialog} onKeyDown={onKeyDown}>
      <div class="confirm-scrim" onPointerDown={close} />
      <div
        class="confirm handoff"
        role="dialog"
        aria-modal="true"
        aria-labelledby="handoff-title"
        tabIndex={-1}
        ref={dialog}
      >
        <Show
          when={phase() !== "waiting"}
          fallback={
            <>
              <h2 id="handoff-title">Claude is still working</h2>
              <p>The summary gets written as soon as it's done.</p>
              <div class="confirm-foot">
                <button type="button" class="confirm-cancel" onClick={close}>
                  Cancel
                </button>
                <button type="button" class="confirm-action" onClick={() => void stopSession(of.sessionId)}>
                  Stop now
                </button>
              </div>
            </>
          }
        >
          <h2 id="handoff-title">{TITLE}</h2>
          <p>Claude starts again with this summary instead of the whole conversation.</p>
          <div class="handoff-body">
            <Show when={phase() === "writing"}>
              <div class="handoff-writing" role="status">
                <Spinner />
                <span>Claude is writing the summary</span>
                <span class="handoff-clock" aria-hidden="true">
                  {stopwatch(now() - since())}
                </span>
              </div>
            </Show>
            <Show when={problem()}>
              {(reason) => (
                <div class="handoff-writing" role="alert">
                  <span class="handoff-mark" aria-hidden="true" />
                  <span>
                    Claude couldn't write a summary: {reason().replace(/\.$/, "")}. This is what Tenhand knows.
                  </span>
                </div>
              )}
            </Show>
            <Show
              when={text() || phase() === "ready"}
              fallback={
                <div class="handoff-lines" aria-hidden="true">
                  <i />
                  <i />
                  <i />
                  <i />
                </div>
              }
            >
              <textarea
                ref={area}
                aria-label="Summary"
                spellcheck={false}
                value={text()}
                onInput={(e) => typed(e.currentTarget.value)}
              />
            </Show>
            <Show when={phase() === "ready"}>
              <div class="handoff-along">
                <Show when={left().length}>
                  <Check
                    label="Unfinished tasks"
                    note={`${left().length} left`}
                    checked={along().tasks}
                    onChange={(tasks) => setAlong((all) => ({ ...all, tasks }))}
                  />
                </Show>
                <Show when={files().length}>
                  <Check
                    label="Files it changed"
                    note={`${files().length}, as a list`}
                    checked={along().files}
                    onChange={(changed) => setAlong((all) => ({ ...all, files: changed }))}
                  />
                </Show>
                <Check
                  label="Archive this session"
                  note="You can still read it"
                  checked={archive()}
                  onChange={setArchive}
                />
              </div>
              <p class="handoff-place">
                {of.place.worktree
                  ? `It goes on in the same worktree, on ${of.place.worktree.branch}.`
                  : of.place.folder
                    ? `It goes on in ${baseName(of.place.folder)}, with the same files.`
                    : "It goes on without a project."}
              </p>
            </Show>
          </div>
          <Show when={phase() === "ready"}>
            <div class="handoff-model">
              <span>Model</span>
              <SessionOptions
                models={models()}
                model={model() ?? "default"}
                effort={effort()}
                levels={effortLevels(models(), model() ?? "default")}
                boxed
                onModel={setModel}
                onEffort={setEffort}
              />
            </div>
          </Show>
          <div class="confirm-foot">
            <Show when={phase() === "writing"}>
              <button type="button" class="confirm-cancel handoff-first" onClick={writeMyself}>
                Write it myself
              </button>
            </Show>
            <Show when={problem()}>
              <button type="button" class="confirm-cancel handoff-first" onClick={write}>
                Try again
              </button>
            </Show>
            <button type="button" class="confirm-cancel" onClick={close}>
              Cancel
            </button>
            <button
              type="button"
              class="confirm-action"
              disabled={phase() !== "ready" || !text().trim()}
              onClick={start}
            >
              Start session
            </button>
          </div>
        </Show>
      </div>
    </div>
  );
}

export const HandoffDialog = () => (
  <Show when={handingOff()} keyed>
    {(of) => <Dialog of={of} />}
  </Show>
);
