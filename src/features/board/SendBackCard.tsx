import { createResource, createSignal, Show } from "solid-js";
import { executeCommand } from "../../core";
import type { ReviewComment } from "../session";
import type { Card } from "./cards";
import { commentCount, offersStartOver } from "./notes";
import { sendBack } from "./sendBack";
import { SendBackPopover } from "./SendBackPopover";
import { setStartingOver } from "./startOver";

/** Asks what a finished card still needs before its agent goes on. */
export function SendBackCard(props: { card: Card; anchor: HTMLElement; onClose(): void }) {
  const [unsent] = createResource(() =>
    executeCommand<ReviewComment[]>("review.listComments", { sessionId: props.card.sessionId })
      .then((comments) => comments.filter((comment) => comment.status === "pending"))
      .catch(() => []),
  );
  const [along, setAlong] = createSignal(true);
  const comments = () => (along() ? (unsent() ?? []) : []);

  return (
    <SendBackPopover
      anchor={props.anchor}
      label="Send back to the agent"
      long
      canSend={(text) => !!text.trim() || comments().length > 0}
      onSend={(text) => sendBack(props.card, text, comments())}
      onClose={props.onClose}
      other={
        <Show when={offersStartOver(props.card)}>
          <button
            type="button"
            class="board-button ghost start-first"
            onClick={() => {
              props.onClose();
              setStartingOver(props.card);
            }}
          >
            Start over…
          </button>
        </Show>
      }
    >
      <Show when={unsent()?.length}>
        {(count) => (
          <label class="board-tick">
            <input type="checkbox" checked={along()} onChange={(e) => setAlong(e.currentTarget.checked)} />
            <span>
              {commentCount(count())}
              <small>Not sent yet</small>
            </span>
          </label>
        )}
      </Show>
    </SendBackPopover>
  );
}
