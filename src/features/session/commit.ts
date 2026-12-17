import { invoke } from "@tauri-apps/api/core";
import type { events as bus } from "../../core";

export interface Uncommitted {
  branch: string | null;
  files: string[];
}

export function splitMessage(message: string): { subject: string; details: string } {
  const [first = "", ...rest] = message.replace(/\r\n/g, "\n").trim().split("\n");
  return { subject: first.trim(), details: rest.join("\n").trim() };
}

export const joinMessage = (subject: string, details: string) =>
  [subject.trim(), details.trim()].filter(Boolean).join("\n\n");

export const commitTitle = (count: number) => `Commit ${count} ${count === 1 ? "file" : "files"}`;

export function unviewedNote(count: number): string | null {
  if (!count) return null;
  return `${count} ${count === 1 ? "file you haven't viewed is" : "files you haven't viewed are"} included.`;
}

/** The draft comes back as a sidecar event, matched to this request by its id. */
export function draftCommitMessage(events: typeof bus, path: string): Promise<string> {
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
    invoke("draft_commit_message", { path, requestId }).catch((error) => {
      sub.dispose();
      reject(error);
    });
  });
}
