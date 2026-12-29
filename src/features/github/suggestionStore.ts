import { invoke } from "@tauri-apps/api/core";
import { createSignal } from "solid-js";
import { executeCommand } from "../../core";
import type { Worktree } from "./branchSession";
import { pushProblem } from "./autofix";
import { explain } from "./pulls";

import { clash, type Pick } from "./suggestions";

interface AppliedCommit {
  sha: string;
  keys: string[];
  threads: string[];
}

/** Commits with suggestions that wait in a worktree until they are pushed. */
export interface AppliedHere {
  worktree: string;
  branch: string;
  commits: AppliedCommit[];
  /** Every commit there that GitHub doesn't have. */
  unpushed: number;
}

interface Place {
  repo: string;
  number: number;
  project: string;
  head: string;
  headSha: string;
}

type Outcome =
  | { state: "done"; sha: string; unpushed: number }
  | { state: "moved"; keys: string[] }
  | { state: "hookStopped"; output: string };

const KEY = "tenhand.github.appliedSuggestions";

const read = (): Record<string, AppliedHere> => {
  try {
    return (JSON.parse(localStorage.getItem(KEY) ?? "null") as Record<string, AppliedHere> | null) ?? {};
  } catch {
    return {};
  }
};

const samePath = (a: string, b: string) =>
  a.replaceAll("\\", "/").toLowerCase() === b.replaceAll("\\", "/").toLowerCase();

export function createSuggestions(place: () => Place | null, after: { pushed(threads: string[]): Promise<void> }) {
  const [applied, setApplied] = createSignal(read());
  const [picked, setPicked] = createSignal<Record<string, Pick[]>>({});
  const [moved, setMoved] = createSignal<ReadonlySet<string>>(new Set<string>());
  const [doing, setDoing] = createSignal<"apply" | "push" | "undo" | null>(null);
  const [trouble, setTrouble] = createSignal<{ of: string; title: string; body: string } | null>(null);

  const key = () => {
    const here = place();
    return here ? `${here.repo}#${here.number}` : "";
  };
  const picks = () => picked()[key()] ?? [];
  const setPicks = (list: Pick[]) => setPicked({ ...picked(), [key()]: list });
  const movedKey = (pick: string) => `${place()?.headSha}:${pick}`;
  const here = () => applied()[key()] ?? null;

  const save = (of: string, next: AppliedHere | null) => {
    const all = { ...applied() };
    if (next?.commits.length) all[of] = next;
    else delete all[of];
    setApplied(all);
    localStorage.setItem(KEY, JSON.stringify(all));
  };

  const during = async (what: "apply" | "push" | "undo", title: string, work: () => Promise<void>) => {
    if (doing()) return;
    const of = key();
    setDoing(what);
    setTrouble(null);
    try {
      await work();
    } catch (error) {
      setTrouble({ of, title, body: what === "push" ? pushProblem(error) : explain(error) });
    } finally {
      setDoing(null);
    }
  };

  const worktreeFor = async (at: Place) => {
    const worktrees = await executeCommand<Worktree[]>("project.listWorktrees", { repo: at.project });
    const found = worktrees.find((tree) => tree.branch === at.head && !tree.missing);
    if (found) return found.path;
    return (await invoke<{ path: string }>("checkout_worktree", { repo: at.project, branch: at.head })).path;
  };

  const apply = (list: Pick[]) =>
    during("apply", list.length === 1 ? "Couldn't apply it" : "Couldn't apply them", async () => {
      const at = place();
      if (!at || !list.length) return;
      const of = key();
      const worktree = await worktreeFor(at);
      const outcome = await invoke<Outcome>("apply_suggestions", {
        path: worktree,
        branch: at.head,
        headSha: at.headSha,
        suggestions: list,
      });
      if (outcome.state === "moved") {
        setMoved(new Set([...moved(), ...outcome.keys.map((one) => `${at.headSha}:${one}`)]));
        setPicked({ ...picked(), [of]: (picked()[of] ?? []).filter((pick) => !outcome.keys.includes(pick.key)) });
        if (list.length > 1)
          throw new Error(`${outcome.keys.length} of them don't fit any more, so nothing was changed.`);
        return;
      }
      if (outcome.state === "hookStopped") throw new Error(`A commit hook stopped it: ${outcome.output}`);
      const before = applied()[of];
      const keys = list.map((pick) => pick.key);
      save(of, {
        worktree,
        branch: at.head,
        commits: [
          ...(before && samePath(before.worktree, worktree) ? before.commits : []),
          { sha: outcome.sha, keys, threads: [...new Set(list.map((pick) => pick.thread))] },
        ],
        unpushed: outcome.unpushed,
      });
      setPicked({ ...picked(), [of]: (picked()[of] ?? []).filter((pick) => !keys.includes(pick.key)) });
    });

  return {
    picks,
    here,
    doing,
    trouble: () => (trouble()?.of === key() ? trouble() : null),
    forget: () => setTrouble(null),
    isPicked: (pick: Pick) => picks().some((other) => other.key === pick.key),
    isApplied: (pick: Pick) => !!here()?.commits.some((commit) => commit.keys.includes(pick.key)),
    isMoved: (pick: Pick) => moved().has(movedKey(pick.key)),
    clashOf: (pick: Pick) => clash(pick, picks()),
    add: (pick: Pick) => setPicks([...picks().filter((other) => !clash(pick, [other])), pick]),
    drop: (pick: Pick) => setPicks(picks().filter((other) => other.key !== pick.key)),
    clear: () => setPicks([]),
    apply,
    push: () =>
      during("push", "Couldn't push it", async () => {
        const waiting = here();
        const of = key();
        if (!waiting) return;
        await invoke("push_suggestions", {
          path: waiting.worktree,
          branch: waiting.branch,
          sha: waiting.commits.at(-1)!.sha,
        });
        save(of, null);
        await after.pushed([...new Set(waiting.commits.flatMap((commit) => commit.threads))]);
      }),
    undo: () =>
      during("undo", "Couldn't undo it", async () => {
        const waiting = here();
        const of = key();
        const last = waiting?.commits.at(-1);
        if (!waiting || !last) return;
        await invoke("undo_suggestions", { path: waiting.worktree, sha: last.sha });
        save(of, { ...waiting, commits: waiting.commits.slice(0, -1), unpushed: waiting.unpushed - 1 });
      }),
    /** For commits that were pushed or dropped somewhere else. */
    letGo: () => save(key(), null),
  };
}

export type Suggestions = ReturnType<typeof createSuggestions>;
