import { describe, expect, it } from "vitest";
import {
  aboutAgent,
  accessOf,
  AGENT_STARTS,
  agentNameProblem,
  beatenBy,
  namedAgent,
  neverAsks,
  newAgent,
  ruleName,
  setAccess,
  setSteps,
  toggleTools,
  toolsText,
  type AgentFile,
} from "./agents";
import { readList, readValue } from "./skills";

const agent = (name: string, about: Partial<AgentFile> = {}, head = "") =>
  namedAgent({
    path: `C:\\p\\.claude\\agents\\${name}.md`,
    origin: "project",
    plugin: null,
    text: `---\nname: ${name}\ndescription: Use it.\n${head}---\n\nDo it.\n`,
    ...about,
  });

describe("subagents", () => {
  it("goes by the name in the text, and the nearest one wins", () => {
    expect(agent("x", { path: "C:\\a\\other.md" }).name).toBe("x");
    expect(agent("x", { text: "no settings" }).name).toBe("x");
    const near = agent("x");
    const yours = agent("x", { path: "C:\\h\\agents\\x.md", origin: "yours" });
    const plugin = agent("x", { origin: "plugin", plugin: "kit" });
    expect(beatenBy(yours, [near, yours])).toBe(near);
    expect(beatenBy(near, [near, yours])).toBeUndefined();
    expect(beatenBy(plugin, [near, plugin])).toBeUndefined();
    expect(ruleName(plugin)).toBe("kit:x");
  });

  it("reads and sets what it may do", () => {
    const text = agent("x").text;
    expect(accessOf(text)).toBe("all");
    for (const access of ["read", "edit", "all"] as const) expect(accessOf(setAccess(text, access))).toBe(access);
    const chosen = setAccess(text, "some");
    expect(toolsText(chosen)).toBe("Read, Grep, Glob");
    expect(accessOf(toggleTools(chosen, ["Bash"], true))).toBe("some");
    const limited = agent("x", {}, "disallowedTools: Write\n").text;
    expect(accessOf(limited)).toBe("some");
    expect(toolsText(limited)).toBe("Same tools as Claude, but not Write");
    expect(readValue(setAccess(limited, "read"), "disallowedTools")).toBeNull();
  });

  it("never empties the list of tools, which would allow all of them", () => {
    const one = agent("x", {}, "tools: Bash\n").text;
    expect(toggleTools(one, ["Bash"], false)).toBe(one);
  });

  it("warns about one that acts without asking", () => {
    const mode = "permissionMode: bypassPermissions\n";
    expect(neverAsks(agent("x", {}, mode).text)).toBe(true);
    expect(neverAsks(agent("x", {}, `${mode}tools: Read\n`).text)).toBe(false);
    expect(neverAsks(agent("x").text)).toBe(false);
  });

  it("writes a number without quotes", () => {
    expect(setSteps(agent("x").text, "20")).toContain("\nmaxTurns: 20\n");
    expect(setSteps(setSteps(agent("x").text, "20"), null)).toBe(agent("x").text);
  });

  it("says in a few words what one is", () => {
    const one = agent("x", {}, "tools: Read, Grep, Glob\nmodel: opus\n");
    expect(aboutAgent(one, false, [one])).toBe("Reads only, Opus");
    expect(aboutAgent(one, true, [one])).toBe("Off");
    expect(aboutAgent(agent("y", { text: "---\nname: y\n---\n" }), false, [])).toBe("Doesn't say when to use it");
  });

  it("starts from examples that are ready to save", () => {
    for (const { text } of AGENT_STARTS) {
      expect(agentNameProblem(readValue(text, "name") ?? "")).toBeNull();
      expect(readList(text, "tools")).toContain("Read");
    }
    expect(agentNameProblem("Code Reviewer")).toContain("code-reviewer");
  });

  it("takes a draft only from the places subagents live in", () => {
    const at = (path: string) => newAgent(path, "---\nname: a\n---\n", "C:\\h\\.claude", "C:\\p")?.origin;
    expect(at("C:\\h\\.claude\\agents\\a.md")).toBe("yours");
    expect(at("C:\\p\\.claude\\agents\\a.md")).toBe("project");
    expect(at("C:\\p\\.claude\\skills\\a\\SKILL.md")).toBeUndefined();
  });
});
