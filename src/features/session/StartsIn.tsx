import { Show } from "solid-js";
import { FolderIcon } from "../../ui/commandIcons";
import { baseName } from "./paths";
import "./StartsIn.css";

/** Says where Claude starts, only when that isn't where it works. */
export function StartsIn(props: { start: string | null; work: string }) {
  return (
    <Show when={props.start}>
      {(start) => (
        <span
          class="starts-in"
          tabIndex={0}
          data-tip={`Claude starts in ${start()}\nand works in ${props.work}`}
          aria-label={`Claude starts in ${start()} and works in ${props.work}`}
          role="note"
        >
          <FolderIcon />
          <span>Starts in {baseName(start())}</span>
        </span>
      )}
    </Show>
  );
}
