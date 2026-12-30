import { createRoot } from "solid-js";
import { describe, expect, it } from "vitest";
import { current } from "./current";
import type { ChannelEvent } from "./feature";
import { sessionPhase } from "./phase";
import { createRuns, isPaused } from "./runs";
import { cutOffFailure } from "./waits";

// Test events carry only the fields the store reads.
const event = (type: string, payload: object) => ({ type, payload }) as ChannelEvent;
const message = (sessionId: string, body: object) => event("session.message", { sessionId, message: body });
const textDelta = (sessionId: string, text: string) =>
  message(sessionId, {
    type: "stream_event",
    event: { type: "content_block_delta", delta: { type: "text_delta", text } },
  });
const asking = (sessionId: string, requestId: string) =>
  event("permission.requested", { sessionId, requestId, toolName: "Bash", input: { command: "npm test" } });

const setup = () => createRoot(createRuns);

describe("session runs", () => {
  it("keeps streaming a session that isn't shown", () => {
    const runs = setup();
    runs.begin("a", "Refactor the store", "C:\\code\\app");
    current.startNew();

    runs.handle(
      message("a", { type: "system", subtype: "init", cwd: "C:\\code\\app", permissionMode: "plan", model: "opus" }),
    );
    runs.handle(textDelta("a", "Working"));
    runs.handle(textDelta("a", " on it"));

    const run = runs.get("a")!;
    expect(runs.running("a")).toBe(true);
    expect(run.turns[0].streaming).toBe("Working on it");
    expect(run).toMatchObject({ workingIn: "C:\\code\\app", mode: "plan", model: "opus", hasHistory: true });
  });

  it("knows where a session works when it starts elsewhere, also once it was read back", () => {
    const runs = setup();
    const init = () => runs.handle(message("a", { type: "system", subtype: "init", cwd: "C:\\studio" }));
    const places = { startFolder: "C:\\studio", workFolder: "C:\\studio\\web" };
    runs.begin("a", "Fix it", "C:\\studio\\web");
    runs.handle(event("session.started", { sessionId: "a", ...places }));
    init();
    const elsewhere = { start: "C:\\studio", work: "C:\\studio\\web" };
    expect(runs.get("a")).toMatchObject({ workingIn: "C:\\studio\\web", elsewhere });

    runs.restore("b", [], true, null, null, elsewhere);
    expect(runs.get("b")!.elsewhere).toEqual(elsewhere);

    runs.handle(event("session.started", { sessionId: "a" }));
    init();
    expect(runs.get("a")).toMatchObject({ workingIn: "C:\\studio", elsewhere: null });
    runs.handle(event("session.started", { sessionId: "unknown" }));
    expect(runs.get("unknown")).toBeUndefined();
  });

  it("keeps a suggestion until the next message, and only after a reply that went well", () => {
    const runs = setup();
    const suggest = () => runs.handle(message("a", { type: "prompt_suggestion", suggestion: " run the\n tests " }));
    runs.begin("a", "Fix it", null);
    suggest();
    runs.handle(event("session.ended", { sessionId: "a", reason: "completed" }));
    expect(runs.get("a")!.suggestion).toBe("run the tests");
    runs.begin("a", "Something else", null);
    expect(runs.get("a")!.suggestion).toBeNull();
    suggest();
    runs.handle(event("session.ended", { sessionId: "a", reason: "stopped" }));
    expect(runs.get("a")!.suggestion).toBeNull();
    suggest();
    runs.dropSuggestion("a");
    expect(runs.get("a")!.suggestion).toBeNull();
  });

  it("follows how full a session is until it is read again, on screen or not", () => {
    const runs = setup();
    runs.begin("a", "Refactor the store", "C:\\code\\app");
    current.startNew();
    const usage = { input_tokens: 10, output_tokens: 5, cache_read_input_tokens: 100, cache_creation_input_tokens: 0 };
    runs.handle(message("a", { type: "assistant", message: { content: [], usage } }));
    expect(runs.get("a")!.filled).toBe(115);
    runs.handle(event("session.context", { sessionId: "a", reading: {} }));
    expect(runs.get("a")!.filled).toBeNull();
  });

  it("keeps a permission prompt waiting until it is answered", () => {
    const runs = setup();
    runs.begin("a", "Run the tests", null);
    runs.handle(asking("a", "r1"));

    current.startNew();
    runs.begin("b", "Something else", null);
    runs.handle(asking("b", "r2"));
    current.open("a");

    expect(runs.needsYou("a")).toBe(true);
    expect(runs.get("a")!.permissions.map((request) => request.requestId)).toEqual(["r1"]);

    runs.setAnswering("a", true);
    runs.handle(event("permission.settled", { sessionId: "a", requestId: "r1" }));
    expect(runs.needsYou("a")).toBe(false);
    expect(runs.get("a")!.answering).toBe(false);
    expect(runs.needsYou("b")).toBe(true);
  });

  it("puts a message Claude read into its turn, or opens the next turn with it", () => {
    const runs = setup();
    const read = (text: string, ownTurn: boolean) =>
      event("session.messagesRead", { sessionId: "a", messageIds: ["1"], text, ownTurn });
    runs.begin("a", "Build it", null);
    runs.handle(read("And the date", false));
    expect(runs.get("a")!.turns).toHaveLength(1);
    runs.handle(read("Now the changelog", true));
    const { turns } = runs.get("a")!;
    expect(turns.map(({ prompt, status }) => [prompt, status])).toEqual([
      ["Build it", "done"],
      ["Now the changelog", "running"],
    ]);
  });

  it("says why a turn was stopped", () => {
    const runs = setup();
    const stopped = event("session.ended", { sessionId: "a", reason: "stopped" });
    runs.begin("a", "Run the tests", null);
    runs.setStopping("a", true, "Stopped to read your message");
    runs.handle(stopped);
    runs.begin("a", "Wait", null);
    runs.setStopping("a", true);
    runs.handle(stopped);
    expect(runs.get("a")!.turns.map(({ detail }) => detail)).toEqual(["Stopped to read your message", "Stopped"]);
  });

  it("needs you when a worktree's setup fails, until it is answered", () => {
    const runs = setup();
    runs.begin("a", "Fix the tray", "C:\\code\\app");
    runs.begin("b", "Fix the toast", "C:\\code\\app");
    runs.startSetup("a", {
      branch: "fix/tray",
      startedAt: 0,
      copied: [],
      port: null,
      script: "npm ci",
      scriptStartedAt: 0,
      status: "running",
      how: null,
      code: null,
      error: null,
      log: [],
      lastOutputAt: null,
      endedAt: null,
    });
    expect(runs.needsYou("a")).toBe(false);

    runs.editSetup("a", (state) => (state.status = "failed"));
    runs.editSetup("b", (state) => (state.status = "failed"));
    expect(runs.needsYou("a")).toBe(true);
    expect(runs.needsYou("b")).toBe(false);
    expect(runs.waiting()).toBe(1);

    runs.editSetup("a", (state) => (state.status = "skipped"));
    expect(runs.needsYou("a")).toBe(false);
  });

  it("finishes the run and clears its prompts when it ends", () => {
    const runs = setup();
    runs.begin("a", "Run the tests", null);
    runs.handle(asking("a", "r1"));
    runs.setStopping("a", true);
    runs.handle(event("session.ended", { sessionId: "a", reason: "stopped" }));

    const run = runs.get("a")!;
    expect(runs.running("a")).toBe(false);
    expect(run).toMatchObject({ stopping: false, permissions: [] });
    expect(run.turns[0]).toMatchObject({ status: "stopped", detail: "Stopped" });
  });

  it("fails every live run when the connection drops", () => {
    const runs = setup();
    runs.begin("a", "One", null);
    runs.begin("b", "Two", null);
    runs.handle(event("sidecar.exited", { restarting: true }));

    expect(runs.running("a")).toBe(false);
    expect(runs.get("b")!.turns[0].status).toBe("failed");
  });

  it("offers to go on when the helper closes mid-reply, until it does", () => {
    const runs = setup();
    runs.begin("a", "One", null);
    runs.begin("b", "Two", null);
    runs.handle(textDelta("a", "Working"));
    runs.handle(event("sidecar.exited", { restarting: true }));
    expect(runs.get("a")!.failure).toMatchObject({ cutOff: "helper" });
    expect(runs.get("b")!.failure).toBeNull();

    runs.resume("a");
    expect(runs.get("a")!.failure).toBeNull();
    expect(runs.running("a")).toBe(true);
  });

  it("doesn't put saved history over a reply under way", () => {
    const runs = setup();
    runs.begin("a", "One", null);
    runs.restore("a", [], true, cutOffFailure("crash"));
    expect(runs.running("a")).toBe(true);
    expect(runs.get("a")!.failure).toBeNull();
  });

  it("reports a reply that couldn't start on its own session", () => {
    const runs = setup();
    runs.begin("a", "One", null);
    runs.begin("b", "Two", null);
    runs.handle(event("error", { message: "No such folder", command: { type: "session.start", sessionId: "b" } }));

    expect(runs.running("a")).toBe(true);
    expect(runs.get("b")!.turns[0].status).toBe("failed");
    expect(runs.get("b")!.notice).toMatchObject({ tone: "error", message: "No such folder" });
  });

  it("keeps a running session when asked to forget it", () => {
    const runs = setup();
    runs.begin("a", "One", null);
    runs.forget("a");
    expect(runs.get("a")).toBeDefined();
    runs.handle(event("session.ended", { sessionId: "a", reason: "done" }));
    runs.forget("a");
    expect(runs.get("a")).toBeUndefined();
  });

  const apiError = (error: string) =>
    message("a", {
      type: "assistant",
      is_api_error_message: true,
      error,
      message: { content: [{ type: "text", text: "API Error" }] },
    });
  const ended = event("session.ended", { sessionId: "a", reason: "failed", error: "API Error" });
  const refusal = (resetsAt: number) =>
    message("a", {
      type: "rate_limit_event",
      rate_limit_info: { status: "rejected", rateLimitType: "five_hour", resetsAt },
    });

  it("shows a retry until Claude answers", () => {
    const runs = setup();
    runs.begin("a", "Go", null);
    const retry = { type: "system", subtype: "api_retry", attempt: 1, max_retries: 10, retry_delay_ms: 5000 };
    runs.handle(message("a", { ...retry, error_status: 529, error: "overloaded" }));
    expect(runs.get("a")!.wait?.kind).toBe("retry");
    runs.handle(textDelta("a", "Hi"));
    expect(runs.get("a")!.wait).toBeNull();
  });

  it("offers to carry on after an API failure, in the same turn", () => {
    const runs = setup();
    runs.begin("a", "Go", null);
    runs.handle(textDelta("a", "Half"));
    runs.handle(apiError("server_error"));
    runs.handle(ended);
    expect(runs.running("a")).toBe(false);
    expect(runs.get("a")).toMatchObject({ notice: null, failure: { title: "Claude didn't answer" } });

    runs.resume("a");
    expect(runs.running("a")).toBe(true);
    expect(runs.get("a")).toMatchObject({ failure: null, wait: null });
    expect(runs.get("a")!.turns).toHaveLength(1);
  });

  it("pauses at a plan limit instead of failing, even when the sidecar restarts", () => {
    const runs = setup();
    runs.begin("a", "Go", null);
    runs.handle(refusal(Date.now() / 1000 + 600));
    runs.handle(apiError("rate_limit"));
    runs.handle(ended);
    runs.handle(event("sidecar.exited", {}));
    expect(isPaused(runs.get("a"))).toBe(true);
    expect(runs.running("a")).toBe(true);

    runs.stopWaiting("a");
    expect(isPaused(runs.get("a"))).toBe(false);
    expect(runs.get("a")!.turns[0].status).toBe("stopped");
  });

  it("fails when the limit doesn't lie ahead", () => {
    const runs = setup();
    runs.begin("a", "Go", null);
    runs.handle(refusal(Date.now() / 1000 - 5));
    runs.handle(apiError("rate_limit"));
    runs.handle(ended);
    expect(isPaused(runs.get("a"))).toBe(false);
    expect(runs.get("a")!.turns[0].status).toBe("failed");
  });
});

