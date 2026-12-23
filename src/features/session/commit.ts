import { invoke } from "@tauri-apps/api/core";
import type { events as bus } from "../../core";
import type { PendingFile } from "./commitFiles";

export interface Uncommitted {
  branch: string | null;
  project: string;
  files: PendingFile[];
}

export type CommitOutcome = { state: "done"; sha: string; left: number } | { state: "hookStopped"; output: string };

export interface Committed {
  sha: string;
  count: number;
  left: number;
  path: string;
  /** The commit this one replaced. */
  before?: string;
}

export interface LastCommit {
  sha: string;
  message: string;
  at: number;
  /** Why nothing can be added to it. */
  closed: string | null;
}

export function splitMessage(message: string): { subject: string; details: string } {
  const [first = "", ...rest] = message.replace(/\r\n/g, "\n").trim().split("\n");
  return { subject: first.trim(), details: rest.join("\n").trim() };
}

export const joinMessage = (subject: string, details: string) =>
  [subject.trim(), details.trim()].filter(Boolean).join("\n\n");

const files = (count: number) => `${count} ${count === 1 ? "file" : "files"}`;

export const commitTitle = (count: number) => (count ? `Commit ${files(count)}` : "Commit changes");

export const committedText = (done: Pick<Committed, "count" | "before">) => {
  if (!done.before) return `Committed ${files(done.count)}`;
  return done.count ? `Added ${files(done.count)} to the last commit` : "Changed the last commit's message";
};

export const commitRestText = (left: number) => (left === 1 ? "Commit the other one…" : `Commit the other ${left}…`);

export const fixHookPrompt = (output: string) =>
  `A git hook stopped my commit. Fix what it reports, but don't commit. It said:\n\n${output}`;

export function unviewedNote(count: number): string | null {
  if (!count) return null;
  return `${count} ${count === 1 ? "file you haven't viewed is" : "files you haven't viewed are"} included.`;
}

/** The draft comes back as a sidecar event, matched to this request by its id. */
export function draftCommitMessage(events: typeof bus, path: string, files: string[]): Promise<string> {
  const requestId = crypto.randomUUID();
  return new Promise((resolve, reject) => {
    const sub = events.on("sidecar.event", ({ payload: event }) => {
      if (event.type === "commit.drafted" && event.payload.requestId === requestId) {
        sub.dispose();
        if (event.payload.message) resolve(event.payload.message);
        else reject(new Error(event.payload.error ?? "Claude couldn't draft a message."));
      } else if (event.type === "sidecar.exited") {
        sub.dispose();
        reject(new Error("The connection to Claude Code was lost."));
      }
    });
    invoke("draft_commit_message", { path, files, requestId }).catch((error) => {
      sub.dispose();
      reject(error);
    });
  });
}
