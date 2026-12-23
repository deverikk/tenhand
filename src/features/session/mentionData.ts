import { invoke } from "@tauri-apps/api/core";
import { createRoot, createSignal } from "solid-js";
import { executeCommand } from "../../core";
import type { SessionSummary } from "./history";
import { aboutItem, foldersOf, type GithubItem } from "./mentions";

const FRESH_MS = 30_000;
const GITHUB_FRESH_MS = 60_000;
const NEWEST = 50;

interface Pull {
  number: number;
  title: string;
  draft: boolean;
  merged: boolean;
}

interface Issue {
  number: number;
  title: string;
  closed: boolean;
}

/** `unknown` until GitHub is asked, `none` for a folder that isn't kept there. */
export type GithubState = "unknown" | "asking" | "ready" | "none" | "signedOut" | "failed";

export interface FolderMentions {
  files: string[] | null;
  folders: string[];
  paths: ReadonlySet<string>;
  github: GithubState;
  repo: string | null;
  items: GithubItem[];
}

const NOTHING: FolderMentions = {
  files: null,
  folders: [],
  paths: new Set(),
  github: "unknown",
  repo: null,
  items: [],
};

const pullState = ({ draft, merged }: Pull): GithubItem["state"] => (merged ? "Merged" : draft ? "Draft" : "Open");

/** What can be mentioned with @, by folder. Kept, so the menu is there at once the next time. */
export const mentionData = createRoot(() => {
  const [places, setPlaces] = createSignal<Record<string, FolderMentions>>({});
  const [sessions, setSessions] = createSignal<SessionSummary[]>([]);
  const asked = new Map<string, number>();
  const get = (folder: string) => places()[folder] ?? NOTHING;
  const change = (folder: string, changes: Partial<FolderMentions>) =>
    setPlaces((all) => ({ ...all, [folder]: { ...(all[folder] ?? NOTHING), ...changes } }));
  const due = (what: string, fresh: number) => {
    if (Date.now() - (asked.get(what) ?? -Infinity) < fresh) return false;
    asked.set(what, Date.now());
    return true;
  };

  async function readGithub(folder: string) {
    if (get(folder).github !== "ready") change(folder, { github: "asking" });
    const repo = await invoke<string | null>("github_repo", { path: folder }).catch(() => null);
    if (!repo) return change(folder, { github: "none", items: [] });
    try {
      const [{ pulls }, { issues }] = await Promise.all([
        invoke<{ pulls: Pull[] }>("github_pull_requests", { repo, count: NEWEST }),
        invoke<{ issues: Issue[] }>("github_issues", { repo, closed: false, count: NEWEST }),
      ]);
      const items = [
        ...pulls.map((pull) => ({
          kind: "pull" as const,
          number: pull.number,
          title: pull.title,
          state: pullState(pull),
        })),
        ...issues.map(({ number, title, closed }) => ({
          kind: "issue" as const,
          number,
          title,
          state: closed ? ("Closed" as const) : ("Open" as const),
        })),
      ];
      change(folder, { github: "ready", repo, items });
    } catch {
      asked.delete(`github ${folder}`);
      const status = await invoke<{ account: unknown }>("github_status").catch(() => null);
      change(folder, { github: status && !status.account ? "signedOut" : "failed", repo, items: [] });
    }
  }

  return {
    get,
    sessions,
    load(folder: string) {
      if (folder && due(`files ${folder}`, FRESH_MS)) {
        void invoke<string[]>("mention_files", { cwd: folder })
          .catch(() => [])
          .then((files) => {
            const folders = foldersOf(files);
            change(folder, { files, folders, paths: new Set([...files, ...folders]) });
          });
      }
      if (due("sessions", FRESH_MS)) {
        void executeCommand<SessionSummary[]>("session.list")
          .then(setSessions)
          .catch(() => {});
      }
    },
    loadGithub(folder: string) {
      if (folder && due(`github ${folder}`, GITHUB_FRESH_MS)) void readGithub(folder);
    },
  };
});

export async function itemText(repo: string, item: GithubItem): Promise<string> {
  const { body } = await invoke<{ body: string }>(item.kind === "pull" ? "github_pull_detail" : "github_issue", {
    repo,
    number: item.number,
  });
  return aboutItem(item, body);
}

export async function sessionText(id: string, title: string): Promise<string> {
  const excerpt = await invoke<string>("session_excerpt", { sessionId: id }).catch(() => "");
  return `An earlier session in Tenhand, called "${title}".\n\n${excerpt || "What was said in it couldn't be read."}`;
}
