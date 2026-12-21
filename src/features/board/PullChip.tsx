import { Show } from "solid-js";
import { executeCommand } from "../../core";
import type { Card } from "./cards";
import { PullIcon } from "./icons";
import "./PullDialog.css";

/** The card's pull request; opens it in the GitHub view. */
export function PullChip(props: { card: Card }) {
  return (
    <Show when={props.card.pullRepo && props.card.pullNumber !== null ? props.card : null}>
      {(card) => (
        <button
          type="button"
          class="board-pull-chip mono"
          data-tip={`Open pull request #${card().pullNumber}`}
          onPointerDown={(e) => e.stopPropagation()}
          onClick={(e) => {
            e.stopPropagation();
            void executeCommand("github.openPull", {
              repo: card().pullRepo,
              number: card().pullNumber,
              tab: "conversation",
            });
          }}
        >
          <PullIcon />#{card().pullNumber}
        </button>
      )}
    </Show>
  );
}
