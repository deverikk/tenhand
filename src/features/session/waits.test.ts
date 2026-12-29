import { describe, expect, it } from "vitest";
import { cutOffFailure, duration, failureOf, refusedBy, retryWait, stopwatch, waitNote } from "./waits";

type Retry = Parameters<typeof retryWait>[0];
type Reply = Parameters<typeof failureOf>[0];

const NOW = new Date(2026, 0, 14, 15, 28).getTime();
const MINUTE = 60_000;
const retry = (more: object) =>
  ({ attempt: 3, max_retries: 10, retry_delay_ms: 8000, error_status: 529, error: "overloaded", ...more }) as Retry;
const reason = (more: object) => {
  const wait = retryWait(retry(more), NOW);
  return wait?.kind === "retry" ? wait.reason : null;
};
const reply = (text: string, more: object) => ({ message: { content: [{ type: "text", text }] }, ...more }) as Reply;

describe("retries", () => {
  it("says why Claude is being tried again, and when", () => {
    expect(retryWait(retry({}), NOW)).toEqual({
      kind: "retry",
      reason: "Claude is busy.",
      code: "Error 529",
      attempt: 3,
      max: 10,
      until: NOW + 8000,
    });
    expect(reason({ error_status: 429, error: "rate_limit" })).toBe("Sending too fast. Slowing down.");
    expect(reason({ error_status: 500, error: "server_error" })).toBe("Something went wrong at Claude's end.");
    expect(reason({ error_status: 401, error: "authentication_failed" })).toBe("Claude didn't accept your sign-in.");
    expect(reason({ error_status: null, error: "unknown" })).toBe("Can't reach Claude. Check your internet.");
    expect(reason({ error_status: null, error: "unknown", no_response: {} })).toBe("Claude isn't answering.");
  });

  it("doesn't flicker for a retry that is over in a moment", () => {
    expect(retryWait(retry({ retry_delay_ms: 600 }), NOW)).toBeNull();
  });

  it("counts a retry that waits for the plan limit as that limit", () => {
    const usage_limit = { rate_limit_type: "five_hour", resets_at: NOW / 1000 + 60 };
    expect(retryWait(retry({ usage_limit }), NOW)).toEqual({
      kind: "limit",
      limit: "five_hour",
      until: NOW + MINUTE,
      ended: false,
    });
  });
});

describe("limits", () => {
  it("waits only for a refusal that says when it's over", () => {
    const refused = { status: "rejected" as const, rateLimitType: "seven_day_opus" as const, resetsAt: NOW / 1000 };
    expect(refusedBy(refused)).toEqual({ kind: "limit", limit: "seven_day_opus", until: NOW, ended: true });
    expect(refusedBy({ ...refused, resetsAt: undefined })).toBeNull();
    expect(refusedBy({ ...refused, isUsingOverage: true })).toBeNull();
    expect(refusedBy({ ...refused, status: "allowed_warning" })).toBeNull();
  });
});

describe("failures", () => {
  it("counts the tries only when there were any", () => {
    const failed = reply("API Error: 500", { error: "server_error" });
    expect(failureOf(failed, 10, NOW - 6 * MINUTE, NOW)).toEqual({
      title: "Claude didn't answer",
      body: "Tried 10 times in 6 min. Changes so far are kept.",
      tooLong: false,
    });
    expect(failureOf(failed, 0, null, NOW).body).toBe("Changes so far are kept.");
    expect(failureOf(reply("", { api_error: "connection_failed" }), 0, null, NOW).title).toBe("Can't reach Claude");
  });

  it("doesn't blame Claude for what only the user can fix", () => {
    const signedOut = failureOf(reply("", { error: "authentication_failed" }), 3, NOW, NOW);
    expect(signedOut).toMatchObject({ title: "You're signed out of Claude", signedOut: true });
    expect(failureOf(reply("", { error: "billing_error" }), 0, null, NOW).title).toMatch(/billing/);
    expect(failureOf(reply("", { error: "model_not_found" }), 0, null, NOW).body).toMatch(/another model/);
  });

  it("offers to go on after a cut-off run", () => {
    expect(cutOffFailure("helper")).toEqual({
      title: "Claude stopped working",
      body: "The helper process closed. Changes so far are kept.",
      tooLong: false,
      cutOff: "helper",
    });
    expect(cutOffFailure("crash").title).toBe("Tenhand closed unexpectedly");
    expect(cutOffFailure("quit").title).toBe("Tenhand was closed");
  });

  it("knows a conversation that got too long", () => {
    const failed = reply("Prompt is too long · the request is ~250000 tokens", { error: "invalid_request" });
    expect(failureOf(failed, 0, null, NOW)).toMatchObject({ tooLong: true });
  });
});

it("writes times short", () => {
  expect([0, 7100, 90_000, 72 * MINUTE, 120 * MINUTE, 80 * 60 * MINUTE].map(duration)).toEqual([
    "1 s",
    "8 s",
    "2 min",
    "1 h 12 min",
    "2 h",
    "3 days",
  ]);
  expect(stopwatch(84_000)).toBe("1:24");
  expect(waitNote(null)).toBeNull();
  expect(waitNote({ kind: "limit", limit: "", until: NOW + MINUTE, ended: true }, NOW)).toMatch(/^Until .*29/);
});
