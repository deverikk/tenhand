import { onCleanup, onMount, Show } from "solid-js";
import { Spinner } from "../../ui/Spinner";
import { ClockIcon } from "./icons";
import type { End } from "./paging";

function rowBefore(line: Element, stop?: Element | null) {
  let first: HTMLElement | null = null;
  for (let at = line.previousElementSibling; at && at !== stop; at = at.previousElementSibling) {
    if (!at.classList.contains("pr-row")) continue;
    if (stop === undefined) return at as HTMLElement;
    first = at as HTMLElement;
  }
  return first;
}

/** Says how much of a list is loaded and brings in the rest, by its button or by scrolling to it. */
export function EndLine(props: { end: End; onMore: () => Promise<void>; onScroll?: boolean; note?: string }) {
  let line!: HTMLDivElement;

  const more = async () => {
    const byKeyboard = line.querySelector(":focus-visible") !== null;
    const last = rowBefore(line);
    await props.onMore();
    if (!byKeyboard || document.activeElement !== document.body) return;
    (rowBefore(line, last) ?? line.querySelector("button") ?? last)?.focus();
  };

  onMount(() => {
    const list = line.parentElement!;
    const scrolled = () => {
      if (!props.onScroll || props.end.kind !== "more") return;
      if (line.getBoundingClientRect().top < list.getBoundingClientRect().bottom) void more();
    };
    list.addEventListener("scroll", scrolled, { passive: true });
    onCleanup(() => list.removeEventListener("scroll", scrolled));
  });

  return (
    <div class="pr-end" classList={{ failed: props.end.kind === "failed" }} ref={line}>
      <span class="pr-end-text" role="status">
        <Show when={props.end.kind === "loading"}>
          <Spinner />
        </Show>
        <Show when={props.end.kind === "failed"}>
          <span class="pr-end-mark" />
        </Show>
        <Show when={props.end.kind === "paused"}>
          <ClockIcon />
        </Show>
        {props.end.text}
      </span>
      <Show when={props.end.action} fallback={<Show when={props.end.kind === "done"}>{props.note}</Show>}>
        <button type="button" class="pr-button sunk" onClick={() => void more()}>
          {props.end.action}
        </button>
      </Show>
    </div>
  );
}
