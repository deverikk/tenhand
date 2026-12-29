import { invoke } from "@tauri-apps/api/core";
import { createSignal, createUniqueId, For, onMount, Show } from "solid-js";
import { Portal } from "solid-js/web";
import { askConfirm } from "../../ui/confirm";
import { Strip } from "../../ui/Strip";
import { exitDialog } from "../../ui/motion";
import { trapFocus } from "../config/dialog";
import { oldVariables } from "./projectSettings";
import { isEnvText, nameProblem, parseEnv, replaced, savedText, type ShownVariable, type Variable } from "./variables";

const ORDER = ["PORT, from Tenhand", "Variables you set here", "What's set in Windows"];

const errorText = (error: unknown) => (error instanceof Error ? error.message : String(error));

export function VariablesPanel(props: { folder: string; variables: ShownVariable[]; onChanged(): void }) {
  const [adding, setAdding] = createSignal<"one" | "paste" | null>(null);
  // By name, what the eye button was pressed for: a value that was hidden, or null for one hidden by hand.
  const [turned, setTurned] = createSignal<Record<string, string | null>>({});
  const [said, setSaid] = createSignal("");
  const [problem, setProblem] = createSignal("");
  const behind = () => oldVariables.count(props.folder);
  const shown = ({ name, value }: ShownVariable) => (name in turned() ? turned()[name]! : value);

  const changed = () => {
    setTurned({});
    oldVariables.note(props.folder);
    props.onChanged();
  };
  const turn = async (variable: ShownVariable) => {
    setProblem("");
    const { name } = variable;
    try {
      const next =
        shown(variable) === null ? await invoke<string>("project_variable", { folder: props.folder, name }) : null;
      setTurned((all) => ({ ...all, [name]: next }));
    } catch (error) {
      setProblem(errorText(error));
    }
  };
  const remove = async (name: string) => {
    const sure = await askConfirm({
      title: `Remove ${name}?`,
      body: "New sessions, checks and the setup script won't get it anymore. Its value can't be brought back.",
      action: "Remove",
      danger: true,
    });
    if (!sure) return;
    setProblem("");
    setSaid("");
    try {
      await invoke("remove_project_variable", { folder: props.folder, name });
      setSaid(`${name} removed`);
      changed();
    } catch (error) {
      setProblem(errorText(error));
    }
  };

  return (
    <div class="ps-variables" id="ps-variables">
      <Show when={behind()}>
        {(count) => (
          <Strip
            icon={
              <svg viewBox="0 0 16 16" aria-hidden="true">
                <path d="M9.5 8.5a3 3 0 1 0-2-2L3 11v2h2v-1.5h1.5V10z" />
              </svg>
            }
            title="For new sessions"
            body={
              count() === 1
                ? "1 working session keeps the old values"
                : `${count()} working sessions keep the old values`
            }
          />
        )}
      </Show>
      <div class="ps-panel">
        <div class="ps-panel-head">
          <b>Variables</b>
          <span class="ps-said" role="status">
            {said()}
          </span>
          <button type="button" class="ps-button quiet" onClick={() => setAdding("paste")}>
            Paste from .env
          </button>
          <button type="button" class="ps-button" onClick={() => setAdding("one")}>
            Add
          </button>
        </div>
        <For each={props.variables} fallback={<p class="ps-empty">None yet.</p>}>
          {(variable) => (
            <div class="ps-variable">
              <span class="ps-name" data-tip-cut data-tip={variable.name}>
                {variable.name}
              </span>
              <span class="ps-value">{shown(variable) ?? "••••••••••••"}</span>
              <button
                type="button"
                class="ps-icon"
                aria-label={`${shown(variable) === null ? "Show" : "Hide"} the value of ${variable.name}`}
                data-tip={shown(variable) === null ? "Show value" : "Hide value"}
                onClick={() => void turn(variable)}
              >
                <svg viewBox="0 0 16 16" aria-hidden="true">
                  <path d="M1.8 8S4 4 8 4s6.2 4 6.2 4S12 12 8 12 1.8 8 1.8 8zM8 9.5a1.5 1.5 0 1 0 0-3 1.5 1.5 0 0 0 0 3z" />
                </svg>
              </button>
              <button
                type="button"
                class="ps-icon"
                aria-label={`Remove ${variable.name}`}
                data-tip="Remove"
                onClick={() => void remove(variable.name)}
              >
                <svg viewBox="0 0 16 16" aria-hidden="true">
                  <path d="M4.5 4.5l7 7m0-7l-7 7" />
                </svg>
              </button>
            </div>
          )}
        </For>
      </div>
      <Show when={problem()}>
        <p class="ps-problem" role="alert">
          {problem()}
        </p>
      </Show>
      <p class="ps-note">
        Names with KEY, TOKEN, SECRET or PASSWORD start out hidden, and so do addresses with a password. They're kept on
        this computer, never in the project's folder. Claude can read them while it works.
      </p>
      <ol class="ps-order">
        <For each={ORDER}>{(place) => <li>{place}</li>}</For>
      </ol>
      <p class="ps-note">
        When the same name is set in more than one place, the first in this list counts. A .env file is read by your own
        program, so it follows that program's rules.
      </p>
      <Show when={adding()} keyed>
        {(start) => (
          <AddDialog
            folder={props.folder}
            known={props.variables}
            pasting={start === "paste"}
            onClose={() => setAdding(null)}
            onSaved={(text) => {
              setSaid(text);
              changed();
            }}
          />
        )}
      </Show>
    </div>
  );
}

