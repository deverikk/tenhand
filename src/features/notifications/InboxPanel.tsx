import { createSignal, For, Match, onCleanup, onMount, Show, Switch } from "solid-js";
import { Portal } from "solid-js/web";
import { byDay, shortAgo, type Asking, type Entry, type Inbox, waitedFor } from "./inbox";
import { CheckIcon, EmptyState } from "../../ui/EmptyState";
import { Busy, createLoadPhase, LoadNote, Skeleton, type LoadPhase } from "../../ui/Loading";
import { exitOnClose } from "../../ui/motion";
import "./InboxPanel.css";

type Tab = "all" | "needs" | "unread";

export interface InboxActions {
  open(sessionId: string): void;
  openTarget(target: string): void;
  respond(request: Asking, decision: "allow" | "deny"): void;
  settings(): void;
}

export function BellIcon() {
  return (
    <svg viewBox="0 0 16 16" aria-hidden="true">
      <path d="M4 11V7a4 4 0 0 1 8 0v4l1.5 1.5h-11zM6.5 14h3" />
    </svg>
  );
}

export function Bell(props: { inbox: Inbox; actions: InboxActions }) {
  const [open, setOpen] = createSignal(false);
  let button!: HTMLButtonElement;
  const count = () => props.inbox.count();
  const label = () => (count() ? `Notifications, ${count()} unread` : "Notifications");

  return (
    <>
      <button
        type="button"
        class="bell"
        aria-label={label()}
        data-tip="Notifications"
        aria-haspopup="dialog"
        aria-expanded={open()}
        ref={button}
        onClick={() => setOpen(!open())}
      >
        <BellIcon />
        <Show when={count()}>
          <span class="bell-count" aria-hidden="true">
            {count() > 9 ? "9+" : count()}
          </span>
        </Show>
      </button>
      <Show when={open()}>
        <Portal>
          <InboxPanel
            inbox={props.inbox}
            actions={props.actions}
            anchor={button}
            onClose={(refocus) => {
              setOpen(false);
              if (refocus) button.focus();
            }}
          />
        </Portal>
      </Show>
    </>
  );
}

