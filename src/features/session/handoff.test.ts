import { describe, expect, it } from "vitest";
import { factsOf, handoffPrompt, nextTitle, readHandoff } from "./handoffText";
import { newTurn, type TurnItem } from "./messages";

const step = (name: string, id: string, input: Record<string, unknown>): TurnItem => ({
  kind: "tool",
  id,
  name,
  summary: "",
  status: "done",
  input,
});
const turns = [
  {
    ...newTurn("Search sessions\nby title"),
    items: [
      step("Edit", "e", { file_path: "C:\\p\\src\\a.ts" }),
      step("TodoWrite", "t", {
        todos: [
          { content: "Build the index", status: "completed" },
          { content: "Test it", status: "pending" },
        ],
      }),
    ],
  },
  newTurn("Also rank titles first"),
];
const from = { title: "Search", turns, cwd: "C:\\p" };

describe("hand off", () => {
  it("passes on the summary, what is left and what changed", () => {
    const prompt = handoffPrompt(from, "Goal\nFind things.\n", { tasks: true, files: true });
    expect(prompt).toContain("Tasks left\n- Test it\n");
    expect(prompt).toContain("Files it changed\n- src/a.ts\n");
    const read = readHandoff(prompt);
    expect(read?.title).toBe("Search");
    expect(read?.body.startsWith("Goal\nFind things.\n\nTasks left")).toBe(true);
    const bare = handoffPrompt(from, "Goal", { tasks: false, files: false });
    expect(bare).not.toMatch(/Tasks left|Files it changed/);
  });

  it("only takes its own message for one", () => {
    expect(readHandoff("Fix the search")).toBeNull();
    expect(readHandoff("Look at this:\nHanded off from “A”.")).toBeNull();
  });

  it("fills in what is known without Claude", () => {
    const facts = factsOf(turns);
    expect(facts).toContain("Goal\nSearch sessions by title");
    expect(facts).toContain("- Also rank titles first");
    expect(facts).toContain("Next\n- Test it");
  });

  it("counts the sessions in the title", () => {
    expect(nextTitle("Search")).toBe("Search (2)");
    expect(nextTitle("Search (2)")).toBe("Search (3)");
  });
});
