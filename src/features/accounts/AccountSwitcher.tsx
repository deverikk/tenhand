import { createEffect, createSignal, For, on, onCleanup, onMount, Show } from "solid-js";
import { executeCommand, type ActivityBarPopupProps } from "../../core";
import { exitOnClose } from "../../ui/motion";
import { LimitRow, readUsage, usageNow, usageOf } from "../usage";
import { aboutAccount, dayText, describe, labelOf, type ClaudeAccount } from "./accounts";
import { Avatar } from "./Avatar";
import { askSignIn } from "./SignInDialog";
import { claudeAccounts } from "./store";
import "./AccountSwitcher.css";

const Arrow = (props: { back?: boolean }) => (
  <svg viewBox="0 0 16 16" aria-hidden="true">
    <path d={props.back ? "M10 3.5 5.5 8l4.5 4.5" : "m6 3.5 4.5 4.5L6 12.5"} />
  </svg>
);

export function AccountSwitcher(props: ActivityBarPopupProps) {
  let panel!: HTMLDivElement;
  const [previewed, setPreviewed] = createSignal<string | null>(null);
  const [problem, setProblem] = createSignal<string | null>(null);
  const current = () => claudeAccounts.find(claudeAccounts.inUse());
  const others = () => claudeAccounts.all().filter(({ id }) => id !== claudeAccounts.inUse());

  const onOutside = (event: Event) => {
    const target = event.target as Node;
    if (!panel.contains(target) && !props.anchor.contains(target)) props.onClose(false);
  };
  const place = () => {
    const box = props.anchor.getBoundingClientRect();
    panel.style.left = `${box.right + 8}px`;
    panel.style.bottom = `${Math.max(8, innerHeight - box.bottom)}px`;
    panel.style.maxHeight = `${innerHeight - 24}px`;
  };
  onMount(() => {
    place();
    addEventListener("pointerdown", onOutside, true);
    addEventListener("resize", place);
    panel.focus();
    for (const { id, signedIn } of claudeAccounts.all()) if (signedIn !== false) readUsage(id);
    void claudeAccounts.check().catch(() => {});
  });
  onCleanup(() => {
    removeEventListener("pointerdown", onOutside, true);
    removeEventListener("resize", place);
  });

  const items = () => [...panel.querySelectorAll<HTMLElement>("[data-item]")];
  createEffect(
    on(
      previewed,
      (id, before) =>
        queueMicrotask(() => {
          const row = before && panel.querySelector<HTMLElement>(`[data-account="${before}"]`);
          (id ? items()[0] : row || panel)?.focus();
        }),
      { defer: true },
    ),
  );
  const onKeyDown = (event: KeyboardEvent) => {
    const focused = document.activeElement as HTMLElement;
    const account = focused.dataset.account;
    const step = { ArrowDown: 1, ArrowUp: -1 }[event.key];
    if (event.key === "Escape") {
      if (previewed()) setPreviewed(null);
      else props.onClose(true);
    } else if (event.key === "ArrowLeft" && previewed()) setPreviewed(null);
    else if (event.key === "ArrowRight" && account) setPreviewed(account);
    else if (step) {
      const all = items();
      const index = all.indexOf(focused);
      all[(index < 0 && step < 0 ? all.length - 1 : index + step + all.length) % all.length]?.focus();
    } else return;
    event.preventDefault();
    event.stopPropagation();
  };

  const use = async (account: ClaudeAccount) => {
    setProblem(null);
    try {
      if (account.signedIn === false) {
        props.onClose(true);
        await askSignIn(account);
        return;
      }
      await claudeAccounts.use(account.id);
      props.onClose(true);
    } catch (error) {
      setProblem(String(error));
    }
  };
  const settings = () => {
    props.onClose(false);
    void executeCommand("settings.open", { section: "account" });
  };

  return (
    <div
      class="account-switcher"
      role="dialog"
      aria-label="Claude accounts"
      tabIndex={-1}
      onKeyDown={onKeyDown}
      ref={(el) => {
        panel = el;
        exitOnClose(el, document.body);
      }}
    >
      <Show
        when={claudeAccounts.find(previewed() ?? "")}
        fallback={
          <>
            <Show when={current()}>{(account) => <Head account={account()} inUse />}</Show>
            <div class="menu-sep" role="presentation" />
            <For each={others().map(({ id }) => id)}>
              {(id) => (
                <Show when={claudeAccounts.find(id)}>
                  {(account) => {
                    const about = () => describe(account(), usageOf(id), claudeAccounts.silent(id), usageNow());
                    return (
                      <div class="switcher-row">
                        <button
                          type="button"
                          class="switcher-account"
                          data-item
                          data-account={id}
                          onClick={() => void use(account())}
                        >
                          <Avatar account={account()} />
                          <span>
                            <b>{labelOf(account())}</b>
                            <small classList={{ wrong: about().wrong }}>{about().text}</small>
                          </span>
                        </button>
                        <button
                          type="button"
                          class="switcher-look"
                          tabIndex={-1}
                          aria-label={`Look at ${labelOf(account())}`}
                          data-tip="Look before you switch"
                          onClick={() => setPreviewed(id)}
                        >
                          <Arrow />
                        </button>
                      </div>
                    );
                  }}
                </Show>
              )}
            </For>
            <div class="menu-sep" role="presentation" />
            <button
              type="button"
              class="switcher-item"
              data-item
              onClick={() => {
                props.onClose(true);
                void askSignIn();
              }}
            >
              Add an account…
            </button>
            <button type="button" class="switcher-item" data-item onClick={settings}>
              Manage accounts
              <Arrow />
            </button>
          </>
        }
      >
        {(account) => (
          <>
            <button type="button" class="switcher-back" onClick={() => setPreviewed(null)}>
              <Arrow back />
              All accounts
            </button>
            <Head account={account()} />
            <dl>
              <Show when={account().signedIn && account().loginEnds}>
                {(ends) => (
                  <>
                    <dt>Signed in until</dt>
                    <dd>About {dayText(ends())}</dd>
                  </>
                )}
              </Show>
              <dt>Sessions</dt>
              <dd>{account().sessions || "None yet"}</dd>
            </dl>
            <div class="switcher-actions">
              <button type="button" class="account-button primary" data-item onClick={() => void use(account())}>
                {account().signedIn === false ? "Sign in…" : "Use for new sessions"}
              </button>
              <button type="button" class="account-button soft" data-item onClick={settings}>
                Details
              </button>
            </div>
          </>
        )}
      </Show>
      <Show when={problem()}>
        {(text) => (
          <p class="switcher-problem" role="alert">
            {text()}
          </p>
        )}
      </Show>
    </div>
  );
}

function Head(props: { account: ClaudeAccount; inUse?: boolean }) {
  const about = () =>
    props.account.signedIn === false
      ? "Sign in again to use it"
      : [aboutAccount(props.account), props.inUse && "in use"].filter(Boolean).join(" · ");
  return (
    <>
      <div class="switcher-head">
        <Avatar account={props.account} large />
        <span>
          <b>{labelOf(props.account)}</b>
          <small classList={{ wrong: props.account.signedIn === false }}>{about()}</small>
        </span>
      </div>
      <Show when={props.account.signedIn !== false}>
        <For each={usageOf(props.account.id)?.limits ?? []}>
          {(limit) => <LimitRow limit={limit} now={usageNow()} />}
        </For>
      </Show>
    </>
  );
}
