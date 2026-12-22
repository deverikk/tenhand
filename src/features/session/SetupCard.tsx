import { createSignal, Match, Show, Switch } from "solid-js";
import { Spinner } from "../../ui/Spinner";
import { createTicking } from "../../ui/ticking";
import {
  busyText,
  clock,
  copiedText,
  failureText,
  failureTitle,
  quietText,
  seconds,
  SETUP_MINUTES,
  type SetupChoice,
  type WorktreeSetup,
} from "./setup";
import "./SetupCard.css";

const Check = () => (
  <svg class="setup-check" viewBox="0 0 16 16" aria-hidden="true">
    <path d="M3.5 8.5l3 3 6-7" />
  </svg>
);

const Stopped = () => (
  <svg class="setup-stopped" viewBox="0 0 16 16" aria-hidden="true">
    <rect x="4" y="4" width="8" height="8" rx="1.5" />
  </svg>
);

export function SetupCard(props: {
  setup: WorktreeSetup;
  onChoice: (choice: SetupChoice) => void;
  onStop: () => void;
}) {
  const now = createTicking();
  const [logShown, setLogShown] = createSignal(false);

  const setup = () => props.setup;
  const scriptRunning = () => setup().status === "running" && setup().scriptStartedAt !== null;
  const scriptDone = () => setup().code === 0;

  const log = () => (
    <Show when={logShown()}>
      <pre class="setup-log" tabindex="0" aria-label="Setup log">
        {setup().log.join("\n") || "Nothing printed yet."}
      </pre>
    </Show>
  );
  const youStopped = () => setup().how === "stopped";
  const mark = () => (
    <Show when={youStopped()} fallback={<span class="setup-diamond" aria-hidden="true" />}>
      <Stopped />
    </Show>
  );
  const logButton = (quiet: boolean) => (
    <button
      type="button"
      class="setup-button"
      classList={{ quiet }}
      aria-expanded={logShown()}
      onClick={() => setLogShown(!logShown())}
    >
      {logShown() ? "Hide log" : "Show log"}
    </button>
  );

  return (
    <Switch>
      <Match when={setup().status === "running"}>
        <section class="setup-card" aria-live="polite">
          <div class="setup-head">
            <Spinner />
            Getting the worktree ready
            <span class="setup-time">
              {clock(now() - setup().startedAt)}
              {scriptRunning() ? ` of ${SETUP_MINUTES} min` : ""}
            </span>
          </div>
          <div class="setup-row">
            <Check />
            <span>Worktree created</span>
            <span class="setup-value mono">{setup().branch}</span>
          </div>
          <Show
            when={setup().copied}
            fallback={
              <div class="setup-row">
                <Spinner />
                <span>Copying .env files</span>
              </div>
            }
          >
            {(copied) => (
              <Show when={copied().length}>
                <div class="setup-row">
                  <Check />
                  <span>{copiedText(copied())}</span>
                  <span class="setup-value">from your main checkout</span>
                </div>
              </Show>
            )}
          </Show>
          <Show when={setup().copied}>
            <Show
              when={setup().port}
              fallback={
                <div class="setup-row">
                  <Spinner />
                  <span>Picking a port</span>
                </div>
              }
            >
              {(port) => (
                <div class="setup-row">
                  <Show when={port().number} fallback={<span class="setup-diamond" aria-hidden="true" />}>
                    <Check />
                  </Show>
                  <Show when={port().number} fallback={<span data-tip={port().error ?? undefined}>No free port</span>}>
                    {(number) => <span class="mono">PORT={number()}</span>}
                  </Show>
                  <span class="setup-value">{busyText(port().busy)}</span>
                </div>
              )}
            </Show>
          </Show>
          <Show when={setup().script}>
            {(label) => (
              <div class="setup-row">
                <Switch fallback={<span class="setup-waiting">○</span>}>
                  <Match when={scriptDone()}>
                    <Check />
                  </Match>
                  <Match when={scriptRunning()}>
                    <Spinner />
                  </Match>
                </Switch>
                <span class="mono" classList={{ "setup-waiting": !scriptRunning() && !scriptDone() }}>
                  {label()}
                </span>
                <Show when={scriptRunning()}>
                  <span class="setup-value">{clock(now() - setup().scriptStartedAt!)}</span>
                </Show>
              </div>
            )}
          </Show>
          <Show when={scriptRunning() && quietText(setup(), now())}>
            {(text) => <span class="setup-quiet">{text()}</span>}
          </Show>
          <Show when={setup().script}>
            <div class="setup-foot">
              {logButton(false)}
              <Show when={scriptRunning()}>
                <button type="button" class="setup-button" onClick={() => props.onStop()}>
                  Stop
                </button>
              </Show>
            </div>
          </Show>
          {log()}
        </section>
        <p class="setup-note">Your message sends when this finishes.</p>
      </Match>
      <Match when={setup().status === "failed"}>
        <section class="setup-card failed" role={youStopped() ? "status" : "alert"}>
          <div class="setup-head">
            {mark()}
            {failureTitle(setup())}
          </div>
          <Show when={failureText(setup())}>{(text) => <p>{text()}</p>}</Show>
          <div class="setup-actions">
            <button type="button" class="setup-button primary" onClick={() => props.onChoice("retry")}>
              Try again
            </button>
            <button type="button" class="setup-button outline" onClick={() => props.onChoice("start")}>
              Start anyway
            </button>
            <Show when={!youStopped()}>{logButton(true)}</Show>
          </div>
          {log()}
        </section>
      </Match>
      <Match when={true}>
        <div class="setup-done">
          <Show
            when={setup().status === "ready"}
            fallback={
              <>
                {mark()}
                {failureTitle(setup())}, started anyway
              </>
            }
          >
            <Check />
            Worktree ready in {seconds((setup().endedAt ?? 0) - setup().startedAt)}
          </Show>
          <Show when={setup().log.length}>{logButton(true)}</Show>
        </div>
        {log()}
      </Match>
    </Switch>
  );
}
