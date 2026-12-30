import { describe, expect, it } from "vitest";
import { countSteps, exportBlocks, filesSize, filesToLoad, hasThinking } from "./exportBlocks";
import { diagramsIn, toHtml } from "./exportHtml";
import { toMarkdown } from "./exportMarkdown";
import { messageText } from "./linkedText";
import { newTurn, type Turn, type TurnItem } from "./messages";
import type { ToolCall } from "./ToolCard";

const tool = (name: string, fields: Partial<ToolCall> = {}): ToolCall => ({
  kind: "tool",
  id: name,
  name,
  summary: "",
  status: "done",
  ...fields,
});
const turn = (prompt: string, items: TurnItem[], fields: Partial<Turn> = {}): Turn => ({
  ...newTurn(prompt, [], null),
  items,
  status: "done",
  ...fields,
});
const thinking: TurnItem = { kind: "thinking", id: "x", text: "Hmm", live: false, startedAt: 0 };
const ran = tool("Bash", { summary: "npm test", input: { command: "npm test" }, output: "ok ``` <b>" });
const shot = tool("mcp__tenhand__preview_screenshot", { pictures: [{ type: "image/png", data: "AAAA" }] });
const read = tool("Read", { summary: "a.ts", input: { file_path: "a.ts" }, output: "the whole file" });
const all = { steps: true, thinking: true, files: true };
const same = (text: string) => text;
const none = new Map();
const head = { title: "Tax <PDF>", about: "Today", ending: null };
const drawings = { formula: () => null, diagrams: none };

describe("exportBlocks", () => {
  it("leaves out what wasn't asked for", () => {
    const turns = [turn("Add tax", [thinking, ran, read, shot, { kind: "text", text: "Done" }])];
    const kinds = (options: typeof all) => exportBlocks(turns, options, none, same).map(({ kind }) => kind);
    expect(kinds(all)).toEqual(["you", "aside", "step", "step", "step", "reply"]);
    expect(kinds({ steps: false, thinking: false, files: false })).toEqual(["you", "reply"]);
    expect(kinds({ steps: false, thinking: false, files: true })).toEqual(["you", "step", "reply"]);
    expect(countSteps(turns)).toBe(3);
    expect(hasThinking(turns)).toBe(true);
    expect(filesSize(turns, new Map([["a", { text: "12" }]]))).toBe(6);
  });

  it("says the day only when it changes", () => {
    const at = (day: number, hour: number) => ({ sentAt: new Date(2026, 2, day, hour).getTime() });
    const turns = [turn("a", [], at(3, 9)), turn("b", [], at(3, 10)), turn("c", [], at(4, 9))];
    const days = exportBlocks(turns, all, none, same).map((block) => "at" in block && block.at?.includes("2026"));
    expect(days).toEqual([true, false, true]);
  });

  it("names a file Claude read without repeating it", () => {
    expect(exportBlocks([turn("", [read])], all, none, same)).toMatchObject([{ name: "Read", code: [] }]);
  });

  it("puts in attachments that could be read, and names the others", () => {
    const attachments = [
      { kind: "image" as const, name: "a.png", path: "C:\\a.png" },
      { kind: "project" as const, name: "b.ts", path: "C:\\b.ts" },
    ];
    const turns = [turn("Look", [], { attachments })];
    expect(filesToLoad(turns).map(({ name }) => name)).toEqual(["a.png"]);
    const loaded = new Map([["C:\\a.png", { picture: "data:image/png;base64,AA" }]]);
    expect(exportBlocks(turns, all, loaded, same)).toMatchObject([
      { files: [{ name: "a.png", picture: "data:image/png;base64,AA" }, { name: "b.ts" }] },
    ]);
  });

  it("cleans every text, also a subagent's and one still being written", () => {
    const secret = { kind: "text" as const, text: "SECRET" };
    const agent = tool("Task", {
      summary: "SECRET",
      input: { prompt: "SECRET" },
      output: "SECRET",
      agent: { work: turn("", [secret]) },
    });
    const hook = {
      kind: "hook" as const,
      id: "h",
      when: "before Edit",
      result: "stopped" as const,
      outcome: "stopped the step",
      text: "SECRET",
      ms: null,
    };
    const turns = [
      turn("SECRET", [agent, hook, { ...thinking, text: "SECRET" } as TurnItem], {
        streaming: "SECRET",
        status: "failed",
        detail: "SECRET",
      }),
    ];
    const blocks = exportBlocks(turns, all, none, (text) => text.replaceAll("SECRET", "[hidden]"));
    expect(JSON.stringify(blocks)).not.toContain("SECRET");
  });
});

describe("toMarkdown", () => {
  it("writes the conversation with fences that hold what they contain", () => {
    const blocks = exportBlocks([turn("Add tax", [ran, { kind: "text", text: "Done" }])], all, none, same);
    expect(toMarkdown(blocks, { ...head, ending: "Still working." })).toBe(
      [
        "# Tax <PDF>",
        "Today",
        "## You",
        "Add tax",
        "## Claude",
        "**Run** `npm test`",
        "```bash\nnpm test\n```",
        "````\nok ``` <b>\n````",
        "Done",
        "---",
        "Still working.\n",
      ].join("\n\n"),
    );
  });
});

describe("toHtml", () => {
  it("escapes everything, runs nothing and fetches nothing", () => {
    const text = "<script>alert(1)</script> [x](javascript:alert(1)) ![p](https://x.test/p.png)";
    const items: TurnItem[] = [ran, { kind: "text", text }];
    const html = toHtml(exportBlocks([turn("<img src=x onerror=y>", items)], all, none, same), head, drawings);
    expect(html).not.toMatch(/<script|<img src=x|href="javascript/);
    expect(html).toContain("default-src 'none'; img-src data:;");
    expect(html).toContain("<title>Tax &lt;PDF&gt;</title>");
    expect(html).toContain("&lt;b&gt;");
  });

  it("draws diagrams and formulas, and keeps one with a mistake as text", () => {
    const text = "```mermaid\ngraph LR\n```\n\n```mermaid\nbroken\n```\n\nSo $x^2$.";
    const blocks = exportBlocks([turn("", [{ kind: "text", text }])], all, none, same);
    expect(diagramsIn(blocks)).toEqual(["graph LR", "broken"]);
    const html = toHtml(blocks, head, {
      formula: (tex) => `<math>${tex}</math>`,
      diagrams: new Map([["graph LR", "data:image/svg+xml,x"]]),
    });
    expect(html).toContain('<img src="data:image/svg+xml,x" alt="Diagram">');
    expect(html).toContain("<code>broken</code>");
    expect(html).toContain("<math>x^2</math>");
  });
});

it("doesn't put another session's words in the user's mouth", () => {
  const turns = [turn(messageText({ id: "b", title: "Prices" }, "Use the new names"), [])];
  expect(exportBlocks(turns, all, none, same)).toEqual([
    { kind: "aside", title: "From “Prices”", markdown: "Use the new names" },
  ]);
});
