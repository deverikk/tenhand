import { createMemo, createResource, createSignal, createUniqueId, For, Match, onMount, Show, Switch } from "solid-js";
import { invoke } from "@tauri-apps/api/core";
import { Portal } from "solid-js/web";
import { storedSettings } from "../../core";
import { SelectMenu } from "../../ui/SelectMenu";
import { Spinner } from "../../ui/Spinner";
import { exitDialog } from "../../ui/motion";
import "../../ui/Confirm.css";
import { currentProject } from "../session";
import { trapFocus } from "./dialog";
import { CrossIcon } from "./icons";
import type { NewPlace } from "./instructions";
import { instructionStore as store } from "./instructionStore";
import { repeatedCorrections, type Typed } from "./repeated";

const hidden = storedSettings("tenhand.config.hiddenLines", (raw): { keys: string[] } => {
  try {
    const { keys } = JSON.parse(raw ?? "{}") as { keys?: unknown };
    return { keys: Array.isArray(keys) ? keys.filter((key) => typeof key === "string") : [] };
  } catch {
    return { keys: [] };
  }
});

/** Lines for what you keep telling Claude, to pick from and reword. */
export function SuggestLines(props: {
  places: NewPlace[];
  onAdd(place: NewPlace, lines: string[]): void;
  onClose(): void;
}) {
  const id = createUniqueId();
  let dialog!: HTMLDivElement;
  const returnTo = document.activeElement as HTMLElement | null;
  const [typed] = createResource(() => invoke<Typed[]>("typed_messages", { folder: currentProject.folder() }));
  const found = createMemo(() =>
    typed.error || !typed()
      ? []
      : repeatedCorrections(
          typed()!,
          store.files().map(({ text }) => text),
          hidden.value().keys,
        ),
  );
  const [picked, setPicked] = createSignal<string[]>([]);
  const [reworded, setReworded] = createSignal<Record<string, string>>({});
  const [current, setCurrent] = createSignal<string | null>(null);
  const [path, setPath] = createSignal((props.places[1] ?? props.places[0]).path);
  const place = () => props.places.find((one) => one.path === path()) ?? props.places[0];
  const lines = () =>
    found()
      .filter(({ key }) => picked().includes(key))
      .map(({ key, line }) => (reworded()[key] ?? line).trim())
      .filter(Boolean);

  onMount(() => dialog.focus());
  const close = () => {
    props.onClose();
    returnTo?.focus();
  };
  const toggle = (key: string, on: boolean) =>
    setPicked((before) => (on ? [...before, key] : before.filter((other) => other !== key)));
  const hide = (key: string) => {
    toggle(key, false);
    hidden.update({ keys: [...hidden.value().keys, key] });
    dialog.focus();
  };

  return (
    <Portal>
      <div class="confirm-layer" ref={exitDialog} onKeyDown={(e) => trapFocus(e, dialog, close)}>
        <div class="confirm-scrim" onPointerDown={close} />
        <div
          class="confirm config-add lines"
          role="dialog"
          aria-modal="true"
          aria-labelledby={`${id}-title`}
          tabIndex={-1}
          ref={dialog}
        >
          <h2 id={`${id}-title`}>Suggested lines</h2>
          <div class="config-dialog config-form">
            <Switch
              fallback={
                <p class="config-note">
                  Nothing you keep repeating. When you correct Claude the same way in two sessions, it shows here.
                </p>
              }
            >
              <Match when={typed.loading}>
                <span class="config-busy">
                  <Spinner /> Reading what you typed in this project's sessions
                </span>
              </Match>
              <Match when={typed.error}>
                <p class="config-hint bad" role="alert">
                  {String(typed.error)}
                </p>
              </Match>
              <Match when={found().length}>
                <section class="config-rule-list" aria-labelledby={`${id}-list`}>
                  <h3 id={`${id}-list`}>You've said these more than once</h3>
                  <ul>
                    <For each={found()}>
                      {(one) => (
                        <li
                          class="config-said"
                          onFocusIn={() => setCurrent(one.key)}
                          onClick={() => setCurrent(one.key)}
                        >
                          <input
                            type="checkbox"
                            aria-label={`Add “${one.line}”`}
                            checked={picked().includes(one.key)}
                            onChange={(e) => toggle(one.key, e.currentTarget.checked)}
                          />
                          <span class="config-said-text">
                            <textarea
                              rows={1}
                              aria-label="The line to add"
                              value={reworded()[one.key] ?? one.line}
                              onKeyDown={(e) => e.key === "Enter" && e.preventDefault()}
                              onInput={(e) => {
                                setReworded({ ...reworded(), [one.key]: e.currentTarget.value.replace(/\n/g, " ") });
                                if (!picked().includes(one.key)) toggle(one.key, true);
                              }}
                            />
                            <Show when={current() === one.key}>
                              <For each={one.said}>{(text) => <span class="config-hint">“{text}”</span>}</For>
                            </Show>
                          </span>
                          <span class="config-hint">{one.sessions} sessions</span>
                          <button
                            type="button"
                            class="config-icon-button"
                            aria-label="Don't suggest this again"
                            data-tip="Don't suggest this again"
                            onClick={() => hide(one.key)}
                          >
                            <CrossIcon />
                          </button>
                        </li>
                      )}
                    </For>
                  </ul>
                </section>
                <div class="config-field">
                  <span class="config-label">Add to</span>
                  <SelectMenu
                    below
                    label="Add to"
                    value={place().path}
                    text={place().label}
                    options={props.places.map((one) => ({ value: one.path, label: one.label }))}
                    onSelect={setPath}
                  />
                </div>
                <p class="config-note">The lines go to the end of the file, and are saved when you press Save there.</p>
              </Match>
            </Switch>
          </div>
          <div class="confirm-foot">
            <button type="button" class="confirm-cancel" onClick={close}>
              {found().length ? "Cancel" : "Close"}
            </button>
            <Show when={found().length}>
              <button
                type="button"
                class="confirm-action"
                disabled={!lines().length}
                onClick={() => {
                  props.onAdd(place(), lines());
                  close();
                }}
              >
                {lines().length ? `Add ${lines().length} ${lines().length === 1 ? "line" : "lines"}` : "Add"}
              </button>
            </Show>
          </div>
        </div>
      </div>
    </Portal>
  );
}
