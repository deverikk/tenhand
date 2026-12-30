import { createSignal, Show } from "solid-js";
import { executeCommand } from "../../core";
import { ClockIcon } from "../../ui/ClockIcon";
import { Strip } from "../../ui/Strip";
import { createTicking } from "../../ui/ticking";
import { resetText } from "../usage";
import { nextWakeup } from "./wakeupStore";
import { duration } from "./waits";

/** Says when a loop goes on by itself, above the message box. */
export function SleepStrip(props: { sessionId: string; onError(message: string): void }) {
  const now = createTicking(10_000);
  const [busy, setBusy] = createSignal(false);
  const run = (command: string) => {
    setBusy(true);
    executeCommand(command, { sessionId: props.sessionId })
      .catch((error) => props.onError(String(error)))
      .finally(() => setBusy(false));
  };
  return (
    <Show when={nextWakeup(props.sessionId)}>
      {(next) => {
        const left = () => next().at - now();
        return (
          <Strip
            failed={!!next().problem}
            icon={<ClockIcon />}
            title={next().problem ? "This loop couldn't go on" : `Sleeping until ${resetText(next().at, now())}`}
            body={
              next().problem ?? (
                <>
                  Goes on by itself
                  <Show when={left() > 0}>
                    <span aria-hidden="true">, in {duration(left())}</span>
                  </Show>
                  <Show when={next().reason}> · {next().reason}</Show>
                </>
              )
            }
            below={
              <>
                <button
                  type="button"
                  class="strip-button primary"
                  disabled={busy()}
                  onClick={() => run("session.wakeNow")}
                >
                  {next().problem ? "Try again" : "Wake now"}
                </button>
                <button
                  type="button"
                  class="strip-button quiet"
                  disabled={busy()}
                  onClick={() => run("session.stopLoop")}
                >
                  Stop the loop
                </button>
              </>
            }
          />
        );
      }}
    </Show>
  );
}
