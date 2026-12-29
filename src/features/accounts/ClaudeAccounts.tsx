import { createEffect, createSignal, For, on, onMount, Show } from "solid-js";
import type { SettingsSectionProps } from "../../core";
import { RowMenu } from "../../ui/RowMenu";
import { matchesQuery } from "../../ui/SettingRow";
import { Strip } from "../../ui/Strip";
import { LimitRow, readUsage, usageNow, usageOf } from "../usage";
import {
  dayText,
  describe,
  endsSoon,
  isKnown,
  labelOf,
  MAIN,
  methodName,
  planName,
  type ClaudeAccount,
} from "./accounts";
import { remove, signOut } from "./actions";
import { Avatar } from "./Avatar";
import { CONSOLE_LINK, LINKS, openPage } from "./links";
import { askSignIn } from "./SignInDialog";
import { claudeAccounts } from "./store";
import "../../ui/AccountRows.css";
import "./ClaudeAccounts.css";

const Chevron = () => (
  <svg class="claude-account-chevron" viewBox="0 0 16 16" aria-hidden="true">
    <path d="m6 3.5 4.5 4.5L6 12.5" />
  </svg>
);

export function ClaudeAccounts(props: SettingsSectionProps) {
  const [problem, setProblem] = createSignal<string | null>(null);
  const attempt = async (act: () => Promise<unknown>) => {
    setProblem(null);
    try {
      await act();
    } catch (error) {
      setProblem(String(error));
    }
  };
  onMount(() => void attempt(() => claudeAccounts.check()));

  return (
    <Show when={matchesQuery(props.query, "Claude", "accounts", "sign in", "plan", "limits", "billing", "privacy")}>
      <section class="account-group">
        <h2>Claude accounts</h2>
        <For each={claudeAccounts.all().map(({ id }) => id)}>
          {(id) => (
            <Show when={claudeAccounts.find(id)}>
              {(account) => <AccountRow account={account()} attempt={attempt} />}
            </Show>
          )}
        </For>
        <Show when={claudeAccounts.all().some(({ signedIn }) => signedIn !== false)}>
          <div class="account-row">
            <span class="account-text">
              <span class="account-description">
                One for work and one of your own can both stay signed in. They share your skills, settings and sessions.
              </span>
            </span>
            <button type="button" class="account-button soft" onClick={() => void attempt(() => askSignIn())}>
              Add an account…
            </button>
          </div>
        </Show>
        <Show when={problem()}>
          {(text) => (
            <p class="account-error" role="alert">
              {text()}
            </p>
          )}
        </Show>
      </section>
    </Show>
  );
}

function AccountRow(props: { account: ClaudeAccount; attempt(act: () => Promise<unknown>): Promise<void> }) {
  const [open, setOpen] = createSignal(false);
  const silent = () => claudeAccounts.silent(props.account.id);
  const about = () => describe(props.account, usageOf(props.account.id), silent(), usageNow());
  const signedOut = () => props.account.signedIn === false;
  createEffect(on(signedOut, (out) => out || readUsage(props.account.id)));
  const known = () => isKnown(props.account);
  const title = () => (signedOut() && !known() ? "Not signed in to Claude" : labelOf(props.account));
  const signIn = () => void props.attempt(() => askSignIn(props.account));

  return (
    <>
      <div class="account-row">
        <Avatar account={props.account} />
        <span class="account-text">
          <span class="account-label">{title()}</span>
          <span class="account-description" classList={{ "account-error": about().wrong }}>
            {about().text}
          </span>
        </span>
        <Show when={props.account.inUse && claudeAccounts.several()}>
          <span class="account-tag">In use</span>
        </Show>
        <Show when={silent()}>
          <button
            type="button"
            class="account-button soft"
            disabled={claudeAccounts.checking()}
            onClick={() => void props.attempt(() => claudeAccounts.check([props.account.id]))}
          >
            Try again
          </button>
        </Show>
        <Show when={signedOut()}>
          <button
            type="button"
            class="account-button"
            classList={{ primary: !known(), soft: known() }}
            onClick={signIn}
          >
            Sign in…
          </button>
        </Show>
        <Show when={!props.account.inUse && props.account.signedIn}>
          <button
            type="button"
            class="account-button soft"
            aria-label={`Use ${title()} for new sessions`}
            onClick={() => void props.attempt(() => claudeAccounts.use(props.account.id))}
          >
            Use
          </button>
        </Show>
        <Show when={known()}>
          <button
            type="button"
            class="account-button quiet icon"
            classList={{ open: open() }}
            aria-label={`Details of ${title()}`}
            aria-expanded={open()}
            onClick={() => setOpen(!open())}
          >
            <Chevron />
          </button>
        </Show>
        <Show when={known() || props.account.id !== MAIN}>
          <RowMenu
            name={title()}
            actions={[
              ...(signedOut()
                ? []
                : [
                    { label: "Sign in again…", run: signIn },
                    { label: "Sign out…", danger: true, run: () => props.attempt(() => signOut(props.account)) },
                  ]),
              ...(props.account.id === MAIN
                ? []
                : [{ label: "Remove…", danger: true, run: () => props.attempt(() => remove(props.account)) }]),
            ]}
          />
        </Show>
      </div>
      <Show when={endsSoon(props.account, usageNow())}>
        {(when) => (
          <div class="claude-account-note">
            <Strip title={`This sign-in ends ${when()}`} body="Signing in again makes it last.">
              <button type="button" class="strip-button" onClick={signIn}>
                Sign in again
              </button>
            </Strip>
          </div>
        )}
      </Show>
      <Show when={open()}>
        <Details account={props.account} />
      </Show>
    </>
  );
}

