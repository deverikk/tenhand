import { Match, Show, Switch, type JSX } from "solid-js";
import { ClockIcon } from "../../ui/ClockIcon";
import { StopIcon } from "../../ui/commandIcons";
import { Strip } from "../../ui/Strip";
import { createTicking } from "../../ui/ticking";
import { limitName, resetText } from "../usage";
import { ArchivedStrip } from "./ArchivedStrip";
import { duration, otherModel, type Failure, type UsageWait } from "./waits";

function LimitStrip(props: {
  wait: UsageWait;
  otherModel: string | null;
  otherAccount: JSX.Element;
  onSwitch(): void;
  onStop(): void;
}) {
  const now = createTicking(10_000);
  const left = () => props.wait.until - now();
  return (
    <Strip
      icon={<ClockIcon />}
      title={`${limitName(props.wait.limit)} reached`}
      body={
        <>
          <Show when={!props.wait.held} fallback="Paused with the board's waiting cards">
            Goes on by itself at {resetText(props.wait.until, now())}
            <Show when={left() > 0}>
              <span aria-hidden="true">, in {duration(left())}</span>
            </Show>
          </Show>
        </>
      }
      below={
        <>
          {props.otherAccount}
          <Show when={props.otherModel}>
            {(model) => (
              <button type="button" class="strip-button" onClick={() => props.onSwitch()}>
                Switch to {model()}
              </button>
            )}
          </Show>
          <button type="button" class="strip-button quiet" onClick={() => props.onStop()}>
            Stop waiting
          </button>
        </>
      }
    />
  );
}

/** Says why the session doesn't go on, above the message box. */
export function WaitStrips(props: {
  sessionId: string;
  limit: UsageWait | null;
  failure: Failure | null;
  modelLabel(family: string): string | null;
  /** Offers to go on with another account. */
  otherAccount: JSX.Element;
  onSignIn(): void;
  onSwitch(family: string): void;
  onStopWaiting(): void;
  onRetry(): void;
  onNewSession(): void;
}) {
  const other = (limit: string) => {
    const family = otherModel(limit);
    return family && props.modelLabel(family);
  };
  const retry = (primary: boolean) => (
    <button type="button" class="strip-button" classList={{ primary }} onClick={() => props.onRetry()}>
      {props.failure?.cutOff && props.failure.cutOff !== "helper" ? "Continue" : "Try again"}
    </button>
  );
  return (
    <>
      <ArchivedStrip sessionId={props.sessionId} />
      <Switch>
        <Match when={props.limit}>
          {(wait) => (
            <LimitStrip
              wait={wait()}
              otherAccount={props.otherAccount}
              otherModel={other(wait().limit)}
              onSwitch={() => props.onSwitch(otherModel(wait().limit)!)}
              onStop={props.onStopWaiting}
            />
          )}
        </Match>
        <Match when={props.failure}>
          {(failure) => (
            <Strip
              failed={failure().cutOff !== "quit"}
              icon={<StopIcon />}
              title={failure().title}
              body={failure().body}
              below={
                failure().tooLong && (
                  <>
                    <button type="button" class="strip-button primary" onClick={() => props.onNewSession()}>
                      Continue in a new session
                    </button>
                    {retry(false)}
                  </>
                )
              }
            >
              <Show when={failure().signedOut}>
                <button type="button" class="strip-button primary" onClick={() => props.onSignIn()}>
                  Sign in…
                </button>
              </Show>
              <Show when={!failure().tooLong}>{retry(!failure().signedOut)}</Show>
            </Strip>
          )}
        </Match>
      </Switch>
    </>
  );
}
