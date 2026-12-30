import { invoke } from "@tauri-apps/api/core";
import type { events as bus } from "../../core";
import type { PendingFile } from "./commitFiles";
import { changesText, leftText, type Going, type PickedParts } from "./commitParts";
import { fileName } from "./review";

export interface Uncommitted {
  branch: string | null;
  project: string;
  files: PendingFile[];
}

export type CommitOutcome =
  | { state: "done"; sha: string; left: number; hookAdded: string[] }
  | { state: "hookStopped"; output: string }
  | { state: "moved"; file: string };

export interface Committed {
  sha: string;
  count: number;
  left: number;
  path: string;
  /** The commit this one replaced. */
  before?: string;
  /** Set when some files went in only partly. */
  partly?: Going;
  /** Files a git hook added more of than was ticked. */
  hookAdded?: string[];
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

const goingText = (going: Going) =>
  going.whole ? `${files(going.whole)} and ${changesText(going.changes)}` : changesText(going.changes);

/** For a commit that takes only some changes of a file. */
export const partTitle = (going: Going) =>
  going.whole
    ? `Commit ${files(going.whole)} and part of ${going.leftIn.length} more`
    : `Commit part of ${files(going.leftIn.length)}`;

export const partAction = (going: Going) => `Commit ${goingText(going)}`;

export const committedText = (done: Pick<Committed, "count" | "before" | "partly">) => {
  const what = done.partly ? goingText(done.partly) : files(done.count);
  if (!done.before) return `Committed ${what}`;
  return done.count ? `Added ${what} to the last commit` : "Changed the last commit's message";
};

/** What a part commit left behind, or that a hook changed it. */
export function afterPartText(done: Pick<Committed, "partly" | "hookAdded">): string | null {
  const added = done.hookAdded ?? [];
  if (added.length) {
    const where = added.length === 1 ? fileName(added[0]) : `${added.length} files`;
    return `A git hook changed what went in for ${where}`;
  }
  return done.partly ? leftText(done.partly) : null;
}

export const commitPartRestText = (left: number) => (left === 1 ? "Commit it…" : "Commit them…");

export function hookLookedText(leftIn: string[]): { title: string; body: string } {
  const one = leftIn.length === 1;
  return {
    title: `The hook looked at the whole ${one ? "file" : "files"} on disk`,
    body: `So it can fail on something you left out in ${one ? fileName(leftIn[0]) : `${leftIn.length} files`}.`,
  };
}

export const commitRestText = (left: number) => (left === 1 ? "Commit the other one…" : `Commit the other ${left}…`);

export const fixHookPrompt = (output: string, repository: string | null = null) =>
  `A git hook stopped my commit${repository ? ` in ${repository}` : ""}. Fix what it reports, but don't commit. It said:\n\n${output}`;

export function unviewedNote(count: number): string | null {
  if (!count) return null;
  return `${count} ${count === 1 ? "file you haven't viewed is" : "files you haven't viewed are"} included.`;
}

/** The draft comes back as a sidecar event, matched to this request by its id. */
export function draftCommitMessage(
  events: typeof bus,
  path: string,
  files: string[],
  parts: PickedParts[],
): Promise<string> {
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
    invoke("draft_commit_message", { path, files, parts, requestId }).catch((error) => {
      sub.dispose();
      reject(error);
    });
  });
}
