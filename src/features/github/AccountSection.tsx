import { openUrl } from "@tauri-apps/plugin-opener";
import { onMount, Show } from "solid-js";
import type { SettingsSectionProps } from "../../core";
import { matchesQuery } from "../../ui/SettingRow";
import { Spinner } from "../../ui/Spinner";
import { describe, github, type DeviceCode } from "./account";
import "./AccountSection.css";

async function openGitHub(code: DeviceCode) {
  await navigator.clipboard.writeText(code.userCode).catch(() => {});
  await openUrl(code.verificationUri).catch((error) => console.error("[github] could not open GitHub", error));
}

export function AccountSection(props: SettingsSectionProps) {
  onMount(() => void github.refresh());
  const account = () => github.status()?.account;

  return (
    <Show when={matchesQuery(props.query, "GitHub", "connected", "sign in", "pull requests")}>
      <section class="account-group">
        <h2>Connected</h2>
        <div class="account-row">
          <span class="account-text">
            <span class="account-label">
              <span class="account-gh" aria-hidden="true">
                GH
              </span>
              GitHub
            </span>
            <Show when={github.code()} fallback={<span class="account-description">{describe(github.status())}</span>}>
              {(code) => (
                <span class="account-description">
                  Enter <code class="account-code">{code().userCode}</code> on GitHub to sign in
                </span>
              )}
            </Show>
            <Show when={github.error()}>{(error) => <span class="account-error">{error()}</span>}</Show>
          </span>
          <Show when={github.code()}>
            {(code) => (
              <>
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
          <Show when={!github.code() && github.status()}>
            {(status) => (
              <Show
                when={account()}
                fallback={
                  <Show
                    when={status().deviceFlow}
                    fallback={
                      <button
                        type="button"
                        class="account-button soft"
                        disabled={github.busy()}
                        onClick={() => void github.refresh()}
                      >
                        Check again
                      </button>
                    }
                  >
                    <button type="button" class="account-button soft" onClick={() => void github.signIn()}>
                      Sign in
                    </button>
                  </Show>
                }
              >
                {(signedIn) => (
                  <>
                    <span class="account-ok">
                      <i />
                      Connected
                    </span>
                    <Show when={signedIn().source === "tenhand"}>
                      <button
                        type="button"
                        class="account-button quiet"
                        disabled={github.busy()}
                        onClick={() => void github.signOut()}
                      >
                        Disconnect
                      </button>
                    </Show>
                    <Show when={signedIn().source === "gh" && status().deviceFlow}>
                      <button type="button" class="account-button quiet" onClick={() => void github.signIn()}>
                        Use another account
                      </button>
                    </Show>
                  </>
                )}
              </Show>
            )}
          </Show>
        </div>
      </section>
    </Show>
  );
}
