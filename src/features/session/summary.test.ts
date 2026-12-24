import { describe, expect, it } from "vitest";
import { readableSummary } from "./summary";

const INTRO =
  "This session is being continued from a previous conversation that ran out of context. The summary below covers the earlier portion of the conversation.";

describe("readableSummary", () => {
  it("keeps only the summary itself", () => {
    const text = `${INTRO}\n\n<system-reminder>\n<tools>Bash</tools>\n</system-reminder>\nSummary:\n1. Goal:\n   Add tax\n\nIf you need specific details from before compaction, read x.jsonl\n\nThe messages after this summary are the most recent.`;
    expect(readableSummary(text)).toBe("1. Goal:\n   Add tax");
  });

  it("leaves other text as it is", () => {
    expect(readableSummary("Add tax to invoices")).toBe("Add tax to invoices");
  });

  it("doesn't cut a summary that quotes such a line earlier", () => {
    const quoted = "Goal\nIf you need specific details from before, ask\nNext";
    expect(readableSummary(`${quoted}\nIf you need specific details from before compaction, read x`)).toBe(quoted);
  });
});
