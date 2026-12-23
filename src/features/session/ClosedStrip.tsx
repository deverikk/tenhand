import { For, Show } from "solid-js";
import { closed, continueClosed, dismissClosed } from "./cutOff";
import { sessionTitle } from "./history";
import "../../ui/Strip.css";
import "./ClosedStrip.css";

export function ClosedStrip() {
  const kept = () =>
    closed().length === 1
      ? "1 session stopped. Its chat and changes are kept."
      : `${closed().length} sessions stopped. Their chats and changes are kept.`;
  return (
    <Show when={closed().length}>
      <section class="closed-strip" aria-labelledby="closed-strip-title">
        <span class="strip-mark" aria-hidden="true" />
        <div class="closed-strip-body">
          <div class="closed-strip-head">
            <div class="strip-text" role="status">
              <b id="closed-strip-title">Tenhand closed unexpectedly</b>
              <span>{kept()}</span>
            </div>
            <button type="button" class="strip-button quiet" onClick={dismissClosed}>
              Dismiss
            </button>
          </div>
          <ul class="closed-strip-list">
            <For each={closed()}>
              {(session) => (
                <li>
                  <span class="closed-strip-name">{sessionTitle(session)}</span>
                  <button
                    type="button"
                    class="strip-button"
                    aria-label={`Continue ${sessionTitle(session)}`}
                    onClick={() => void continueClosed(session.id)}
                  >
                    Continue
                  </button>
                </li>
              )}
            </For>
          </ul>
        </div>
      </section>
    </Show>
  );
}
