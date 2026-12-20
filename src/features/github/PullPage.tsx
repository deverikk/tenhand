import { openUrl } from "@tauri-apps/plugin-opener";
import { Show } from "solid-js";
import { EmptyState } from "../../ui/EmptyState";
import { ExternalIcon, PullIcon } from "./icons";
import { pullStore } from "./pullStore";
import "./PullPage.css";

const STATE_LABEL = { open: "Open", draft: "Draft", merged: "Merged" };

export function PullPage() {
  const pull = () => pullStore.list()?.pulls.find((other) => other.number === pullStore.selected());
  const state = () => {
    const shown = pull();
    return shown?.merged ? "merged" : shown?.draft ? "draft" : "open";
  };

  return (
    <section class="pr-page">
      <Show
        when={pull()}
        fallback={
          <EmptyState icon={<PullIcon />} title="Pick a pull request" body="Choose one from the list to see it here." />
        }
      >
        {(shown) => (
          <header class="pr-head">
            <div class="pr-head-top">
              <span class={`pr-spill ${state()}`}>{STATE_LABEL[state()]}</span>
              <span class="pr-mono">{pullStore.repo()}</span>
              <span class="pr-gap" />
              <button
                type="button"
                class="pr-button quiet"
                onClick={() =>
                  void openUrl(shown().url).catch((error) => console.error("[github] could not open the PR", error))
                }
              >
                <ExternalIcon />
                Open on GitHub
              </button>
            </div>
            <h1>
              {shown().title} <span class="pr-num">#{shown().number}</span>
            </h1>
            <p class="pr-head-sub">
              {shown().author ?? "Someone"} · <span class="pr-mono">{shown().head}</span>
            </p>
          </header>
        )}
      </Show>
    </section>
  );
}