function AddDialog(props: {
  folder: string;
  known: ShownVariable[];
  pasting: boolean;
  onClose(): void;
  onSaved(text: string): void;
}) {
  const id = createUniqueId();
  let dialog!: HTMLDivElement;
  const returnTo = document.activeElement as HTMLElement | null;
  const [pasting, setPasting] = createSignal(props.pasting);
  const [text, setText] = createSignal("");
  const [name, setName] = createSignal("");
  const [value, setValue] = createSignal("");
  const [saving, setSaving] = createSignal(false);
  const [problem, setProblem] = createSignal("");

  const wrong = () => nameProblem(name().trim());
  const parsed = () => parseEnv(text());
  const variables = (): Variable[] => {
    if (pasting()) return parsed().found;
    return name().trim() && !wrong() ? [{ name: name().trim(), value: value() }] : [];
  };
  const leftOut = () => {
    const { skipped } = parsed();
    return skipped.length ? `Left out, as it can't be set here: ${[...new Set(skipped)].join(", ")}` : "";
  };

  const focusFirst = () => dialog.querySelector<HTMLElement>("input, textarea")?.focus();
  onMount(focusFirst);
  const close = () => {
    props.onClose();
    returnTo?.focus();
  };
  const onPaste = (e: ClipboardEvent) => {
    const pasted = e.clipboardData?.getData("text") ?? "";
    if (pasting() || !isEnvText(pasted)) return;
    e.preventDefault();
    setText(pasted);
    setPasting(true);
    queueMicrotask(focusFirst);
  };

  const save = async () => {
    const chosen = variables();
    if (!chosen.length || saving()) return;
    const changes = replaced(chosen, props.known);
    if (
      changes.length &&
      !(await askConfirm({
        title: changes.length === 1 ? `Replace ${changes[0]!.name}?` : `Replace ${changes.length} variables?`,
        body:
          changes.length === 1
            ? "It already has a value, which can't be brought back."
            : `${changes.map((change) => change.name).join(", ")} already have values, which can't be brought back.`,
        action: "Replace",
      }))
    )
      return;
    setSaving(true);
    setProblem("");
    try {
      await invoke("save_project_variables", { folder: props.folder, variables: chosen });
      props.onSaved(savedText(chosen.length - changes.length, changes.length));
      close();
    } catch (error) {
      setProblem(errorText(error));
      setSaving(false);
    }
  };

  return (
    <Portal>
      <div class="confirm-layer" ref={exitDialog} onKeyDown={(e) => trapFocus(e, dialog, close)}>
        <div class="confirm-scrim" onPointerDown={close} />
        <div class="confirm ps-dialog" role="dialog" aria-modal="true" aria-labelledby={`${id}-title`} ref={dialog}>
          <h2 id={`${id}-title`}>{pasting() ? "Paste from .env" : "Add a variable"}</h2>
          <form
            class="ps-fields"
            id={`${id}-form`}
            onPaste={onPaste}
            onSubmit={(e) => {
              e.preventDefault();
              void save();
            }}
          >
            <Show
              when={pasting()}
              fallback={
                <>
                  <label class="ps-field">
                    <span>Name</span>
                    <input
                      type="text"
                      value={name()}
                      spellcheck={false}
                      autocomplete="off"
                      aria-invalid={!!wrong()}
                      aria-describedby={`${id}-wrong`}
                      onInput={(e) => setName(e.currentTarget.value)}
                    />
                  </label>
                  <p class="ps-wrong" id={`${id}-wrong`} aria-live="polite">
                    {wrong()}
                  </p>
                  <label class="ps-field">
                    <span>Value</span>
                    <textarea
                      rows={1}
                      value={value()}
                      spellcheck={false}
                      autocomplete="off"
                      onInput={(e) => setValue(e.currentTarget.value)}
                      onKeyDown={(e) => {
                        if (e.key !== "Enter" || e.shiftKey) return;
                        e.preventDefault();
                        void save();
                      }}
                    />
                  </label>
                </>
              }
            >
              <label class="ps-field">
                <span>The lines of your .env file</span>
                <textarea
                  rows={7}
                  value={text()}
                  placeholder="API_URL=http://localhost:4000"
                  spellcheck={false}
                  autocomplete="off"
                  onInput={(e) => setText(e.currentTarget.value)}
                />
              </label>
              <p class="ps-wrong quiet" aria-live="polite">
                {leftOut()}
              </p>
            </Show>
          </form>
          <Show when={problem()}>
            <p class="ps-problem" role="alert">
              {problem()}
            </p>
          </Show>
          <div class="confirm-foot">
            <button type="button" class="confirm-cancel" onClick={close}>
              Cancel
            </button>
            <button type="submit" form={`${id}-form`} class="confirm-action" disabled={!variables().length || saving()}>
              {variables().length > 1 ? `Add ${variables().length}` : "Add"}
            </button>
          </div>
        </div>
      </div>
    </Portal>
  );
}
