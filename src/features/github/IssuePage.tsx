import { invoke } from "@tauri-apps/api/core";
import { openUrl } from "@tauri-apps/plugin-opener";
import { createEffect, createResource, createSignal, For, on, onCleanup, Show } from "solid-js";
import { commands, executeCommand } from "../../core";
import { EmptyState } from "../../ui/EmptyState";
import { Busy, LoadNote, Skeleton } from "../../ui/Loading";
import { Markdown } from "../session/Markdown";
import { ChevronIcon, ExternalIcon, IssueIcon, MergedIcon, PullIcon } from "./icons";
import { issueStore } from "./issueStore";
import { commentedAgo, labelColor, openedLine, type IssueComment, type IssueDetail, type LinkedPull } from "./issues";
import { dismissOnOutside } from "./MergeBox";
import { PostsAs } from "../session/PostsAs";
import { pullStore } from "./pullStore";
import { explain, type ListError } from "./pulls";
import "./MergeBox.css";
import "./PullPage.css";
import "./IssuePage.css";

const say = (error: unknown) =>
  (error as ListError | undefined)?.kind === "noAccess" ? "Your account can't see this issue." : explain(error);

function stateLabel(issue: { closed: boolean; stateReason: string | null }) {
  if (!issue.closed) return { label: "Open", tone: "open" };
  return issue.stateReason === "NOT_PLANNED"
    ? { label: "Not planned", tone: "draft" }
    : { label: "Closed", tone: "merged" };
}

function openLink(url: string) {
  void openUrl(url).catch((error) => console.error("[github] could not open the link", error));
}

