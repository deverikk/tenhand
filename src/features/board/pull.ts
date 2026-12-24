import { invoke } from "@tauri-apps/api/core";
import { createSignal } from "solid-js";
import { events } from "../../core";
import type { Card } from "./cards";

export interface PullPlan {
  branch: string;
  repo: string | null;
  unpushed: number;
  uncommitted: number;
}

export interface OpenedPull {
  number: number;
  url: string;
}

/** Work on a branch that can become a pull request: a task's, or any session's. */
export interface PullRequest {
  path: string;
  base: string;
  branch: string | null;
  title: string;
  titleFrom: string;
  /** What was asked for, which Claude drafts the description from. */
  task: string;
  issue: number | null;
  onOpened(repo: string, number: number): Promise<void>;
}

export const [openingPull, setOpeningPull] = createSignal<PullRequest | null>(null);

export const canOpenPull = (card: Card) => !!card.worktree && card.pullNumber === null;

export const fromCard = (card: Card, onOpened: PullRequest["onOpened"]): PullRequest => ({
  path: card.worktree ?? "",
  base: card.base ?? "main",
  branch: card.branch,
  title: card.title,
  titleFrom: "From the card",
  task: card.prompt,
  issue: card.issueNumber,
  onOpened,
});

const plural = (n: number, one: string) => `${n} ${n === 1 ? one : `${one}s`}`;

export function pushHint(plan: PullPlan): string {
  const push = plan.unpushed ? `Pushes ${plural(plan.unpushed, "commit")} first.` : "The branch is pushed already.";
  return plan.uncommitted
    ? `${push} ${plural(plan.uncommitted, "uncommitted file")} stay${plan.uncommitted === 1 ? "s" : ""} out; commit first to include them.`
    : push;
}

/** One of the repository's own pull request templates. */
export interface Template {
  name: string;
  body: string;
}

/** What Claude writes where only you know the answer, the same words as in the sidecar's prompt. */
export const FILL_IN = "[Fill this in]";

export const partsToFill = (body: string) => body.split(FILL_IN).length - 1;

export const fillHint = (body: string) => `${plural(partsToFill(body), "part")} to fill in`;

/** Where the next part to fill in starts, looking on from the cursor and then from the top. */
export function nextToFill(body: string, from: number): number {
  const next = body.indexOf(FILL_IN, from);
  return next < 0 ? body.indexOf(FILL_IN) : next;
}

/** A draft comes back as a sidecar event, matched to its request by id. */
export function whenDrafted(ask: (requestId: string) => Promise<unknown>): Promise<string> {
  const requestId = crypto.randomUUID();
  return new Promise((resolve, reject) => {
    const sub = events.on("sidecar.event", ({ payload: event }) => {
      if (event.type === "pull.drafted" && event.payload.requestId === requestId) {
        sub.dispose();
        if (event.payload.body) resolve(event.payload.body);
        else reject(new Error(event.payload.error ?? "Claude couldn't draft a description."));
      } else if (event.type === "sidecar.exited") {
        sub.dispose();
        reject(new Error("The connection to Claude Code was lost."));
      }
    });
    ask(requestId).catch((error) => {
      sub.dispose();
      reject(error);
    });
  });
}

export const draftPullDescription = (
  work: PullRequest,
  repo: string | null,
  title: string,
  template?: string,
): Promise<string> =>
  whenDrafted((requestId) =>
    invoke("draft_pull_description", {
      path: work.path,
      base: work.base,
      repo,
      title,
      task: work.task,
      template: template ?? null,
      requestId,
    }),
  );
