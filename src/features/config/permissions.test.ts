import { describe, expect, it } from "vitest";
import {
  beatenBy,
  commandsIn,
  describeRule,
  pathSpec,
  readRule,
  ruleMistake,
  tooWide,
  tryOut,
  writeRules,
  type Kind,
  type Rule,
} from "./permissions";

const rule = (kind: Kind, text: string, about: Partial<Rule> = {}): Rule => ({
  file: "C:\\h\\settings.json",
  kind,
  rule: text,
  origin: "project",
  private: false,
  ...about,
});

const rules = [
  rule("deny", "Bash(git push --force *)"),
  rule("ask", "Bash(git push *)"),
  rule("allow", "Bash(npm run *)"),
  rule("allow", "Bash(git push origin *)"),
  rule("allow", "Bash(npx vitest)"),
  rule("allow", "WebFetch(domain:*.rust-lang.org)"),
  rule("deny", "WebFetch(domain:evil.test)"),
];

describe("tryOut", () => {
  const kind = (text: string, list = rules) => tryOut(text, list)?.kind;

  it("goes from strict to loose, whatever is more precise", () => {
    expect(kind("git push --force origin main")).toBe("deny");
    expect(kind("git push")).toBe("ask");
    expect(kind("git push origin main")).toBe("ask");
    expect(kind("npm run build")).toBe("allow");
    expect(kind("npm run")).toBe("allow");
    expect(kind("npm running")).toBeNull();
    expect(kind("npx vitest")).toBe("allow");
    expect(kind("npx vitest run")).toBeNull();
    expect(tryOut("  ", rules)).toBeNull();
  });

  it("looks at every command in a line", () => {
    expect(kind("npm run a && git push")).toBe("ask");
    expect(tryOut("npm run a && rm -rf x", rules)).toMatchObject({ kind: null, open: "rm -rf x" });
    expect(kind("npm run a | grep error")).toBe("allow");
    expect(kind('npm run "$(git push --force)"')).toBe("deny");
    expect(kind('npm run "$(whoami)"')).toBeNull();
    expect(kind("npm run a 2>&1")).toBe("allow");
    expect(commandsIn('echo "a; b" ; ls')).toEqual({ own: ['echo "a; b"', "ls"], inside: [] });
  });

  it("sees through what a command is wrapped in", () => {
    expect(kind("timeout 30 npm run a")).toBe("allow");
    expect(kind("CI=1 git push --force")).toBe("deny");
    expect(kind("CI=1 npm run a")).toBeNull();
    expect(kind("find . -name x -delete", [rule("allow", "Bash(find *)")])).toBeNull();
  });

  it("knows Claude Code lets it read", () => {
    expect(tryOut("git status", rules)).toMatchObject({ kind: null, reads: true });
    expect(tryOut("cat a > b", rules)?.reads).toBeUndefined();
  });

  it("falls back to PowerShell's rules, in any case", () => {
    expect(kind("get-process x", [rule("allow", "PowerShell(Get-Process *)")])).toBe("allow");
  });

  it("checks a website by its host", () => {
    expect(kind("https://doc.rust-lang.org/std")).toBe("allow");
    expect(kind("https://rust-lang.org")).toBeNull();
    expect(kind("https://EVIL.test/x")).toBe("deny");
    expect(kind("https://example.evil.com", [rule("allow", "WebFetch(domain:example.*)")])).toBeNull();
  });
});

describe("beatenBy", () => {
  const beats = (strict: string, loose: string) =>
    !!beatenBy(rule("allow", loose), [rule("deny", strict), rule("allow", loose)]);

  it("finds the rule that always gets there first", () => {
    expect(beats("Bash(git push *)", "Bash(git push origin *)")).toBe(true);
    expect(beats("Bash(git push:*)", "Bash(git push)")).toBe(true);
    expect(beats("Bash(git push --force *)", "Bash(git push *)")).toBe(false);
    expect(beats("Bash(git push *)", "Bash(git push*)")).toBe(false);
    expect(beats("Bash", "Bash(ls)")).toBe(true);
    expect(beats("mcp__linear", "mcp__linear__get_issue")).toBe(true);
    expect(beats("mcp__linear__*", "mcp__linear__get_issue")).toBe(true);
    expect(beats("mcp__linear__get", "mcp__linear__get_issue")).toBe(false);
    expect(beats("mcp__lin", "mcp__linear__get_issue")).toBe(false);
    expect(beats("Read(/secrets/**)", "Edit(/secrets/a.txt)")).toBe(true);
    expect(beats("Edit(/secrets/**)", "Read(/secrets/a.txt)")).toBe(false);
    expect(beats("WebFetch(domain:*.a.dev)", "WebFetch(domain:x.a.dev)")).toBe(true);
  });

  it("tells the project's folder from yours", () => {
    const yours = rule("deny", "Edit(/src/**)", { origin: "yours" });
    expect(beatenBy(rule("allow", "Edit(/src/a.ts)"), [yours])).toBeNull();
    expect(beatenBy(rule("allow", "Edit(/src/a.ts)", { origin: "yours" }), [yours])).toBe(yours);
  });

  it("isn't about rules in the same list", () => {
    expect(beatenBy(rule("ask", "Bash(a b)"), [rule("ask", "Bash(a *)"), rule("allow", "Bash(a b)")])).toBeNull();
  });
});

