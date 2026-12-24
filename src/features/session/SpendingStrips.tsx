import { createSignal, Show } from "solid-js";
import { Strip } from "../../ui/Strip";
import { sessionSettings } from "./sessionSettings";
import { amount, nearly, raisedLimit, shortAmount } from "./spending";

/** The limits already warned about, by session, so each is mentioned once. */
const [warned, setWarned] = createSignal<ReadonlyMap<string, number>>(new Map());

const MeterIcon = () => (
  <svg viewBox="0 0 16 16" aria-hidden="true">
    <path d="M3 12.5a5.5 5.5 0 1 1 10 0M8 9.5l2.5-3" />
  </svg>
);

/** Says that the session comes close to its spending limit, or has reached it. */
export function SpendingStrips(props: {
  sessionId: string;
  spent: number;
  running: boolean;
  onLimit(limit: number): void;
  onChange(): void;
}) {
  const limit = () => sessionSettings.of(props.sessionId).limit;
  const close = () => nearly(limit(), props.spent) && warned().get(props.sessionId) !== limit();
  const raised = () => raisedLimit(limit()!, props.spent);
  return (
    <>
      <Show when={!props.running && sessionSettings.atLimit(props.sessionId)}>
        <div class="limit-reached">
          <Strip
            icon={<span class="strip-dot" />}
            title={`Stopped at your ${amount(limit()!)} limit`}
            body="Changes so far are kept."
          >
            <button type="button" class="strip-button" onClick={() => props.onChange()}>
              Change limit
            </button>
            <button type="button" class="strip-button primary" onClick={() => props.onLimit(raised())}>
              Raise to {shortAmount(raised())}
            </button>
          </Strip>
        </div>
      </Show>
      <Show when={close()}>
        <Strip
          icon={<MeterIcon />}
          title={`${amount(props.spent)} of ${amount(limit()!)} used`}
          body="Claude stops at the limit."
          onDismiss={() => setWarned((all) => new Map(all).set(props.sessionId, limit()!))}
        >
          <button type="button" class="strip-button" onClick={() => props.onChange()}>
            Change limit
          </button>
        </Strip>
      </Show>
    </>
  );
}
