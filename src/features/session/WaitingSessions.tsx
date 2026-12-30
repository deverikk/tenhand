import { createSignal, Show } from "solid-js";
import { executeCommand } from "../../core";
import { Strip } from "../../ui/Strip";
import { waitingFor } from "./linkedStore";

/** Says that sessions this one started still wait for their turn. */
export function WaitingSessions(props: { sessionId: string; onError(message: string): void }) {
  const waiting = () => waitingFor(props.sessionId);
  const [busy, setBusy] = createSignal(false);
  const drop = () => {
    setBusy(true);
    executeCommand("session.dropWaiting", { sessionId: props.sessionId })
      .catch((error) => props.onError(String(error)))
      .finally(() => setBusy(false));
  };
  return (
    <Show when={waiting().length}>
      <Strip
        icon={
          <svg viewBox="0 0 16 16" aria-hidden="true">
            <path d="M2.5 3h4v4h-4zM9.5 9h4v4h-4zM6.5 5h5v4M4.5 7v4h5" />
          </svg>
        }
        title={waiting().length === 1 ? "1 session waits to start" : `${waiting().length} sessions wait to start`}
        body={waiting()
          .map(({ title }) => title)
          .join(", ")}
      >
        <button type="button" class="strip-button quiet" disabled={busy()} onClick={drop}>
          Don't start
        </button>
      </Strip>
    </Show>
  );
}
