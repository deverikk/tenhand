import { createSignal, For, onCleanup, onMount, Show } from "solid-js";
import { Portal } from "solid-js/web";
import "../../ui/Confirm.css";
import { Strip } from "../../ui/Strip";
import { exitDialog } from "../../ui/motion";
import { ChangedFiles } from "./ChangedFiles";
import { trapFocus } from "./dialog";
import { change } from "./news";
import type { SkillOrigin } from "./SkillSource";
import type { Update } from "./updates";

export function SkillUpdate(props: { name: string; source: SkillOrigin; update: Update; onClose(): void }) {
  let dialog!: HTMLDivElement;
  const returnTo = document.activeElement as HTMLElement | null;
  const changes = () => props.update.changes;
  const [theirs, setTheirs] = createSignal(false);
  const [busy, setBusy] = createSignal(false);
  const [error, setError] = createSignal("");
  const yours = () => changes().filter((change) => change.yours);

  onMount(() => dialog.focus());
  onCleanup(() => returnTo?.focus());

  const attempt = async (command: string, args: object) => {
    setBusy(true);
    setError("");
    try {
      await change(command, { folder: props.source.folder(), ...args });
      await props.source.settled();
      props.onClose();
    } catch (reason) {
      setError(String(reason));
      await props.source.again();
    }
    setBusy(false);
  };
  const skip = () => void attempt("skip_skill_update", {});
  const take = () => void attempt("update_skill", { agreed: yours().map(({ name }) => name) });

  return (
    <Portal>
      <div class="confirm-layer" ref={exitDialog} onKeyDown={(e) => trapFocus(e, dialog, props.onClose)}>
        <div class="confirm-scrim" onPointerDown={() => props.onClose()} />
        <div
          class="confirm config-add looking"
          role="dialog"
          aria-modal="true"
          aria-labelledby="update-skill-title"
          tabIndex={-1}
          ref={dialog}
        >
          <h2 id="update-skill-title">
            {props.name}{" "}
            <Show when={props.update.version && props.source.about()?.version}>
              <span class="config-versions">
                {props.source.about()!.version!.slice(0, 7)} → {props.update.version!.slice(0, 7)}
              </span>
            </Show>
          </h2>
          <div class="config-dialog">
            <ChangedFiles changes={changes()} />
            <Show when={yours().length}>
              <div class="config-field" role="radiogroup" aria-labelledby="update-yours">
                <span class="config-label" id="update-yours">
                  You've edited{" "}
                  {yours()
                    .map(({ name }) => name)
                    .join(", ")}{" "}
                  too
                </span>
                <div class="config-pair close">
                  <For
                    each={[
                      { label: "Keep mine", detail: "Skip this version", value: false },
                      { label: "Take theirs", detail: "Your changes in it go", value: true },
                    ]}
                  >
                    {(choice) => (
                      <label class="config-pick">
                        <input
                          type="radio"
                          name="update-choice"
                          checked={theirs() === choice.value}
                          onChange={() => setTheirs(choice.value)}
                        />
                        <span>
                          {choice.label}
                          <span class="config-hint">{choice.detail}</span>
                        </span>
                      </label>
                    )}
                  </For>
                </div>
              </div>
            </Show>
            <Show when={error()}>
              <Strip failed title="That didn't work" body={error()} />
            </Show>
          </div>
          <div class="confirm-foot">
            <Show
              when={!yours().length || theirs()}
              fallback={
                <button type="button" class="confirm-action" disabled={busy()} onClick={skip}>
                  Keep mine
                </button>
              }
            >
              <button type="button" class="confirm-cancel" disabled={busy()} onClick={skip}>
                Not now
              </button>
              <button type="button" class="confirm-action" disabled={busy()} onClick={take}>
                Update
              </button>
            </Show>
          </div>
        </div>
      </div>
    </Portal>
  );
}