function InboxPanel(props: {
  inbox: Inbox;
  actions: InboxActions;
  anchor: HTMLElement;
  onClose(refocus: boolean): void;
}) {
  const [tab, setTab] = createSignal<Tab>("all");
  const [now, setNow] = createSignal(Date.now());
  let panel!: HTMLDivElement;

  const onOutside = (e: Event) => {
    const target = e.target as Node;
    if (!panel.contains(target) && !props.anchor.contains(target)) props.onClose(false);
  };
  const onKeyDown = (e: KeyboardEvent) => {
    if (e.key === "Escape") props.onClose(true);
  };
  const place = () => {
    const box = props.anchor.getBoundingClientRect();
    panel.style.top = `${box.bottom + 4}px`;
    panel.style.right = `${Math.max(8, innerWidth - box.right)}px`;
  };
  const clock = setInterval(() => setNow(Date.now()), 30_000);

  onMount(() => {
    place();
    addEventListener("pointerdown", onOutside, true);
    addEventListener("resize", place);
    addEventListener("keydown", onKeyDown);
    panel.focus();
  });
  onCleanup(() => {
    clearInterval(clock);
    removeEventListener("pointerdown", onOutside, true);
    removeEventListener("resize", place);
    removeEventListener("keydown", onKeyDown);
  });

  const waiting = () => props.inbox.asking();
  const history = () => {
    if (tab() === "needs") return [];
    return byDay(tab() === "unread" ? props.inbox.unread() : props.inbox.entries(), now());
  };
  const empty = () => !waiting().length && !history().length;
  const historyPending = () => tab() !== "needs" && !props.inbox.loaded();
  const loadPhase = createLoadPhase(() => historyPending() && !props.inbox.loadError());
  const retry = () => void props.inbox.load().catch(() => {});
  const emptyText = () =>
    tab() === "needs"
      ? { title: "Nothing is waiting on you", body: "Permission requests and questions from sessions show up here." }
      : tab() === "unread"
        ? { title: "You're all caught up", body: "Notifications you've read stay under All." }
        : { title: "You're all caught up", body: "Sessions that finish, fail or need you will show up here." };

  const open = (sessionId: string) => {
    props.actions.open(sessionId);
    props.onClose(false);
  };
  const openEntry = (entry: Entry) => {
    void props.inbox.markRead([entry.id]);
    if (entry.target) {
      props.actions.openTarget(entry.target);
      props.onClose(false);
    } else if (entry.sessionId) open(entry.sessionId);
  };

  const tabs = (): { id: Tab; label: string }[] => {
    const needs = props.inbox.asking().length;
    const unread = props.inbox.count();
    return [
      { id: "all", label: "All" },
      { id: "needs", label: needs ? `Needs you · ${needs}` : "Needs you" },
      { id: "unread", label: unread ? `Unread · ${unread}` : "Unread" },
    ];
  };

  return (
    <div
      class="inbox"
      role="dialog"
      aria-label="Notifications"
      tabIndex={-1}
      ref={(el) => {
        panel = el;
        exitOnClose(el, document.body);
      }}
    >
      <div class="inbox-head">
        <b>Notifications</b>
        <button
          type="button"
          class="inbox-link"
          disabled={!props.inbox.unread().length}
          onClick={() => void props.inbox.readAll()}
        >
          Mark all read
        </button>
      </div>
      <div class="inbox-tabs" role="tablist" aria-label="Show">
        <For each={tabs()}>
          {(item) => (
            <button
              type="button"
              role="tab"
              class="inbox-tab"
              aria-selected={tab() === item.id}
              onClick={() => setTab(item.id)}
            >
              {item.label}
            </button>
          )}
        </For>
      </div>
      <div class="inbox-list">
        <Switch>
          <Match when={historyPending() && !waiting().length && props.inbox.loadError()}>
            {(error) => <LoadNote failed title="Couldn't load notifications" body={error()} onRetry={retry} />}
          </Match>
          <Match when={historyPending() && !waiting().length}>
            <InboxSkeleton phase={loadPhase()} onRetry={retry} />
          </Match>
          <Match when={empty()}>
            <EmptyState class="inbox-empty" icon={<CheckIcon />} title={emptyText().title} body={emptyText().body} />
          </Match>
        </Switch>
        <Show when={!empty()}>
          <Show when={waiting().length}>
            <div class="inbox-label">Needs you</div>
            <For each={waiting()}>
              {(request) => (
                <div class="inbox-item needs">
                  <span class="inbox-dot" aria-hidden="true" />
                  <span class="inbox-text">
                    <b>{request.title}</b>
                    <span>{request.body}</span>
                    <span class="inbox-actions">
                      <Show when={request.approvable}>
                        <button
                          type="button"
                          class="inbox-button primary"
                          onClick={() => props.actions.respond(request, "allow")}
                        >
                          Approve
                        </button>
                        <button
                          type="button"
                          class="inbox-button"
                          onClick={() => props.actions.respond(request, "deny")}
                        >
                          Deny
                        </button>
                      </Show>
                      <button type="button" class="inbox-button ghost" onClick={() => open(request.sessionId)}>
                        Open
                      </button>
                    </span>
                  </span>
                  <span class="inbox-when">{waitedFor(request.at, now())}</span>
                </div>
              )}
            </For>
          </Show>
          <For each={history()}>
            {(group) => (
              <>
                <div class="inbox-label">{group.label}</div>
                <For each={group.entries}>
                  {(entry) => (
                    <button
                      type="button"
                      class="inbox-item"
                      classList={{
                        unread: !entry.read,
                        failed: entry.kind === "failed" || entry.kind === "limitReached",
                        limit: entry.kind === "limitReached",
                        reset: entry.kind === "limitReset",
                      }}
                      onClick={() => openEntry(entry)}
                    >
                      <span class="inbox-dot" aria-hidden="true" />
                      <span class="inbox-text">
                        <b>{entry.title}</b>
                        <span>{entry.body}</span>
                      </span>
                      <span class="inbox-when">{shortAgo(entry.createdAt, now())}</span>
                    </button>
                  )}
                </For>
              </>
            )}
          </For>
        </Show>
      </div>
      <div class="inbox-foot">
        <span>Kept for 30 days</span>
        <button
          type="button"
          class="inbox-link"
          onClick={() => {
            props.actions.settings();
            props.onClose(false);
          }}
        >
          Notification settings
        </button>
      </div>
    </div>
  );
}

const SKELETON_ROWS = [
  ["70%", "45%"],
  ["82%", "38%"],
  ["60%", "50%"],
];

function InboxSkeleton(props: { phase: LoadPhase; onRetry: () => void }) {
  return (
    <Show when={props.phase !== "quiet"}>
      <Show when={props.phase === "slow"}>
        <LoadNote
          title="Still loading notifications"
          body="This is taking longer than usual."
          onRetry={() => props.onRetry()}
        />
      </Show>
      <Busy label="Loading notifications" still={props.phase === "slow"}>
        <For each={SKELETON_ROWS}>
          {([title, body]) => (
            <div class="inbox-skeleton-row">
              <Skeleton width="22px" height="22px" style={{ "border-radius": "7px" }} />
              <span class="inbox-skeleton-text">
                <Skeleton width={title} />
                <Skeleton width={body} height="8px" />
              </span>
            </div>
          )}
        </For>
      </Busy>
    </Show>
  );
}
