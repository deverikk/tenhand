import { describe, expect, it } from "vitest";
import { messageText } from "./linkedText";
import type { Turn } from "./messages";
import { createRecall, sentMessages } from "./recall";

const turn = (prompt: string, items: unknown[] = []) => ({ prompt, items }) as Turn;

function box(text: string, sent = ["third", "second", "first"]) {
  const state = { text };
  const recall = createRecall({ text: () => state.text, setText: (next) => (state.text = next), sent: () => sent });
  return { state, recall };
}

describe("earlier messages", () => {
  it("lists them newest first, without repeats or empty ones", () => {
    expect(
      sentMessages([
        turn("a", [
          { kind: "text", text: "Sure" },
          { kind: "prompt", text: "c" },
        ]),
        turn(""),
        turn("b"),
        turn("b"),
      ]),
    ).toEqual(["b", "c", "a"]);
  });

  it("goes back, forward, and to the draft", () => {
    const { state, recall } = box("half a thought");
    recall.earlier();
    recall.earlier();
    expect([state.text, recall.label()]).toEqual(["second", "2 of 3"]);
    recall.earlier();
    recall.earlier();
    expect(state.text).toBe("first");
    recall.later();
    recall.later();
    expect([state.text, recall.kept()]).toEqual(["third", "half a thought"]);
    recall.later();
    expect([state.text, recall.active()]).toEqual(["half a thought", false]);
    expect(recall.later()).toBe(false);
  });

  it("leaves for the draft at once", () => {
    const { state, recall } = box("mine");
    expect(recall.leave()).toBe(false);
    recall.earlier();
    recall.earlier();
    expect(recall.leave()).toBe(true);
    expect(state.text).toBe("mine");
  });

  it("does nothing before the first message", () => {
    const { state, recall } = box("mine", []);
    expect(recall.earlier()).toBe(false);
    expect(state.text).toBe("mine");
  });

  it("gives the draft back after an earlier message is sent", () => {
    const { recall } = box("mine");
    recall.earlier();
    expect(recall.sent()).toBe("mine");
    expect(recall.sent()).toBe("");
  });

  it("takes a changed message as the draft only when none waits", () => {
    const empty = box("");
    empty.recall.earlier();
    empty.recall.edited();
    expect(empty.recall.active()).toBe(false);
    const waiting = box("mine");
    waiting.recall.earlier();
    waiting.recall.edited();
    expect(waiting.recall.kept()).toBe("mine");
  });
});

it("leaves out what another session wrote", () => {
  expect(sentMessages([turn("a"), turn(messageText({ id: "b", title: "Prices" }, "Hi"))])).toEqual(["a"]);
});
