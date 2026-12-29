import { invoke } from "@tauri-apps/api/core";
import { createResource, onCleanup } from "solid-js";
import { events, executeCommand, type FeatureContext } from "../../core";
import { endedNotice, type AskClaudeReview, type ClaudeReviewState } from "./findings";
import { sessionTitle, type SessionSummary } from "./history";

export function registerClaudeReview(ctx: FeatureContext) {
  const register = <A>(
    id: string,
    title: string,
    command: string,
    wrap: (args: A) => object = (args) => args as object,
  ) => ctx.registerCommand({ id, title, category: "Session", run: (args: A) => invoke(command, { ...wrap(args) }) });
  register("review.askClaude", "Ask Claude to review the changes", "start_claude_review", (ask: AskClaudeReview) => ({
    ask,
  }));
  register("review.stopClaude", "Stop Claude's review", "stop_claude_review");
  register("review.readClaude", "Read Claude's review", "read_claude_review");
  register("review.acceptFinding", "Accept a comment from Claude", "accept_finding");
  register("review.dismissFinding", "Dismiss a comment from Claude", "dismiss_finding");
  register("review.reopenFinding", "Undo a decision on a comment from Claude", "reopen_finding");
  register("review.closeClaude", "Close Claude's review", "put_claude_review_away");
}

export function announceClaudeReviews(ctx: FeatureContext) {
  const announce = async (sessionId: string, finished: boolean) => {
    const [review, sessions] = await Promise.all([
      invoke<ClaudeReviewState>("read_claude_review", { sessionId }),
      invoke<SessionSummary[]>("list_sessions"),
    ]);
    const session = sessions.find(({ id }) => id === sessionId);
    if (!session) return;
    ctx.events.emit("notifications.post", {
      sessionId,
      kind: finished ? "finished" : "failed",
      title: sessionTitle(session),
      body: endedNotice(review),
      urgent: false,
      open: { command: "session.review", args: { sessionId } },
      actions: [],
    });
  };
  ctx.track(
    ctx.events.on("sidecar.event", ({ payload: event }) => {
      if (event.type !== "review.ended" || event.payload.reason === "stopped") return;
      if (event.payload.sessionId.startsWith("pull:")) return;
      const { sessionId, reason } = event.payload;
      announce(sessionId, reason === "completed").catch((error: unknown) => console.error("[review]", error));
    }),
  );
}

const NEWS = new Set(["review.progress", "review.comment", "review.summary", "review.ended", "sidecar.exited"]);

export function createClaudeReview(sessionId: () => string) {
  const [state, { refetch, mutate }] = createResource(sessionId, (id) =>
    executeCommand<ClaudeReviewState>("review.readClaude", { sessionId: id }).catch(() => null),
  );
  const news = events.on("sidecar.event", ({ payload: event }) => {
    if (!NEWS.has(event.type)) return;
    if ("sessionId" in event.payload && event.payload.sessionId !== sessionId()) return;
    void refetch();
  });
  onCleanup(() => news.dispose());

  const act = async (command: string, args: object) => {
    try {
      await executeCommand(command, args);
    } finally {
      await refetch();
    }
  };
  return {
    running: () => state.latest?.running ?? null,
    outcome: () => state.latest?.outcome ?? null,
    findings: () => state.latest?.findings ?? [],
    state: () => state.latest ?? null,
    refresh: refetch,
    ask: (ask: AskClaudeReview) => act("review.askClaude", ask),
    stop: () => act("review.stopClaude", { sessionId: sessionId() }),
    accept: (id: number, line: number, endLine: number) => act("review.acceptFinding", { id, line, endLine }),
    dismiss: (id: number) => act("review.dismissFinding", { id }),
    reopen: (id: number) => act("review.reopenFinding", { id }),
    close: () => {
      mutate((now) => now && { ...now, outcome: null, findings: now.findings.filter((one) => one.status === "open") });
      return act("review.closeClaude", { sessionId: sessionId() });
    },
  };
}
