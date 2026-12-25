import { createEffect, For, Show } from "solid-js";
import { blanksIn } from "./templates";

/** The text again behind its field, only to mark the blanks in it. */
export function Blanks(props: { text: string; field(): HTMLElement }) {
  let behind!: HTMLDivElement;
  const blanks = () => blanksIn(props.text);
  const follow = () => {
    const field = props.field();
    behind.style.width = `${field.clientWidth}px`;
    behind.scrollTop = field.scrollTop;
    behind.scrollLeft = field.scrollLeft;
  };
  createEffect(() => {
    if (!blanks().length) return;
    queueMicrotask(follow);
    props.field().onscroll = follow;
  });
  return (
    <Show when={blanks().length}>
      <div class="task-behind" aria-hidden="true" ref={behind}>
        <For each={blanks()}>
          {({ start, end }, index) => (
            <>
              {props.text.slice(blanks()[index() - 1]?.end ?? 0, start)}
              <mark>{props.text.slice(start, end)}</mark>
            </>
          )}
        </For>
        {props.text.slice(blanks().at(-1)?.end ?? 0)}
      </div>
    </Show>
  );
}
