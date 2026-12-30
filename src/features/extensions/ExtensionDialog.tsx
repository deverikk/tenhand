import { createSignal, createUniqueId, For, Match, onCleanup, onMount, Show, Switch } from "solid-js";
import { Portal } from "solid-js/web";
import { SelectMenu } from "../../ui/SelectMenu";
import { exitDialog } from "../../ui/motion";
import { trapFocus } from "../config/dialog";
import { openDialog, type Values } from "./dialogs";
import { Letters } from "./icons";
import "../../ui/Confirm.css";
import "../config/Config.css";
import "./Extensions.css";

/** What an extension asks you, drawn here so that it can't look like Tenhand asking. */
export function ExtensionDialog() {
  return (
    <Show when={openDialog()} keyed>
      {({ name, dialog, answer }) => {
        let box!: HTMLDivElement;
        const title = createUniqueId();
        const returnTo = document.activeElement as HTMLElement | null;
        const [values, setValues] = createSignal<Values>(
          Object.fromEntries(dialog.fields.map((field) => [field.id, field.value])),
        );
        const set = (id: string, value: string | boolean) => setValues((now) => ({ ...now, [id]: value }));
        const text = (id: string) => String(values()[id] ?? "");
        const complete = () =>
          dialog.fields.every((field) => !("required" in field && field.required) || text(field.id).trim());
        const say = () => complete() && answer(values());
        onMount(() =>
          (
            box.querySelector<HTMLElement>("input, textarea, .menu-trigger") ??
            box.querySelector<HTMLElement>(".confirm-action")
          )?.focus(),
        );
        onCleanup(() => returnTo?.focus());
        return (
          <Portal>
            <div class="confirm-layer" ref={exitDialog} onKeyDown={(e) => trapFocus(e, box, () => answer(null))}>
              <div class="confirm-scrim" onPointerDown={() => answer(null)} />
              <div class="confirm config-add" role="dialog" aria-modal="true" aria-labelledby={title} ref={box}>
                <div class="extension-from">
                  <Letters name={name} /> from {name}
                </div>
                <h2 id={title}>{dialog.title}</h2>
                <Show when={dialog.text}>
                  <p class="extension-dialog-text">{dialog.text}</p>
                </Show>
                <Show when={dialog.fields.length}>
                  <div class="config-dialog config-form">
                    <For each={dialog.fields}>
                      {(field) => (
                        <Switch>
                          <Match when={field.type === "text" && field}>
                            {(it) => (
                              <label class="config-field">
                                <span class="config-label">{it().label}</span>
                                <input
                                  type="text"
                                  class="config-input"
                                  value={text(it().id)}
                                  placeholder={it().placeholder}
                                  required={it().required}
                                  onInput={(e) => set(it().id, e.currentTarget.value)}
                                  onKeyDown={(e) => e.key === "Enter" && !e.isComposing && say()}
                                />
                              </label>
                            )}
                          </Match>
                          <Match when={field.type === "longText" && field}>
                            {(it) => (
                              <label class="config-field">
                                <span class="config-label">{it().label}</span>
                                <textarea
                                  class="config-input area"
                                  rows={4}
                                  value={text(it().id)}
                                  placeholder={it().placeholder}
                                  required={it().required}
                                  onInput={(e) => set(it().id, e.currentTarget.value)}
                                />
                              </label>
                            )}
                          </Match>
                          <Match when={field.type === "choice" && field}>
                            {(it) => (
                              <div class="config-field">
                                <span class="config-label">{it().label}</span>
                                <SelectMenu
                                  below
                                  floating
                                  label={it().label}
                                  value={text(it().id)}
                                  text={text(it().id)}
                                  options={it().options.map((option) => ({ value: option, label: option }))}
                                  onSelect={(value) => set(it().id, value)}
                                />
                              </div>
                            )}
                          </Match>
                          <Match when={field.type === "tick"}>
                            <label class="config-tick">
                              <input
                                type="checkbox"
                                checked={values()[field.id] === true}
                                onChange={(e) => set(field.id, e.currentTarget.checked)}
                              />
                              {field.label}
                            </label>
                          </Match>
                        </Switch>
                      )}
                    </For>
                  </div>
                </Show>
                <div class="confirm-foot">
                  <Show when={dialog.cancel}>
                    <button type="button" class="confirm-cancel" onClick={() => answer(null)}>
                      {dialog.cancel}
                    </button>
                  </Show>
                  <button type="button" class="confirm-action" disabled={!complete()} onClick={say}>
                    {dialog.action}
                  </button>
                </div>
              </div>
            </div>
          </Portal>
        );
      }}
    </Show>
  );
}