export function IssuePage() {
  const [now, setNow] = createSignal(Date.now());
  const tick = setInterval(() => setNow(Date.now()), 30_000);
  onCleanup(() => clearInterval(tick));

  const listed = () => issueStore.list()?.issues.find((issue) => issue.number === issueStore.selected());
  const [detail, { refetch, mutate }] = createResource(
    () => {
      const repo = pullStore.repo();
      const number = issueStore.selected();
      return repo && number ? { repo, number } : null;
    },
    (key) => invoke<IssueDetail>("github_issue", key),
  );
  const shown = () => (detail.latest?.number === issueStore.selected() ? detail.latest : undefined);

  const [draft, setDraft] = createSignal("");
  const [busy, setBusy] = createSignal<string | null>(null);
  const [failure, setFailure] = createSignal<string | null>(null);
  const [closeMenu, setCloseMenu] = createSignal(false);
  createEffect(
    on(issueStore.selected, () => {
      setDraft("");
      setFailure(null);
      setCloseMenu(false);
    }),
  );

  const run = async (label: string, work: () => Promise<void>) => {
    setBusy(label);
    setFailure(null);
    try {
      await work();
    } catch (error) {
      setFailure(say(error));
    } finally {
      setBusy(null);
    }
  };

  const comment = (issue: IssueDetail) =>
    run("Commenting…", async () => {
      const body = draft().trim();
      if (!body) return;
      const posted = await invoke<IssueComment>("github_comment_on_issue", {
        repo: pullStore.repo(),
        number: issue.number,
        body,
      });
      mutate({ ...issue, discussion: [...issue.discussion, posted], comments: issue.comments + 1 });
      setDraft("");
      void issueStore.refresh(pullStore.repo(), true);
    });

  const setState = (issue: IssueDetail, open: boolean, reason?: "completed" | "not_planned") =>
    run(open ? "Reopening…" : "Closing…", async () => {
      setCloseMenu(false);
      await invoke("github_set_issue_state", { repo: pullStore.repo(), number: issue.number, open, reason });
      await refetch();
      await issueStore.refresh(pullStore.repo(), true);
    });

  const openLinked = (pull: LinkedPull) => {
    if (pullStore.list()?.pulls.some((other) => other.number === pull.number)) {
      issueStore.setView("pulls");
      pullStore.select(pull.number);
    } else openLink(pull.url);
  };

  return (
    <section class="pr-page">
      <Show
        when={listed() ?? shown()}
        fallback={
          <EmptyState icon={<IssueIcon />} title="Pick an issue" body="Choose one from the list to see it here." />
        }
      >
        {(issue) => (
          <>
            <header class="pr-head">
              <div class="pr-head-top">
                <span class={`pr-spill ${stateLabel(shown() ?? issue()).tone}`}>
                  {stateLabel(shown() ?? issue()).label}
                </span>
                <span class="pr-mono">{pullStore.repo()}</span>
                <span class="pr-gap" />
                <Show when={!issue().closed && commands.get("board.startFromIssue")}>
                  <button
                    type="button"
                    class="pr-button primary"
                    disabled={!shown()}
                    onClick={() => {
                      const full = shown();
                      if (full) void executeCommand("board.startFromIssue", full);
                    }}
                  >
                    Start agent
                  </button>
                </Show>
                <button type="button" class="pr-button quiet" onClick={() => openLink(issue().url)}>
                  <ExternalIcon />
                  Open on GitHub
                </button>
              </div>
              <h1>
                {issue().title} <span class="pr-num">#{issue().number}</span>
              </h1>
              <div class="pr-head-sub">
                <span>{openedLine(shown() ?? issue(), now())}</span>
              </div>
            </header>
            <nav class="pr-tabs" aria-label="Issue actions">
              <button type="button" role="tab" aria-selected="true">
                Discussion
                <Show when={(shown() ?? issue()).comments}>
                  <span class="pr-tab-count">{(shown() ?? issue()).comments}</span>
                </Show>
              </button>
              <Show when={shown()}>
                {(full) => (
                  <>
                    <span class="pr-tabs-gap" />
                    <span class="pr-tabs-tools">
                      <Show when={failure()}>
                        {(message) => (
                          <span class="pr-rerun-error" role="alert" data-tip={message()} data-tip-cut>
                            {message()}
                          </span>
                        )}
                      </Show>
                      <Show when={!full().closed && full().canClose}>
                        <span class="mg-split">
                          <button
                            type="button"
                            class="mg-split-main"
                            disabled={!!busy()}
                            onClick={() => void setState(full(), false, "completed")}
                          >
                            {busy() === "Closing…" ? busy() : "Close as done"}
                          </button>
                          <button
                            type="button"
                            class="mg-split-more"
                            aria-label="Other ways to close"
                            aria-haspopup="menu"
                            aria-expanded={closeMenu()}
                            disabled={!!busy()}
                            onClick={() => setCloseMenu(!closeMenu())}
                          >
                            <ChevronIcon />
                          </button>
                          <Show when={closeMenu()}>
                            <CloseMenu
                              onDone={() => void setState(full(), false, "completed")}
                              onNotPlanned={() => void setState(full(), false, "not_planned")}
                              onClose={() => setCloseMenu(false)}
                            />
                          </Show>
                        </span>
                      </Show>
                      <Show when={full().closed && full().canReopen}>
                        <button
                          type="button"
                          class="pr-button sunk"
                          disabled={!!busy()}
                          onClick={() => void setState(full(), true)}
                        >
                          {busy() === "Reopening…" ? busy() : "Reopen"}
                        </button>
                      </Show>
                    </span>
                  </>
                )}
              </Show>
            </nav>
            <div class="pr-tab-body">
              <Show
                when={shown()}
                fallback={
                  <Show
                    when={detail.error}
                    fallback={
                      <Busy label="Loading the issue">
                        <div class="pr-conversation">
                          <Skeleton width="60%" />
                          <Skeleton width="85%" />
                          <Skeleton width="40%" />
                        </div>
                      </Busy>
                    }
                  >
                    <div class="pr-conversation">
                      <LoadNote
                        failed
                        title="Couldn't load this issue"
                        body={say(detail.error)}
                        onRetry={() => void refetch()}
                      />
                    </div>
                  </Show>
                }
              >
                {(full) => (
                  <div class="pr-split">
                    <div class="pr-conversation">
                      <article class="pr-desc">
                        <header class="pr-desc-head">
                          <b>{full().author ?? "Someone"}</b> · {commentedAgo(full(), now())}
                        </header>
                        <Show when={full().body.trim()} fallback={<p class="pr-desc-empty">No description.</p>}>
                          <div class="pr-desc-body">
                            <Markdown text={full().body} repo={pullStore.repo()} chips />
                          </div>
                        </Show>
                      </article>
                      <Show when={full().discussion.length}>
                        <div class="iss-thread">
                          <For each={full().discussion}>
                            {(entry) => (
                              <article class="iss-comment">
                                <header>
                                  <b>
                                    {entry.author === issueStore.list()?.viewer ? "You" : (entry.author ?? "Someone")}
                                  </b>
                                  <span>{commentedAgo(entry, now())}</span>
                                </header>
                                <div class="iss-comment-body">
                                  <Markdown text={entry.body} repo={pullStore.repo()} chips />
                                </div>
                              </article>
                            )}
                          </For>
                        </div>
                      </Show>
                      <Show
                        when={full().canComment}
                        fallback={<p class="pr-desc-empty">This issue is locked, so only collaborators can comment.</p>}
                      >
                        <div class="iss-compose">
                          <textarea
                            aria-label="Comment"
                            placeholder="Leave a comment"
                            rows={3}
                            value={draft()}
                            disabled={busy() === "Commenting…"}
                            onInput={(e) => setDraft(e.currentTarget.value)}
                            onKeyDown={(event) => {
                              if (event.key === "Enter" && (event.ctrlKey || event.metaKey)) {
                                event.preventDefault();
                                void comment(full());
                              }
                            }}
                          />
                          <div class="iss-compose-foot">
                            <span class="iss-hint">
                              Ctrl+Enter posts · Markdown works
                              <PostsAs repo={pullStore.repo()} before=" · " />
                            </span>
                            <Show when={draft()}>
                              <button type="button" class="pr-button quiet" onClick={() => setDraft("")}>
                                Cancel
                              </button>
                            </Show>
                            <button
                              type="button"
                              class="pr-button sunk"
                              disabled={!draft().trim() || !!busy()}
                              onClick={() => void comment(full())}
                            >
                              {busy() === "Commenting…" ? busy() : "Comment"}
                            </button>
                          </div>
                        </div>
                      </Show>
                    </div>
                    <aside class="pr-side" aria-label="About this issue">
                      <section class="iss-box">
                        <h4>Assignees</h4>
                        <Show when={full().assignees.length} fallback={<p class="iss-none">No one yet.</p>}>
                          <For each={full().assignees}>
                            {(login) => (
                              <span class="iss-person">{login === issueStore.list()?.viewer ? "you" : login}</span>
                            )}
                          </For>
                        </Show>
                      </section>
                      <section class="iss-box">
                        <h4>Labels</h4>
                        <Show when={full().labels.length} fallback={<p class="iss-none">None.</p>}>
                          <div class="iss-labels">
                            <For each={full().labels}>
                              {(label) => (
                                <span class="iss-label">
                                  <i style={{ background: labelColor(label) }} />
                                  {label.name}
                                </span>
                              )}
                            </For>
                          </div>
                        </Show>
                      </section>
                      <section class="iss-box">
                        <h4>Linked</h4>
                        <Show when={full().linked.length} fallback={<p class="iss-none">No pull requests yet.</p>}>
                          <For each={full().linked}>
                            {(pull) => (
                              <button type="button" class="iss-linked" onClick={() => openLinked(pull)}>
                                <span
                                  class={`pr-state ${pull.state === "MERGED" ? "merged" : pull.state === "OPEN" ? "open" : "failed"}`}
                                >
                                  <Show when={pull.state === "MERGED"} fallback={<PullIcon />}>
                                    <MergedIcon />
                                  </Show>
                                </span>
                                <span class="iss-linked-title">{pull.title}</span>
                                <span class="pr-mono">#{pull.number}</span>
                              </button>
                            )}
                          </For>
                        </Show>
                      </section>
                    </aside>
                  </div>
                )}
              </Show>
            </div>
          </>
        )}
      </Show>
    </section>
  );
}

function CloseMenu(props: { onDone(): void; onNotPlanned(): void; onClose(): void }) {
  let menu!: HTMLDivElement;
  dismissOnOutside(
    () => menu,
    () => props.onClose(),
  );
  queueMicrotask(() => menu.querySelector<HTMLElement>("[role=menuitem]")?.focus());
  return (
    <div class="menu mg-menu iss-menu" role="menu" aria-label="Other ways to close" ref={menu}>
      <button type="button" class="menu-item mg-menu-item" role="menuitem" onClick={() => props.onDone()}>
        <span class="mg-menu-text">
          Close as done
          <span>It's fixed or finished</span>
        </span>
      </button>
      <button type="button" class="menu-item mg-menu-item" role="menuitem" onClick={() => props.onNotPlanned()}>
        <span class="mg-menu-text">
          Close as not planned
          <span>Won't fix, can't reproduce or a duplicate</span>
        </span>
      </button>
    </div>
  );
}
