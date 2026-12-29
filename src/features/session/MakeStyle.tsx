import { createSignal, onMount, Show } from "solid-js";
import { Portal } from "solid-js/web";
import { askConfirm } from "../../ui/confirm";
import { Segmented } from "../../ui/Segmented";
import { Switch } from "../../ui/SettingRow";
import { exitDialog } from "../../ui/motion";
import { nameTaken, outputStyles, styleLabel } from "./outputStyles";
import "../../ui/Confirm.css";
import "./MakeStyle.css";

/** `folder` is the project it can be only for, or empty when it's for all of them. */
export function MakeStyle(props: { folder: string; onMade(name: string): void; onClose(): void }) {
  let dialog!: HTMLDivElement;
  let nameInput!: HTMLInputElement;
  let textInput!: HTMLTextAreaElement;
  const returnTo = document.activeElement as HTMLElement | null;
  const [name, setName] = createSignal("");
  const [description, setDescription] = createSignal("");
  const [text, setText] = createSignal("");
  const [keepCoding, setKeepCoding] = createSignal(true);
  const [here, setHere] = createSignal(false);
  const [nameError, setNameError] = createSignal("");
  const [textError, setTextError] = createSignal("");
  const [error, setError] = createSignal("");
  const [busy, setBusy] = createSignal(false);

  onMount(() => {
    nameInput.focus();
    void outputStyles.read(props.folder);
  });

  const close = () => {
    props.onClose();
    returnTo?.focus();
  };
  const leave = async () => {
    const typed = [name(), description(), text()].some((one) => one.trim());
    const sure =
      !typed ||
      (await askConfirm({
        title: "Discard this style?",
        body: "What you wrote isn't saved anywhere.",
        action: "Discard",
        danger: true,
      }));
    if (sure) close();
  };

  const create = async () => {
    if (busy()) return;
    const taken = nameTaken(name(), outputStyles.of(props.folder));
    setNameError(
      !name().trim()
        ? "Give it a name."
        : taken
          ? `There is already a style called ${styleLabel(taken.name)}. Use another name.`
          : "",
    );
    setTextError(text().trim() ? "" : "Write at least a sentence.");
    if (nameError()) return nameInput.focus();
    if (textError()) return textInput.focus();
    setBusy(true);
    try {
      await outputStyles.create(here() ? props.folder : "", {
        name: name().trim(),
        description: description(),
        instructions: text(),
        keepCoding: keepCoding(),
      });
      await outputStyles.read(props.folder);
      props.onMade(name().trim());
      close();
    } catch (reason) {
      setError(String(reason));
      setBusy(false);
    }
  };

  const onKeyDown = (e: KeyboardEvent) => {
    if (e.key === "Escape") void leave();
    else if (e.key === "Enter" && (e.ctrlKey || e.target instanceof HTMLInputElement)) void create();
    else if (e.key === "Tab") {
      const stops = [...dialog.querySelectorAll<HTMLElement>("input, textarea, button:not([tabindex='-1'])")];
      const index = stops.indexOf(document.activeElement as HTMLElement);
      stops[(index + (e.shiftKey ? -1 : 1) + stops.length) % stops.length]?.focus();
    } else return;
    e.preventDefault();
    e.stopPropagation();
  };

  return (
    <Portal>
      <div class="confirm-layer" ref={exitDialog} onKeyDown={onKeyDown}>
        <div class="confirm-scrim" onPointerDown={() => void leave()} />
        <div class="confirm" role="dialog" aria-modal="true" aria-labelledby="make-style-title" ref={dialog}>
          <h2 id="make-style-title">Make your own style</h2>
          <div class="make-style">
            <label>
              Name
              <input
                ref={nameInput}
                value={name()}
                maxLength={60}
                aria-invalid={!!nameError()}
                aria-describedby="make-style-name-error"
                onInput={(e) => {
                  setName(e.currentTarget.value);
                  setNameError("");
                }}
              />
            </label>
            <FieldError id="make-style-name-error" text={nameError()} />
            <label>
              <span>
                Description <span class="make-style-hint">(optional)</span>
              </span>
              <input value={description()} onInput={(e) => setDescription(e.currentTarget.value)} />
              <span class="make-style-hint">Shown under the name in the menu.</span>
            </label>
            <label>
              What should Claude do differently?
              <textarea
                ref={textInput}
                rows={4}
                aria-invalid={!!textError()}
                aria-describedby="make-style-text-error"
                onInput={(e) => {
                  setText(e.currentTarget.value);
                  setTextError("");
                }}
              />
            </label>
            <FieldError id="make-style-text-error" text={textError()} />
            <div class="make-style-switch">
              <span>
                Keep the coding instructions
                <span class="make-style-hint">Off is for work that isn't coding</span>
              </span>
              <Switch label="Keep the coding instructions" checked={keepCoding()} onChange={setKeepCoding} />
            </div>
            <Show when={props.folder}>
              <div class="make-style-who">
                Who it's for
                <Segmented
                  label="Who it's for"
                  value={here() ? "project" : "all"}
                  options={[
                    { value: "project", label: "This project" },
                    { value: "all", label: "All projects" },
                  ]}
                  onChange={(who) => setHere(who === "project")}
                />
                <span class="make-style-hint">
                  {here()
                    ? "Saved in this project's .claude folder. Commit it to share."
                    : "Saved on this computer, for every project."}
                </span>
              </div>
            </Show>
            <FieldError id="make-style-error" text={error()} />
          </div>
          <div class="confirm-foot">
            <button type="button" class="confirm-cancel" onClick={() => void leave()}>
              Cancel
            </button>
            <button type="button" class="confirm-action" onClick={() => void create()}>
              Create
            </button>
          </div>
        </div>
      </div>
    </Portal>
  );
}

const FieldError = (props: { id: string; text: string }) => (
  <Show when={props.text}>
    <p class="make-style-error" id={props.id} role="alert">
      {props.text}
    </p>
  </Show>
);
