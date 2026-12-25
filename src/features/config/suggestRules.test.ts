import { describe, expect, it } from "vitest";
import type { Rule } from "./permissions";
import { covered, safeStart, suggestRules, type Approved } from "./suggestRules";

const times = (count: number, command: string, tool = "Bash"): Approved[] => Array(count).fill({ tool, command });
const rule = (kind: Rule["kind"], text: string): Rule => ({
  kind,
  rule: text,
  file: "f",
  origin: "yours",
  private: false,
});

describe("safeStart", () => {
  it("knows what only builds, tests or looks", () => {
    expect(safeStart("cargo check --all")).toBe("cargo check");
    expect(safeStart("npx vitest run src")).toBe("npx vitest");
    expect(safeStart("npm run test:unit -- --watch")).toBe("npm run test:unit");
    expect(safeStart("npm test")).toBe("npm test");
    expect(safeStart("git blame a.ts")).toBe("git blame");
  });

  it.each([
    "rm -rf dist",
    "git push origin main",
    "git reset --hard",
    "npm publish",
    "npm run deploy",
    "npm run build:release",
    "npx cowsay hi",
    "curl https://example.com",
    "python build.py",
    "cargo publish",
    "npm install left-pad",
    "KEY=1 npm test",
    "git",
  ])("offers nothing for %s", (command) => expect(safeStart(command)).toBeNull());
});

describe("suggestRules", () => {
  it("offers what was allowed often, the most frequent first", () => {
    const approved = [...times(3, "cargo check"), ...times(2, "npm test"), ...times(4, "cd app && npx vitest run a")];
    expect(suggestRules(approved, [])).toEqual([
      { start: "npx vitest", rules: ["Bash(npx vitest *)"], count: 4 },
      { start: "cargo check", rules: ["Bash(cargo check *)"], count: 3 },
    ]);
  });

  it("makes one suggestion for both shells", () => {
    const approved = [...times(2, "npm test"), ...times(1, "npm test", "PowerShell")];
    expect(suggestRules(approved, [])).toEqual([
      { start: "npm test", rules: ["Bash(npm test *)", "PowerShell(npm test *)"], count: 3 },
    ]);
  });

  it("leaves out what a rule is already about, and commands that hide others or write files", () => {
    expect(suggestRules(times(5, "npm test"), [rule("allow", "Bash(npm test *)")])).toEqual([]);
    expect(suggestRules(times(5, "npm test"), [rule("ask", "Bash(npm *)")])).toEqual([]);
    expect(suggestRules(times(5, "npm test $(rm -rf /)"), [])).toEqual([]);
    expect(suggestRules(times(5, "cargo tree > ~/.bashrc"), [])).toEqual([]);
  });
});

it("counts the commands a rule would have covered", () => {
  const approved = [
    ...times(2, "npm run build"),
    ...times(1, "npm run build && git push"),
    ...times(1, "npm test", "PowerShell"),
  ];
  expect(covered(approved, ["Bash(npm run *)"])).toBe(2);
});
