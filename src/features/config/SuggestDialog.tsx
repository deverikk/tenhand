import { createResource, createSignal, createUniqueId, For, Match, onMount, Show, Switch } from "solid-js";
import { Portal } from "solid-js/web";
import { SelectMenu } from "../../ui/SelectMenu";
import { Spinner } from "../../ui/Spinner";
import { exitDialog } from "../../ui/motion";
import "../../ui/Confirm.css";
import { samePath } from "../session/paths";
import { trapFocus } from "./dialog";
import type { Rule } from "./permissions";
import { permissionStore as store } from "./permissionStore";
import { suggestRules } from "./suggestRules";

/** Rules for the commands you keep allowing, to pick from. */
export function SuggestDialog(props: { rules: Rule[]; onClose(): void }) {
  const id = createUniqueId();
  let dialog!: HTMLDivElement;
  const returnTo = document.activeElement as HTMLElement | null;
  const [approved] = createResource(store.approved);
  const found = () => (approved.error || !approved() ? [] : suggestRules(approved()!, props.rules));
  const [picked, setPicked] = createSignal<string[]>([]);
  const [file, setFile] = createSignal(store.places()[0].file);
  const [saving, setSaving] = createSignal(false);
  const [error, setError] = createSignal("");
  const place = () => store.places().find((one) => samePath(one.file, file())) ?? store.places()[0];

  onMount(() => dialog.focus());
  const close = () => {
    props.onClose();
    returnTo?.focus();
  };
  const toggle = (start: string, on: boolean) =>
    setPicked((before) => (on ? [...before, start] : before.filter((other) => other !== start)));
  const go = async () => {
    setSaving(true);
    setError("");
    const rules = found().flatMap((one) => (picked().includes(one.start) ? one.rules : []));
    try {
      await store.change(
        [],
        rules.map((rule) => ({ file: place().file, kind: "allow", rule })),
      );
      close();
    } catch (reason) {
      setError(reason instanceof Error ? reason.message : String(reason));
      setSaving(false);
    }
  };

  return (
    <Portal>
      <div class="confirm-layer" ref={exitDialog} onKeyDown={(e) => trapFocus(e, dialog, close)}>
        <div class="confirm-scrim" onPointerDown={close} />
        <div
          class="confirm config-add rule"
          role="dialog"
          aria-modal="true"
          aria-labelledby={`${id}-title`}
          tabIndex={-1}
          ref={dialog}
        >
          <h2 id={`${id}-title`}>Suggested rules</h2>
          <div class="config-dialog config-form">
            <Switch
              fallback={
                <p class="config-note">
                  Nothing to suggest yet. Once you've allowed the same kind of command 3 times in this project, it shows
                  here. Anything that can delete or send is left out.
                </p>
              }
            >
              <Match when={approved.loading}>
                <Spinner />
              </Match>
              <Match when={approved.error}>
                <p class="config-hint bad" role="alert">
                  {String(approved.error)}
                </p>
              </Match>
              <Match when={found().length}>
                <section class="config-rule-list" aria-labelledby={`${id}-list`}>
                  <h3 id={`${id}-list`}>You always say yes to these</h3>
                  <ul>
                    <For each={found()}>
                      {(one) => (
                        <li>
                          <label class="config-tick config-suggested" data-tip={one.rules.join(" and ")}>
                            <input
                              type="checkbox"
                              checked={picked().includes(one.start)}
                              onChange={(e) => toggle(one.start, e.currentTarget.checked)}
                            />
                            <span class="config-mono">{one.start} *</span>
                            <span class="config-hint">{one.count} times</span>
                          </label>
                        </li>
                      )}
                    </For>
                  </ul>
                </section>
                <div class="config-field">
                  <span class="config-label">For</span>
                  <SelectMenu
                    below
                    label="For"
                    value={place().file}
                    text={`${place().label}: ${place().note}`}
                    options={store.places().map((one) => ({ value: one.file, label: one.label, detail: one.note }))}
                    onSelect={setFile}
                  />
                </div>
              </Match>
            </Switch>
          </div>
          <Show when={error()}>
            <p class="config-dialog-error" role="alert">
              {error()}
            </p>
          </Show>
          <div class="confirm-foot">
            <button type="button" class="confirm-cancel" onClick={close}>
              {found().length ? "Cancel" : "Close"}
            </button>
            <Show when={found().length}>
              <button
                type="button"
                class="confirm-action"
                disabled={!picked().length || saving()}
                onClick={() => void go()}
              >
                {picked().length ? `Allow ${picked().length}` : "Allow"}
              </button>
            </Show>
          </div>
        </div>
      </div>
    </Portal>
  );
}
