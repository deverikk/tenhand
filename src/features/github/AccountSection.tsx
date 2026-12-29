import { openUrl } from "@tauri-apps/plugin-opener";
import { createSignal, For, onMount, Show } from "solid-js";
import type { SettingsSectionProps } from "../../core";
import { askConfirm } from "../../ui/confirm";
import { matchesQuery } from "../../ui/SettingRow";
import { Spinner } from "../../ui/Spinner";
import { describe, github, signOutWarning, type Account, type DeviceCode } from "./account";
import { dismissOnOutside } from "./MergeBox";
import "../../ui/Menu.css";
import "./AccountSection.css";

const ADD = "gh auth login";

const open = (url: string) => openUrl(url).catch((error) => console.error("[github] could not open GitHub", error));

async function openGitHub(code: DeviceCode) {
  await navigator.clipboard.writeText(code.userCode).catch(() => {});
  await open(code.verificationUri);
}

export function AccountSection(props: SettingsSectionProps) {
  onMount(() => void github.refresh());
  const [adding, setAdding] = createSignal(false);
  const [copied, setCopied] = createSignal(false);
  const none = () => github.accounts()?.length === 0;
  const add = () => {
    if (github.status()?.deviceFlow) return void github.signIn();
    setCopied(false);
    setAdding(true);
  };

  return (
    <Show when={matchesQuery(props.query, "GitHub", "accounts", "connected", "sign in", "pull requests")}>
      <section class="account-group">
        <h2>GitHub accounts</h2>
        <Show
          when={github.accounts()}
          fallback={
            <div class="account-row">
              <span class="account-description">{github.error() ?? "Checking…"}</span>
            </div>
          }
        >
          {(accounts) => (
            <For each={accounts()}>
              {(account) => <AccountRow account={account} several={accounts().length > 1} onSignIn={add} />}
            </For>
          )}
        </Show>
        <Show when={github.accounts()}>
          <div class="account-row">
            <Show
              when={github.code()}
              fallback={
                <Show
                  when={adding() || (none() && !github.status()?.deviceFlow)}
                  fallback={
                    <>
                      <span class="account-text">
                        <span class="account-description">
                          {none()
                            ? "Not connected. Sign in to see pull requests and checks."
                            : "One for work and one of your own can both stay signed in. Tenhand uses the one that can work with each project."}
                        </span>
                      </span>
                      <button type="button" class="account-button soft" onClick={add}>
                        {none() ? "Sign in" : "Add an account…"}
                      </button>
                    </>
                  }
                >
                  <span class="account-text">
                    <span class="account-description">
                      Run <code class="account-code">{ADD}</code> in a terminal, then check again.
                    </span>
                  </span>
                  <button
                    type="button"
                    class="account-button quiet"
                    onClick={() =>
                      void navigator.clipboard.writeText(ADD).then(
                        () => setCopied(true),
                        () => {},
                      )
                    }
                  >
                    {copied() ? "Copied" : "Copy"}
                  </button>
                  <button
                    type="button"
                    class="account-button soft"
                    disabled={github.busy()}
                    onClick={() => void github.refresh().then(() => !github.error() && setAdding(false))}
                  >
                    {github.busy() ? "Checking…" : "Check again"}
                  </button>
                </Show>
              }
            >
              {(code) => (
                <>
                  <span class="account-text">
                    <span class="account-description">
                      Enter <code class="account-code">{code().userCode}</code> on GitHub to sign in
                    </span>
                  </span>
                  <Spinner />
                  <button type="button" class="account-button primary" onClick={() => void openGitHub(code())}>
                    Copy code and open GitHub
                  </button>
                  <button type="button" class="account-button quiet" onClick={github.cancel}>
                    Cancel
                  </button>
                </>
              )}
            </Show>
          </div>
          <Show when={github.error()}>
            {(error) => (
              <p class="account-error" role="alert">
                {error()}
              </p>
            )}
          </Show>
        </Show>
      </section>
    </Show>
  );
}

function AccountRow(props: { account: Account; several: boolean; onSignIn(): void }) {
  let root!: HTMLSpanElement;
  let trigger!: HTMLButtonElement;
  const [menu, setMenu] = createSignal(false);
  dismissOnOutside(
    () => root,
    () => setMenu(false),
  );
  const pick = (run: () => unknown) => () => {
    setMenu(false);
    trigger.focus();
    void run();
  };
  const signOut = async () => {
    const { account } = props;
    const sure = await askConfirm({
      title: `Sign out ${account.login}?`,
      body: signOutWarning(account),
      action: "Sign out",
      danger: true,
    });
    if (sure) await github.signOut(account.login);
  };
  const onKeyDown = (event: KeyboardEvent) => {
    const step = { ArrowDown: 1, ArrowUp: -1 }[event.key];
    if (event.key === "Escape" && menu()) {
      event.stopPropagation();
      setMenu(false);
      trigger.focus();
    } else if (step && menu()) {
      event.preventDefault();
      const items = [...root.querySelectorAll<HTMLElement>("[role=menuitem]")];
      items[(items.indexOf(document.activeElement as HTMLElement) + step + items.length) % items.length]?.focus();
    }
  };

  return (
    <div class="account-row">
      <span class="account-tile" aria-hidden="true">
        {props.account.login.slice(0, 2).toUpperCase()}
      </span>
      <span class="account-text">
        <span class="account-label">{props.account.login}</span>
        <span class="account-description" classList={{ "account-error": !!props.account.trouble }}>
          {describe(props.account)}
        </span>
      </span>
      <Show when={props.several && props.account.newProjects}>
        <span class="account-tag">Used for new projects</span>
      </Show>
      <Show when={props.account.trouble}>
        <button type="button" class="account-button soft" onClick={() => props.onSignIn()}>
          Sign in…
        </button>
      </Show>
      <span class="account-more" ref={root} onKeyDown={onKeyDown}>
        <button
          type="button"
          class="account-button quiet icon"
          aria-label={`More for ${props.account.login}`}
          aria-haspopup="menu"
          aria-expanded={menu()}
          disabled={github.busy()}
          ref={trigger}
          onClick={() => {
            setMenu(!menu());
            if (menu()) queueMicrotask(() => root.querySelector<HTMLElement>("[role=menuitem]")?.focus());
          }}
        >
          <svg viewBox="0 0 16 16" aria-hidden="true">
            <path d="M3.5 8h.01M8 8h.01M12.5 8h.01" />
          </svg>
        </button>
        <Show when={menu()}>
          <div class="menu account-menu" role="menu" aria-label={props.account.login}>
            <Show when={props.several && !props.account.newProjects}>
              <button
                type="button"
                class="menu-item"
                role="menuitem"
                onClick={pick(() => github.useForNew(props.account.login))}
              >
                Use for new projects
              </button>
            </Show>
            <button
              type="button"
              class="menu-item"
              role="menuitem"
              onClick={pick(() => open("https://github.com/settings/applications"))}
            >
              Manage on github.com
            </button>
            <button type="button" class="menu-item account-out" role="menuitem" onClick={pick(signOut)}>
              Sign out…
            </button>
          </div>
        </Show>
      </span>
    </div>
  );
}
