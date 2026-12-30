import { describe, expect, it } from "vitest";
import { applyMessage, newTurn, turnsFromHistory, type Turn } from "./messages";
import { noteText, tookOverText } from "./notes";
import type { SDKMessage, SessionMessage } from "./protocol";
import { createRuns } from "./runs";

const tell = (turn: Turn, subtype: string, fields: object) =>
  applyMessage(turn, { type: "system", subtype, uuid: "n1", ...fields } as unknown as SDKMessage, "");
const after = (subtype: string, fields: object) => {
  const turn = newTurn("Go on");
  tell(turn, subtype, fields);
  return turn.items;
};
const said = (content: string, level: string, more = {}) => ["informational", { content, level, ...more }] as const;

describe("what Claude Code says itself", () => {
  it("is as loud as it was meant", () => {
    expect(after(...said("Tip", "info"))).toMatchObject([{ tone: "detail" }]);
    expect(after(...said("Made room", "notice"))).toMatchObject([{ tone: "notice", text: "Made room" }]);
    expect(after(...said("Settings are broken", "warning"))).toMatchObject([{ tone: "warning" }]);
    expect(after(...said("Stopped", "info", { prevent_continuation: true }))).toMatchObject([{ tone: "warning" }]);
    expect(after(...said("  ", "warning"))).toEqual([]);
  });

  it("replaces what it said before about the same step", () => {
    const turn = newTurn("");
    tell(turn, ...said("Half", "notice", { tool_use_id: "t" }));
    tell(turn, ...said("Done", "notice", { tool_use_id: "t" }));
    expect(turn.items).toMatchObject([{ text: "Done" }]);
  });

  it("doesn't repeat a hook that stopped something", () => {
    const turn = newTurn("");
    tell(turn, "hook_response", {
      hook_event: "Stop",
      hook_name: "Stop",
      stdout: "",
      stderr: "2 tests fail",
      exit_code: 2,
      outcome: "error",
    });
    tell(turn, ...said("Stop hook: 2 tests fail", "warning"));
    expect(turn.items).toHaveLength(1);
  });

  it("is still there when the chat is opened again", () => {
    const history = [
      { type: "user", uuid: "u1", message: { content: "Go" }, parent_tool_use_id: null },
      { type: "system", uuid: "n1", subtype: "informational", content: "Made room", level: "notice" },
    ] as unknown as SessionMessage[];
    const [turn] = turnsFromHistory(history, "", null);
    expect(turn.items).toMatchObject([{ kind: "note", text: "Made room" }]);
    expect(turn.lastUuid).toBe("u1");
  });
});

describe("a chat that couldn't be saved", () => {
  it("says what is missing and why", () => {
    const [chat] = after("session_writes_lost", { error_code: "ENOSPC", lost: ["transcript", "global_config"] });
    expect(chat).toMatchObject({ tone: "failed", text: "Part of this chat wasn't saved" });
    expect(chat).toHaveProperty("more", expect.stringMatching(/^The disk is full\./));
    const [settings] = after("session_writes_lost", { error_code: "EDQUOT", lost: ["global_config"] });
    expect(settings).toMatchObject({ text: "Some Claude Code settings weren't saved" });
    expect(settings).toHaveProperty("more", expect.stringMatching(/^Your disk quota/));
  });
});

describe("a model that declines", () => {
  const swap = { original_model: "Fable 5", fallback_model: "Opus 5", api_refusal_explanation: null };

  it("names the model that goes on, and drops the reply that was taken back", () => {
    const turn = newTurn("");
    turn.streaming = "Half a rep";
    tell(turn, "model_refusal_fallback", { ...swap, api_refusal_explanation: "Flagged." });
    expect(turn.streaming).toBe("");
    const [item] = turn.items;
    expect(item).toMatchObject({ kind: "tookOver", why: "Flagged." });
    expect(item.kind === "tookOver" && tookOverText(item)).toBe("Fable declined this, so Opus 5 took over");
  });

  it("follows the session's model, but not for something on the side", () => {
    const runs = createRuns();
    const send = (message: object) =>
      runs.handle({ type: "session.message", payload: { sessionId: "s", message } } as never);
    runs.begin("s", "Go", null);
    send({ type: "system", subtype: "init", cwd: "C:\\a", model: "Fable 5", permissionMode: "default" });
    send({ type: "system", subtype: "model_refusal_fallback", scope: "local", uuid: "a", ...swap });
    expect(runs.get("s")?.model).toBe("Fable 5");
    send({ type: "system", subtype: "model_refusal_fallback", scope: "session", uuid: "b", ...swap });
    expect(runs.get("s")?.model).toBe("Opus 5");
  });

  it("says what to do when no other model goes on", () => {
    const [item] = after("model_refusal_no_fallback", { original_model: "Fable 5" });
    expect(item).toMatchObject({ tone: "failed", more: expect.stringContaining("pick another model") });
    expect(item.kind === "note" && noteText(item)).toBe("Fable 5 declined this");
  });
});
