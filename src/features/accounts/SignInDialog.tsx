import { createSignal, For, onCleanup, onMount, Show } from "solid-js";
import { render } from "solid-js/web";
import { Spinner } from "../../ui/Spinner";
import { exitDialog } from "../../ui/motion";
import { isKnown, labelOf, type ClaudeAccount } from "./accounts";
import { cancelSignIn, sendCode, startSignIn } from "./store";
import "../../ui/Confirm.css";
import "../../ui/AccountRows.css";
import "./SignInDialog.css";

const WAYS = [
  { console: false, title: "Claude plan", detail: "Pro, Max, Team or Enterprise" },
  { console: true, title: "Anthropic Console", detail: "Pay for what you use, through the API" },
];

/** Signs in through Claude Code, without an account to a new one. Gives back nothing when it was called off. */
export function askSignIn(account?: ClaudeAccount): Promise<string | null> {
  const host = document.createElement("div");
  document.body.append(host);
  const returnTo = document.activeElement as HTMLElement | null;
  return new Promise((resolve) => {
    const dispose = render(
      () => (
        <SignInDialog
          account={account}
          onDone={(signedIn) => {
            dispose();
            host.remove();
            returnTo?.focus();
            resolve(signedIn);
          }}
        />
      ),
      host,
    );
  });
}

function SignInDialog(props: { account?: ClaudeAccount; onDone(account: string | null): void }) {
  let dialog!: HTMLDivElement;
  const [usesConsole, setUsesConsole] = createSignal(props.account?.method === "api_key");
  const [waiting, setWaiting] = createSignal<string | null>(null);
  const [link, setLink] = createSignal<string | null>(null);
  const [copied, setCopied] = createSignal(false);
  const [code, setCode] = createSignal("");
  const [sent, setSent] = createSignal(false);
  const [problem, setProblem] = createSignal<string | null>(null);
  let gone = false;
  const again = () => (props.account && isKnown(props.account) ? props.account : null);

  const start = async () => {
    const id = crypto.randomUUID();
    setProblem(null);
    setLink(null);
    setCode("");
    setSent(false);
    setWaiting(id);
    try {
      const request = { id, account: props.account?.id ?? null, console: usesConsole() };
      const { account } = await startSignIn(request, setLink);
      if (!gone) props.onDone(account);
    } catch (error) {
      if (!gone) setProblem(String(error));
    } finally {
      setWaiting(null);
    }
  };
  const cancel = () => {
    const id = waiting();
    if (id) void cancelSignIn(id).catch(() => {});
    props.onDone(null);
  };
  const submit = async () => {
    setProblem(null);
    try {
      await sendCode(waiting()!, code());
      setSent(true);
    } catch (error) {
      setProblem(String(error));
    }
  };
  const copy = async () => {
    await navigator.clipboard.writeText(link()!);
    setCopied(true);
    setTimeout(() => setCopied(false), 1500);
  };

  onMount(() => {
    dialog.focus();
    if (again()) void start();
  });
  onCleanup(() => (gone = true));

  const onKeyDown = (event: KeyboardEvent) => {
    if (event.key === "Escape") {
      event.preventDefault();
      event.stopPropagation();
      cancel();
    } else if (event.key === "Tab") {
      const stops = [...dialog.querySelectorAll<HTMLElement>("button:not(:disabled), input")];
      const edge = event.shiftKey ? stops[0] : stops.at(-1);
      const focused = document.activeElement;
      if (focused !== edge && !(event.shiftKey && focused === dialog)) return;
      event.preventDefault();
      (event.shiftKey ? stops.at(-1) : stops[0])?.focus();
    }
  };
  const title = () => {
    if (waiting()) return "Finish in your browser";
    if (again()) return `Sign in to ${labelOf(again()!)}`;
    return props.account ? "Sign in to Claude" : "Add a Claude account";
  };

  return (
    <div class="confirm-layer" ref={exitDialog} onKeyDown={onKeyDown}>
      <div class="confirm-scrim" />
      <div
        class="confirm sign-in"
        role="dialog"
        aria-modal="true"
        aria-labelledby="sign-in-title"
        tabIndex={-1}
        ref={dialog}
      >
        <h2 id="sign-in-title">{title()}</h2>
        <Show
          when={waiting()}
          fallback={
            <Show when={!again()} fallback={<p>Claude Code opens its sign-in in your browser.</p>}>
              <div class="sign-in-ways" role="radiogroup" aria-label="How this account pays">
                <For each={WAYS}>
                  {(way) => (
                    <label class="sign-in-way" classList={{ on: usesConsole() === way.console }}>
                      <input
                        type="radio"
                        name="sign-in-way"
                        checked={usesConsole() === way.console}
                        onChange={() => setUsesConsole(way.console)}
                      />
                      <span>
                        <b>{way.title}</b>
                        <small>{way.detail}</small>
                      </span>
                    </label>
                  )}
                </For>
              </div>
              <p>
                Claude Code opens its sign-in in your browser. Tenhand never sees your password.
                {props.account ? "" : " Your skills, settings and sessions are there for the new account too."}
              </p>
            </Show>
          }
        >
          <p class="sign-in-waiting" role="status">
            <Spinner />
            {sent() ? "Checking the code…" : `Waiting for ${usesConsole() ? "the Anthropic Console" : "claude.ai"}…`}
          </p>
          <p>Signed in there as someone else? Copy the link into another browser or a private window.</p>
          <form
            class="sign-in-code"
            onSubmit={(event) => {
              event.preventDefault();
              void submit();
            }}
          >
            <label for="sign-in-code">Code, if the page shows one</label>
            <div>
              <input
                id="sign-in-code"
                autocomplete="off"
                spellcheck={false}
                placeholder="Paste it here"
                value={code()}
                onInput={(event) => setCode(event.currentTarget.value)}
              />
              <button type="submit" class="account-button soft" disabled={!code().trim() || sent()}>
                Continue
              </button>
            </div>
          </form>
        </Show>
        <Show when={problem()}>
          {(text) => (
            <p class="sign-in-problem" role="alert">
              {text()}
            </p>
          )}
        </Show>
        <div class="confirm-foot">
          <Show when={waiting() && link()}>
            <button type="button" class="confirm-cancel sign-in-copy" onClick={() => void copy()}>
              {copied() ? "Copied" : "Copy link"}
            </button>
          </Show>
          <button type="button" class="confirm-cancel" onClick={cancel}>
            Cancel
          </button>
          <Show when={!waiting()}>
            <button type="button" class="confirm-action" onClick={() => void start()}>
              {problem() ? "Try again" : "Open the browser"}
            </button>
          </Show>
        </div>
      </div>
    </div>
  );
}
