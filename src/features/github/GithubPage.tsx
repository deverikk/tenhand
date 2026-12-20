import { Show } from "solid-js";
import { IssuePage } from "./IssuePage";
import { issueStore } from "./issueStore";
import { PullPage } from "./PullPage";

export function GithubPage() {
  return (
    <Show when={issueStore.view() === "issues"} fallback={<PullPage />}>
      <IssuePage />
    </Show>
  );
}