function Details(props: { account: ClaudeAccount }) {
  onMount(() => props.account.signedIn && readUsage(props.account.id));
  const usage = () => usageOf(props.account.id);
  const role = () => props.account.role && props.account.role.replaceAll("_", " ");
  const facts = (): [string, string | null | false][] => [
    ["Name", props.account.name],
    ["Organization", [props.account.org, role()].filter(Boolean).join(" · ")],
    ["Plan", planName(props.account)],
    ["Signed in with", props.account.signedIn && methodName(props.account)],
    [
      "Signed in until",
      props.account.signedIn && props.account.loginEnds && `About ${dayText(props.account.loginEnds)}`,
    ],
    ["Sessions", props.account.sessions ? `${props.account.sessions} started in Tenhand` : "None yet"],
    ["Folder", props.account.folder],
  ];
  const credits = () => {
    const found = usage()?.credits;
    if (!found) return null;
    if (!found.on) return "Off";
    return found.percent === null ? "On" : `On · ${Math.round(found.percent)}% of the monthly cap`;
  };

  return (
    <div class="claude-account-details">
      <Show when={props.account.overruled}>
        <Strip
          title={`${methodName(props.account)} is used instead of this account's plan`}
          body="It's set on this computer or in Claude Code's settings, and counts for every account."
        />
      </Show>
      <dl>
        <For each={facts().filter(([, value]) => value)}>
          {([name, value]) => (
            <>
              <dt>{name}</dt>
              <dd>{value}</dd>
            </>
          )}
        </For>
        <Show when={credits()}>
          {(text) => (
            <>
              <dt>Usage credits</dt>
              <dd>{text()}</dd>
            </>
          )}
        </Show>
      </dl>
      <Show when={usage()?.limits.length}>
        <div class="claude-account-limits">
          <For each={usage()!.limits}>{(limit) => <LimitRow limit={limit} now={usageNow()} />}</For>
        </div>
      </Show>
      <div class="claude-account-links">
        <b>In your browser</b>
        <For each={props.account.plan ? LINKS : [CONSOLE_LINK]}>
          {(link) => (
            <button type="button" onClick={() => openPage(link.url)}>
              <span>
                {link.title}
                <small>{link.detail}</small>
              </span>
              <svg viewBox="0 0 16 16" aria-hidden="true">
                <path d="M9.5 3H13v3.5M13 3 7.5 8.5M11 9.5V13H3V5h3.5" />
              </svg>
            </button>
          )}
        </For>
        <p>Claude Code can't change these. Check there that you're signed in as {labelOf(props.account)}.</p>
      </div>
    </div>
  );
}
