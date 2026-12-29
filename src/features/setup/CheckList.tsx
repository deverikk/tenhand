import { homeDir } from "@tauri-apps/api/path";
import { openUrl } from "@tauri-apps/plugin-opener";
import { createSignal, For, Match, Show, Switch } from "solid-js";
import { executeCommand } from "../../core";
import { Spinner } from "../../ui/Spinner";
import { askSignIn } from "../accounts/SignInDialog";
import { claudeAccounts } from "../accounts/store";
import type { Check } from "./checks";
import { readiness } from "./readiness";
import "../../ui/Strip.css";
import "./CheckList.css";

const LABELS: Record<Check["state"], string> = {
  ok: "Ready",
  missing: "Missing",
  optional: "Optional",
  unknown: "Not sure",
  waiting: "Waiting",
};

function Mark(props: { state: Check["state"] }) {
  return (
    <span class={`ready-mark ${props.state}`} role="img" aria-label={LABELS[props.state]}>
      <svg viewBox="0 0 16 16" aria-hidden="true">
        <path
          d={
            props.state === "ok" ? "m3.5 8.5 3 3 6-7" : props.state === "waiting" ? "M4.5 8h7" : "M8 3.5v5.5M8 12.4v.1"
          }
        />
      </svg>
    </span>
  );
}

function Fix(props: { check: Check; command: string }) {
  const [copied, setCopied] = createSignal(false);
  const [error, setError] = createSignal<string>();
  const attempt = async (what: string, act: () => Promise<unknown>) => {
    setError();
    try {
      await act();
    } catch (reason) {
      console.error(`[setup] could not ${what}`, reason);
      setError(`Couldn't ${what}.`);
    }
  };
  const copy = async () => {
    await navigator.clipboard.writeText(props.command);
    setCopied(true);
    setTimeout(() => setCopied(false), 1500);
  };
  const openTerminal = async () => executeCommand("project.openTerminal", { path: await homeDir() });

  return (
    <>
      <div class="ready-command">
        <code>{props.command}</code>
        <button type="button" class="strip-button" onClick={() => void attempt("copy the command", copy)}>
          {copied() ? "Copied" : "Copy"}
        </button>
      </div>
      <div class="ready-fixes">
        <button type="button" class="strip-button" onClick={() => void attempt("open a terminal", openTerminal)}>
          Open terminal
        </button>
        <Show when={props.check.page}>
          {(page) => (
            <button
              type="button"
              class="strip-button quiet"
              onClick={() => void attempt("open the page", () => openUrl(page()))}
            >
              Other ways to install
            </button>
          )}
        </Show>
      </div>
      <Show when={error()}>
        <p class="ready-error" role="alert">
          {error()}
        </p>
      </Show>
    </>
  );
}

export function CheckList() {
  return (
    <Switch>
      <Match when={readiness.failed()}>
        <p class="ready-error" role="alert">
          Couldn't check this PC. Try again.
        </p>
      </Match>
      <Match when={!readiness.checks()}>
        <p class="ready-checking" role="status">
          <Spinner />
          Checking…
        </p>
      </Match>
      <Match when={readiness.checks()}>
        {(checks) => (
          <ul class="ready-list" aria-busy={readiness.checking()}>
            <For each={checks()}>
              {(check) => (
                <li>
                  <Mark state={check.state} />
                  <div class="ready-text">
                    <b>{check.title}</b>
                    <Show when={check.note}>
                      <span>{check.note}</span>
                    </Show>
                    <Show when={check.signIn}>
                      <div class="ready-fixes">
                        <button
                          type="button"
                          class="strip-button"
                          onClick={() =>
                            void askSignIn(claudeAccounts.find(claudeAccounts.inUse())).then((account) =>
                              account ? readiness.check() : undefined,
                            )
                          }
                        >
                          Sign in…
                        </button>
                      </div>
                    </Show>
                    <Show when={check.command}>{(command) => <Fix check={check} command={command()} />}</Show>
                  </div>
                </li>
              )}
            </For>
          </ul>
        )}
      </Match>
    </Switch>
  );
}
