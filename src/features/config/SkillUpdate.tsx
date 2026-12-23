import { invoke } from "@tauri-apps/api/core";
import { createMemo, createSignal, For, onCleanup, onMount, Show } from "solid-js";
import { Portal } from "solid-js/web";
import "../../ui/Confirm.css";
import { Strip } from "../../ui/Strip";
import { DiffView } from "../session/DiffView";
import { textDiff } from "../session/fileDiff";
import { trapFocus } from "./dialog";
import { FileIcon, PromptIcon } from "./icons";
import { findings } from "./inspect";
import type { SkillOrigin } from "./SkillSource";
import { arriving, type Change, type Update } from "./updates";

const isText = (change: Change) => (change.after !== null || change.gone) && (change.before ?? change.after) !== null;

export function SkillUpdate(props: { name: string; source: SkillOrigin; update: Update; onClose(): void }) {
  let dialog!: HTMLDivElement;
  const returnTo = document.activeElement as HTMLElement | null;
  const changes = () => props.update.changes;
  const [picked, setShown] = createSignal("");
  const shown = () => changes().find(({ name }) => name === picked()) ?? changes()[0];
  const [theirs, setTheirs] = createSignal(false);
  const [busy, setBusy] = createSignal(false);
  const [error, setError] = createSignal("");
  const yours = () => changes().filter((change) => change.yours);
  const worth = createMemo(() => findings(arriving(changes())));

  onMount(() => dialog.focus());
  onCleanup(() => returnTo?.focus());

  const attempt = async (command: string, args: object) => {
    setBusy(true);
    setError("");
    try {
      await invoke(command, { folder: props.source.folder(), ...args });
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

  const kind = (change: Change) =>
    change.gone
      ? "Removed"
      : change.before === null && isText(change)
        ? "New"
        : change.yours
          ? "You changed it too"
          : "";

  return (
    <Portal>
      <div class="confirm-layer" onKeyDown={(e) => trapFocus(e, dialog, props.onClose)}>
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
            <Show when={worth().length}>
              <div class="config-worth" role="group" aria-label="Read first">
                <b>{worth().length === 1 ? "Read this place first" : `Read these ${worth().length} places first`}</b>
                <For each={worth()}>
                  {(place) => (
                    <button type="button" onClick={() => setShown(place.file)}>
                      <span>{place.says}</span>
                      <span>
                        {place.file}, line {place.line}
                      </span>
                    </button>
                  )}
                </For>
              </div>
            </Show>
            <div class="config-inside">
              <div class="config-inside-files">
                <For
                  each={[
                    { title: "Can run", list: changes().filter(({ runs }) => runs) },
                    { title: "Text and other files", list: changes().filter(({ runs }) => !runs) },
                  ].filter(({ list }) => list.length)}
                >
                  {(group) => (
                    <>
                      <h3>
                        {group.title} · {group.list.length} changed
                      </h3>
                      <For each={group.list}>
                        {(change) => (
                          <button
                            type="button"
                            aria-current={shown()?.name === change.name ? "true" : undefined}
                            data-tip={kind(change) ? `${change.name}. ${kind(change)}` : change.name}
                            onClick={() => setShown(change.name)}
                          >
                            {change.runs ? <PromptIcon /> : <FileIcon />}
                            <span>{change.name}</span>
                          </button>
                        )}
                      </For>
                    </>
                  )}
                </For>
              </div>
              <Show when={shown()} keyed>
                {(change) => (
                  <div class="config-inside-text config-update-diff">
                    <Show
                      when={isText(change)}
                      fallback={<p class="config-note">This file isn't text, so the change can't be shown.</p>}
                    >
                      <DiffView diff={textDiff(change.before ?? "", change.after ?? "")} />
                    </Show>
                    <Show when={kind(change)}>
                      <span class="config-fact">{kind(change)}</span>
                    </Show>
                  </div>
                )}
              </Show>
            </div>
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
