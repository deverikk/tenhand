import { onCleanup, onMount } from "solid-js";
import { Portal } from "solid-js/web";
import { Switch } from "../../ui/SettingRow";
import { MinusIcon, PlusIcon } from "./icons";
import { fewer, more } from "./line";
import { placeBelow } from "./placeBelow";
import { queue } from "./queue";
import "./StartPopover.css";

export function AtOncePopover(props: { anchor: HTMLElement; onClose(): void }) {
  let popover!: HTMLDivElement;
  const { value, update } = queue.settings;

  const onOutside = (e: PointerEvent) => {
    const target = e.target as Element;
    if (!popover.contains(target) && !props.anchor.contains(target)) props.onClose();
  };
  onMount(() => {
    placeBelow(popover, props.anchor);
    popover.querySelector("button")?.focus();
    addEventListener("pointerdown", onOutside, true);
  });
  onCleanup(() => removeEventListener("pointerdown", onOutside, true));

  return (
    <Portal>
      <div
        class="start-popover at-once"
        role="dialog"
        aria-labelledby="at-once-title"
        ref={popover}
        onKeyDown={(e) => {
          if (e.key !== "Escape") return;
          e.preventDefault();
          e.stopPropagation();
          props.onClose();
          props.anchor.focus();
        }}
      >
        <div class="start-row">
          <b id="at-once-title">Agents at once</b>
          <button
            type="button"
            class="board-icon-button"
            aria-label="Fewer"
            aria-disabled={value().atOnce === 1}
            onClick={() => update({ atOnce: fewer(value().atOnce) })}
          >
            <MinusIcon />
          </button>
          <output class="at-once-count">{value().atOnce ?? "No limit"}</output>
          <button
            type="button"
            class="board-icon-button"
            aria-label="More"
            aria-disabled={value().atOnce === null}
            onClick={() => update({ atOnce: more(value().atOnce) })}
          >
            <PlusIcon />
          </button>
        </div>
        <span class="muted">
          For cards in every project together. Sessions you start yourself aren't held back, but they count.
        </span>
        <div class="menu-sep" />
        <div class="start-row">
          <span class="start-gap">Start waiting cards</span>
          <Switch
            label="Start waiting cards"
            checked={value().starting}
            onChange={(starting) => update({ starting })}
          />
        </div>
      </div>
    </Portal>
  );
}
