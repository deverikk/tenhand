import { createSignal, Match, onCleanup, Show, Switch } from "solid-js";
import { Spinner } from "../../ui/Spinner";
import { busyText, clock, copiedText, failureText, seconds, type SetupChoice, type WorktreeSetup } from "./setup";
import "./SetupCard.css";

const Check = () => (
  <svg class="setup-check" viewBox="0 0 16 16" aria-hidden="true">
    <path d="M3.5 8.5l3 3 6-7" />
  </svg>
);

export function SetupCard(props: { setup: WorktreeSetup; onChoice: (choice: SetupChoice) => void }) {
  const [now, setNow] = createSignal(Date.now());
  const [logShown, setLogShown] = createSignal(false);
  const timer = setInterval(() => setNow(Date.now()), 1000);
  onCleanup(() => clearInterval(timer));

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
            <span class="setup-time">{clock(now() - setup().startedAt)}</span>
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
                  <span class="setup-value">{seconds(now() - setup().scriptStartedAt!)}</span>
                </Show>
              </div>
            )}
          </Show>
          <div class="setup-foot">
            <span>Your message sends when this finishes.</span>
            <Show when={setup().script}>{logButton(true)}</Show>
          </div>
          {log()}
        </section>
      </Match>
      <Match when={setup().status === "failed"}>
        <section class="setup-card failed" role="alert">
          <div class="setup-head">
            <span class="setup-diamond" aria-hidden="true" />
            Setup failed
          </div>
          <p>{failureText(setup())}</p>
          <div class="setup-actions">
            {logButton(false)}
            <button type="button" class="setup-button quiet" onClick={() => props.onChoice("retry")}>
              Retry
            </button>
            <button type="button" class="setup-button quiet" onClick={() => props.onChoice("start")}>
              Start anyway
            </button>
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
                <span class="setup-diamond" aria-hidden="true" />
                Setup failed, started anyway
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
