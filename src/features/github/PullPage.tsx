import { invoke } from "@tauri-apps/api/core";
import { openUrl } from "@tauri-apps/plugin-opener";
import { createResource, createSignal, Match, Show, Switch } from "solid-js";
import { EmptyState } from "../../ui/EmptyState";
import { Busy, LoadNote, Skeleton } from "../../ui/Loading";
import { Markdown } from "../session/Markdown";
import { ExternalIcon, PullIcon } from "./icons";
import { PullFiles } from "./PullFiles";
import { pullStore } from "./pullStore";
import { mergeLine, stateOf, type ListError, type PullDetail } from "./pulls";
import "./PullPage.css";

const STATE_LABEL = { open: "Open", draft: "Draft", merged: "Merged", closed: "Closed" };

type Tab = "conversation" | "files";

const explain = (error: unknown) => {
  const known = error as ListError | undefined;
  if (known?.kind === "failed") return known.message;
  if (known?.kind === "offline") return "Couldn't reach GitHub.";
  if (known?.kind === "noAccess") return "Your account can't see this pull request.";
  if (known?.kind === "signedOut") return "Sign in to GitHub in Settings › Account.";
  return String(error);
};

export function PullPage() {
  const [tab, setTab] = createSignal<Tab>("conversation");
  const listed = () => pullStore.list()?.pulls.find((other) => other.number === pullStore.selected());
  const [detail, { refetch }] = createResource(
    () => {
      const repo = pullStore.repo();
      const number = pullStore.selected();
      return repo && number ? { repo, number } : null;
    },
    (key) => invoke<PullDetail>("github_pull_detail", key),
  );
  const shown = () => (detail.latest?.number === pullStore.selected() ? detail.latest : undefined);

  return (
    <section class="pr-page">
      <Show
        when={listed()}
        fallback={
          <EmptyState icon={<PullIcon />} title="Pick a pull request" body="Choose one from the list to see it here." />
        }
      >
        {(pull) => (
          <>
            <header class="pr-head">
              <div class="pr-head-top">
                <span class={`pr-spill ${stateOf(shown() ?? pull())}`}>{STATE_LABEL[stateOf(shown() ?? pull())]}</span>
                <span class="pr-mono">{pullStore.repo()}</span>
                <span class="pr-gap" />
                <button
                  type="button"
                  class="pr-button quiet"
                  onClick={() =>
                    void openUrl(pull().url).catch((error) => console.error("[github] could not open the PR", error))
                  }
                >
                  <ExternalIcon />
                  Open on GitHub
                </button>
              </div>
              <h1>
                {pull().title} <span class="pr-num">#{pull().number}</span>
              </h1>
              <div class="pr-head-sub">
                <Show when={shown()} fallback={<span class="pr-mono">{pull().head}</span>}>
                  {(full) => (
                    <>
                      <span>{mergeLine(full(), pullStore.list()?.viewer)}</span>
                      <span class="pr-branch pr-mono">{full().head}</span>
                      <span aria-label="into">→</span>
                      <span class="pr-branch pr-mono">{full().base}</span>
                      <span class="pr-mono">
                        <span class="pr-added">+{full().additions}</span>{" "}
                        <span class="pr-removed">−{full().deletions}</span>
                      </span>
                    </>
                  )}
                </Show>
              </div>
            </header>
            <nav class="pr-tabs" role="tablist" aria-label="Pull request sections">
              <button
                type="button"
                role="tab"
                aria-selected={tab() === "conversation"}
                onClick={() => setTab("conversation")}
              >
                Conversation
              </button>
              <button type="button" role="tab" aria-selected={tab() === "files"} onClick={() => setTab("files")}>
                Files
                <Show when={shown()}>{(full) => <span class="pr-tab-count">{full().files.length}</span>}</Show>
              </button>
            </nav>
            <div class="pr-tab-body">
              <Switch>
                <Match when={shown()}>
                  {(full) => (
                    <Show
                      when={tab() === "files"}
                      fallback={
                        <div class="pr-conversation">
                          <article class="pr-desc">
                            <header class="pr-desc-head">
                              <b>{full().author ?? "Someone"}</b> wrote
                            </header>
                            <Show when={full().body.trim()} fallback={<p class="pr-desc-empty">No description.</p>}>
                              <div class="pr-desc-body">
                                <Markdown text={full().body} repo={pullStore.repo()} chips />
                              </div>
                            </Show>
                          </article>
                        </div>
                      }
                    >
                      <PullFiles repo={pullStore.repo()!} pull={full()} />
                    </Show>
                  )}
                </Match>
                <Match when={detail.error}>
                  <div class="pr-conversation">
                    <LoadNote
                      failed
                      title="Couldn't read this pull request"
                      body={explain(detail.error)}
                      onRetry={() => void refetch()}
                    />
                  </div>
                </Match>
                <Match when={true}>
                  <Busy label="Reading the pull request" class="pr-conversation">
                    <Skeleton width="60%" />
                    <Skeleton width="85%" />
                    <Skeleton width="40%" />
                  </Busy>
                </Match>
              </Switch>
            </div>
          </>
        )}
      </Show>
    </section>
  );
}