describe("a session's spending", () => {
  const spent = (usd: number) => event("session.spent", { sessionId: "a", usd });
  const atLimit = event("session.ended", { sessionId: "a", reason: "limit" });

  it("follows what Claude reports and never goes down", () => {
    const runs = setup();
    runs.begin("a", "Fix it", "C:/app");
    runs.handle(spent(1.2));
    runs.handle(spent(0.4));
    expect(runs.get("a")?.spent).toBe(1.2);
  });

  it("pauses the session at the limit until it goes on", () => {
    const runs = setup();
    runs.begin("a", "Fix it", "C:/app");
    runs.handle(atLimit);
    expect(runs.running("a")).toBe(false);
    expect(runs.needsYou("a")).toBe(true);
    expect(sessionPhase(runs.get("a"))).toEqual({ kind: "limit" });
    expect(runs.get("a")?.turns[0].status).toBe("stopped");
    runs.resume("a");
    expect(runs.needsYou("a")).toBe(false);
    expect(runs.running("a")).toBe(true);
  });

  it("notes once for each turn that the backup model took over", () => {
    const runs = setup();
    runs.begin("a", "Fix it", "C:/app");
    runs.noteBackup("a", "opus", "sonnet");
    runs.noteBackup("a", "opus", "sonnet");
    expect(runs.get("a")?.turns[0].items).toEqual([{ kind: "tookOver", from: "opus", by: "sonnet" }]);
  });
});
