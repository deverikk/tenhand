import { createSignal, For, onCleanup, onMount } from "solid-js";
import { Spinner } from "../../ui/Spinner";
import { exitDialog } from "../../ui/motion";
import { workingBody, workingTitle, type OnClose, type WorkingItem } from "./closing";
import "../../ui/Confirm.css";
import "./ClosingDialog.css";

export function ClosingDialog(props: {
  working: WorkingItem[];
  onChoose(choice: Exclude<OnClose, "ask">, always: boolean): void;
  onCancel(): void;
}) {
  let dialog!: HTMLDivElement;
  let keep!: HTMLButtonElement;
  const returnTo = document.activeElement as HTMLElement | null;
  const [always, setAlways] = createSignal(false);
  onMount(() => keep.focus());
  onCleanup(() => returnTo?.focus());

  const onKeyDown = (e: KeyboardEvent) => {
    e.stopPropagation();
    if (e.key === "Escape") {
      e.preventDefault();
      props.onCancel();
    } else if (e.key === "Tab") {
      const stops = [...dialog.querySelectorAll<HTMLElement>("button, input")];
      const index = stops.indexOf(document.activeElement as HTMLElement);
      e.preventDefault();
      stops[(index + (e.shiftKey ? -1 : 1) + stops.length) % stops.length]?.focus();
    }
  };

  return (
    <div class="confirm-layer" ref={exitDialog} onKeyDown={onKeyDown}>
      <div class="confirm-scrim" onPointerDown={() => props.onCancel()} />
      <div
        class="confirm closing"
        role="alertdialog"
        aria-modal="true"
        aria-labelledby="closing-title"
        aria-describedby="closing-body"
        ref={dialog}
      >
        <h2 id="closing-title">{workingTitle(props.working.length)}</h2>
        <ul class="closing-list">
          <For each={props.working}>
            {(item) => (
              <li>
                {item.needsYou ? <span class="closing-waiting" role="img" aria-label="Needs you" /> : <Spinner />}
                <span class="closing-name">{item.title}</span>
                <span class="closing-place">{item.place}</span>
              </li>
            )}
          </For>
        </ul>
        <p id="closing-body">{workingBody(props.working.length)}</p>
        <label class="closing-always">
          <input type="checkbox" checked={always()} onChange={(e) => setAlways(e.currentTarget.checked)} />
          Do this every time
        </label>
        <div class="confirm-foot">
          <button type="button" class="closing-quit" onClick={() => props.onChoose("quit", always())}>
            Stop agents and quit
          </button>
          <button type="button" class="confirm-cancel" onClick={() => props.onCancel()}>
            Cancel
          </button>
          <button type="button" class="confirm-action" ref={keep} onClick={() => props.onChoose("tray", always())}>
            Keep running
          </button>
        </div>
      </div>
    </div>
  );
}
