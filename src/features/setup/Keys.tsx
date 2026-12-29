import { For } from "solid-js";
import { parseTip } from "../../ui/tipText";

export const Keys = (props: { binding: string }) => (
  <span class="tour-keys">
    <For each={parseTip(props.binding).keys}>{(key) => <kbd>{key}</kbd>}</For>
  </span>
);