describe("rules", () => {
  it("says them in plain words", () => {
    const said = (text: string, origin: Rule["origin"] = "project") => describeRule({ rule: text, origin });
    expect(said("Bash(npm run *)")).toBe("Commands that start with npm run");
    expect(said("Bash(npm run:*)")).toBe("Commands that start with npm run");
    expect(said("Bash(npm test)")).toBe("Only npm test");
    expect(said("PowerShell")).toBe("Every command in PowerShell");
    expect(said("Read(./.env*)")).toBe("Read files that start with .env");
    expect(said("Edit(/src/**)")).toBe("Change files in src");
    expect(said("Edit(/src/**)", "yours")).toBe("Change files in ~/.claude/src");
    expect(said("Read(//c/keys/**)")).toBe("Read files in C:/keys");
    expect(said("mcp__linear__list_issues")).toBe("List issues in linear");
    expect(said("mcp__linear__*")).toBe("Everything in linear");
    expect(said("WebFetch(domain:*.a.dev)")).toBe("Open anything under a.dev");
    expect(said("Agent(Explore)")).toBe("Hand work to Explore");
  });

  it("writes them from what was typed", () => {
    expect(writeRules("command", "npm  run", { powershell: true })).toEqual([
      "Bash(npm run *)",
      "PowerShell(npm run *)",
    ]);
    expect(writeRules("command", "npm test", { exact: true })).toEqual(["Bash(npm test)"]);
    expect(writeRules("website", "https://Docs.rs/serde?x")).toEqual(["WebFetch(domain:docs.rs)"]);
    expect(writeRules("edit", "src")).toEqual(["Edit(/src/**)"]);
    expect(writeRules("read", " ")).toEqual([]);
  });

  it("writes a path the way rules have it", () => {
    const at = (text: string, everywhere = false) => pathSpec(text, "C:\\code\\app", everywhere);
    expect(at("C:\\Code\\app\\src")).toBe("/src/**");
    expect(at("C:\\keys")).toBe("//c/keys/**");
    expect(at(".env")).toBe(".env");
    expect(at("src/a.ts")).toBe("/src/a.ts");
    expect(at("*.pem")).toBe("*.pem");
    expect(at("~/.ssh/")).toBe("~/.ssh/**");
    expect(at("src", true)).toBe("src/**");
  });

  it("reads one back into the dialog", () => {
    expect(readRule("Bash(npm run:*)")).toEqual({ about: "command", text: "npm run", exact: false });
    expect(readRule("Bash(npm test)")).toEqual({ about: "command", text: "npm test", exact: true });
    expect(readRule("Bash(git log * main)").about).toBe("own");
    expect(readRule("Edit(/src/**)")).toEqual({ about: "own", text: "Edit(/src/**)", exact: false });
  });

  it("isn't quiet about a wide one", () => {
    for (const wide of ["Bash", "Bash(*)", "Bash(* --version)", "Bash(python *)", "Bash(npx:*)", "Edit", "Edit(**)"]) {
      expect(tooWide(wide), wide).not.toBeNull();
    }
    for (const fine of ["Bash(npm run *)", "Bash(npx vitest *)", "Edit(/src/**)", "Read"]) {
      expect(tooWide(fine), fine).toBeNull();
    }
  });

  it("points out what Claude Code passes by", () => {
    expect(ruleMistake("Write(src/**)", "deny")).toMatch(/Edit\(src/);
    expect(ruleMistake("mcp__*", "allow")).not.toBeNull();
    expect(ruleMistake("mcp__*", "deny")).toBeNull();
    expect(ruleMistake("mcp__linear__get_*", "allow")).toBeNull();
    expect(ruleMistake("npm run build", "allow")).not.toBeNull();
    expect(ruleMistake("Edit(./Finance (2024)/**)", "allow")).toBeNull();
  });
});
