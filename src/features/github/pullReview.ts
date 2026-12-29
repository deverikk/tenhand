import { invoke } from "@tauri-apps/api/core";
import { createEffect, createResource, createSignal, on } from "solid-js";
import type { FindingActions } from "../session/ClaudeReview";
import { createClaudeReview } from "../session/claudeReviewFeature";
import { placeNow, reviewable, type Finding, type Placed } from "../session/findings";
import type { ChangedFile, FileVersions } from "../session/review";
import { addPending, pendingComments, removePending } from "./pendingReview";
import { explain, type PullDetail } from "./pulls";

const PREFIX = "pull:";

/** What Claude's review of a pull request is kept under, where one of a session has its id. */
export const reviewKey = (repo: string, number: number) => `${PREFIX}${repo.toLowerCase()}#${number}`;

/** The repository is in lower case, as GitHub doesn't tell them apart. */
export function pullOfReview(key: string) {
  const found = /^pull:(.+)#(\d+)$/.exec(key);
  return found && { repo: found[1], number: Number(found[2]) };
}

/** An accepted comment in the words that will go to GitHub, until the person changes them. */
export const commentText = (finding: Finding) => `${finding.title}\n\n${finding.detail}`.trim();

export const pullFileVersions = (repo: string, pull: PullDetail, file: ChangedFile) =>
  invoke<FileVersions>("github_file_versions", {
    repo,
    before: pull.mergeBase,
    after: pull.headSha,
    file: file.path,
    oldFile: file.oldPath,
    status: file.status,
  });

/** Claude reading someone else's pull request before you comment on it. */
export function createPullReview(place: () => { repo: string; project: string; pull: PullDetail } | null) {
  const claude = createClaudeReview(() => {
    const at = place();
    return at ? reviewKey(at.repo, at.pull.number) : "";
  });
  const [closed, setClosed] = createSignal(false);
  const [busy, setBusy] = createSignal(false);
  const [starting, setStarting] = createSignal(false);
  const [stopping, setStopping] = createSignal(false);
  const [error, setError] = createSignal("");
  createEffect(
    on([() => place()?.pull.number, () => !!claude.running()], () => {
      setClosed(false);
      setStopping(false);
    }),
  );
  createEffect(on([() => place()?.repo, () => place()?.pull.number], () => setError("")));

  const open = () => claude.findings().filter((finding) => finding.status === "open");
  const readHead = () => claude.running()?.head ?? claude.outcome()?.head;
  const [places] = createResource(
    () => {
      const at = place();
      const findings = open();
      return at && findings.length && readHead() !== at.pull.headSha ? { ...at, findings } : null;
    },
    async ({ repo, pull, findings }) => {
      const versions = new Map<string, FileVersions | null>();
      for (const path of new Set(findings.map((finding) => finding.file))) {
        const file = pull.files.find((one) => one.path === path);
        versions.set(path, file ? await pullFileVersions(repo, pull, file).catch(() => null) : null);
      }
      return new Map(findings.map((finding) => [finding.id, placeNow(finding, versions.get(finding.file) ?? null)]));
    },
  );
  const isCurrent = () => readHead() === place()?.pull.headSha;
  const placed = (finding: Finding): Placed =>
    (!isCurrent() && places.latest?.get(finding.id)) || {
      line: finding.line,
      endLine: finding.endLine,
      changed: !isCurrent(),
    };
  const pendingOf = (finding: Finding) => {
    const at = place();
    return at && pendingComments(at.repo, at.pull.number).find((comment) => comment.finding === finding.id);
  };

  const during = async (work: () => Promise<unknown>) => {
    if (busy()) return;
    setBusy(true);
    setError("");
    try {
      await work();
    } catch (reason) {
      setError(explain(reason));
    } finally {
      await claude.refresh();
      setBusy(false);
    }
  };

  const decide = (finding: Finding, accepted: boolean) => invoke("decide_pull_finding", { id: finding.id, accepted });
  const actions: Omit<FindingActions, "show"> = {
    accept: (finding) =>
      void during(async () => {
        const at = place();
        const where = placed(finding);
        if (!at) return;
        if (where.changed) throw new Error("That line has changed since, so the comment has no place to go.");
        await decide(finding, true);
        const { file, side, snippet } = finding;
        const target = { side, line: where.line, endLine: where.endLine, snippet };
        addPending(at.repo, at.pull.number, file, target, commentText(finding), finding.id);
      }),
    dismiss: (finding) => void during(() => decide(finding, false)),
    reopen: (finding) =>
      void during(async () => {
        const at = place();
        const pending = pendingOf(finding);
        await invoke("reopen_finding", { id: finding.id });
        if (at && pending) removePending(at.repo, at.pull.number, pending.id);
      }),
  };

  return {
    state: claude.state,
    running: claude.running,
    shown: () => !!claude.running() || (!closed() && (!!claude.outcome() || claude.findings().length > 0)),
    hidden: () => closed() && open().length > 0,
    show: () => setClosed(false),
    open,
    placed,
    actions,
    busy,
    starting,
    stopping,
    error,
    forget: () => setError(""),
    decided(finding: Finding) {
      if (finding.status === "dismissed") return { text: "Dismissed", undo: true };
      return pendingOf(finding)
        ? { text: "Accepted. Now one of your comments", undo: true }
        : { text: "Accepted. The comment was sent or removed", undo: false };
    },
    files: () => reviewable(place()?.pull.files ?? []).map((file) => file.path),
    async start(files: string[], lookFor?: string) {
      const at = place();
      if (!at || starting() || claude.running()) return;
      const { number, base, headSha, mergeBase, title, body } = at.pull;
      setStarting(true);
      setError("");
      try {
        await invoke("start_pull_review", {
          ask: { project: at.project, repo: at.repo, number, base, headSha, mergeBase, title, body, files, lookFor },
        });
      } catch (reason) {
        setError(`Couldn't start the review: ${explain(reason)}`);
      } finally {
        await claude.refresh();
        setStarting(false);
      }
    },
    async stop() {
      setStopping(true);
      await claude.stop().catch((reason: unknown) => {
        setStopping(false);
        setError(`Couldn't stop the review: ${explain(reason)}`);
      });
    },
    close() {
      setClosed(true);
      if (!open().length) void claude.close().catch((reason: unknown) => setError(explain(reason)));
    },
  };
}

export type PullReview = ReturnType<typeof createPullReview>;
