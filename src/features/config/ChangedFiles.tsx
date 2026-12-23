import { createMemo, createSignal, Show } from "solid-js";
import { DiffView } from "../session/DiffView";
import { textDiff } from "../session/fileDiff";
import { FileGroups, ReadFirst } from "./Inside";
import { findings } from "./inspect";
import { arriving, type Change } from "./updates";

const isText = (change: Change) => (change.after !== null || change.gone) && (change.before ?? change.after) !== null;

const kind = (change: Change) =>
  change.gone ? "Removed" : change.before === null && isText(change) ? "New" : change.yours ? "You changed it too" : "";

export function ChangedFiles(props: { changes: Change[] }) {
  const [picked, setShown] = createSignal("");
  const shown = () => props.changes.find(({ name }) => name === picked()) ?? props.changes[0];
  const worth = createMemo(() => findings(arriving(props.changes)));
  return (
    <>
      <ReadFirst worth={worth()} onShow={setShown} />
      <div class="config-inside">
        <FileGroups
          files={props.changes}
          changed
          shown={shown()?.name}
          tip={(change) => (kind(change) ? `${change.name}. ${kind(change)}` : change.name)}
          onShow={setShown}
        />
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
    </>
  );
}
