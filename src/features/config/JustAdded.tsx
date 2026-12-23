import { onCleanup, Show } from "solid-js";
import { Strip } from "../../ui/Strip";
import { justAdded, setJustAdded } from "./adding";
import { CheckIcon } from "./icons";

export function JustAdded(props: { key: string; name: string; undo(): void }) {
  onCleanup(() => setJustAdded(null));
  return (
    <Show when={justAdded()?.key === props.key && justAdded()}>
      {(added) => (
        <Strip
          icon={<CheckIcon />}
          title={`${props.name} is added`}
          body={added().body}
          onDismiss={() => setJustAdded(null)}
        >
          <button
            type="button"
            class="strip-button quiet"
            onClick={() => {
              setJustAdded(null);
              props.undo();
            }}
          >
            Undo
          </button>
        </Strip>
      )}
    </Show>
  );
}
