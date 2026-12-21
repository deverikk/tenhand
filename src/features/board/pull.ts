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

/** The card whose pull request is being opened; the dialog shows while it's set. */
export const [openingPull, setOpeningPull] = createSignal<Card | null>(null);

export const canOpenPull = (card: Card) => !!card.worktree && card.pullNumber === null;

export const baseOf = (card: Card) => card.base ?? "main";

const plural = (n: number, one: string) => `${n} ${n === 1 ? one : `${one}s`}`;

export function pushHint(plan: PullPlan): string {
  const push = plan.unpushed ? `Pushes ${plural(plan.unpushed, "commit")} first.` : "The branch is pushed already.";
  return plan.uncommitted
    ? `${push} ${plural(plan.uncommitted, "uncommitted file")} stay${plan.uncommitted === 1 ? "s" : ""} out; commit first to include them.`
    : push;
}

/** The draft comes back as a sidecar event, matched to this request by its id. */
export function draftPullDescription(card: Card, repo: string | null, title: string): Promise<string> {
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
    invoke("draft_pull_description", {
      path: card.worktree,
      base: baseOf(card),
      repo,
      title,
      task: card.prompt,
      requestId,
    }).catch((error) => {
      sub.dispose();
      reject(error);
    });
  });
}
