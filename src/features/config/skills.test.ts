import { describe, expect, it } from "vitest";
import { newTurn } from "../session/messages";
import {
  aboutSkill,
  freeName,
  nameProblem,
  newName,
  newSkill,
  openedSkill,
  readList,
  readValue,
  setList,
  setValue,
  setWhoStarts,
  skillGroups,
  splitSkill,
  whoStarts,
  withBody,
  type Skill,
} from "./skills";

const TEXT = `---
name: release-notes
# kept
description: Use when writing release notes,
  or a changelog.
metadata:
  author: me

  tags: [a, b]
allowed-tools: Bash(git log *), Read
---

1. List what merged.
`;

const skill = (name: string, about: Partial<Skill> = {}): Skill => ({
  path: `C:\\p\\.claude\\skills\\${name}\\SKILL.md`,
  name,
  origin: "project",
  command: false,
  plugin: null,
  listing: "on",
  files: [],
  text: "",
  ...about,
});

describe("reading a skill", () => {
  it("splits the settings from the text and loses nothing", () => {
    const { open, head, close, body } = splitSkill(TEXT);
    expect(body).toBe("1. List what merged.\n");
    expect(open + head + close + body).toBe(TEXT);
    expect(splitSkill("Just text\n---\nmore").body).toBe("Just text\n---\nmore");
  });

  it("reads the ways a value can be written", () => {
    expect(readValue(TEXT, "description")).toBe("Use when writing release notes, or a changelog.");
    expect(readValue(TEXT, "model")).toBeNull();
    const value = (written: string) => readValue(`---\nkey: ${written}\n---\n`, "key");
    expect(value('"a: \\"b\\""')).toBe('a: "b"');
    expect(value("'it''s'")).toBe("it's");
    expect(value("plain # note")).toBe("plain");
    expect(value(">-\n  one\n  two")).toBe("one two");
    expect(value("|\n  one\n  two")).toBe("one\ntwo");
  });

  it("reads the ways a list can be written", () => {
    expect(readList(TEXT, "allowed-tools")).toEqual(["Bash(git log *)", "Read"]);
    const list = (written: string) => readList(`---\nkey:${written}\n---\n`, "key");
    expect(list(" Bash(git log *) Read")).toEqual(["Bash(git log *)", "Read"]);
    expect(list(' [Read, "Grep"]')).toEqual(["Read", "Grep"]);
    expect(list("\n  - Bash(git add *)\n  - Read")).toEqual(["Bash(git add *)", "Read"]);
    expect(list("\n- Read")).toEqual(["Read"]);
  });
});

describe("changing a skill", () => {
  it("leaves every other line as it was", () => {
    expect(setValue(TEXT, "description", "Short.")).toBe(
      TEXT.replace("Use when writing release notes,\n  or a changelog.", "Short."),
    );
    expect(setValue(TEXT, "name", "notes")).toBe(TEXT.replace("release-notes", "notes"));
    expect(setValue(TEXT, "description", null)).not.toMatch(/changelog/);
    expect(withBody(TEXT, "New")).toBe(TEXT.replace("1. List what merged.\n", "New"));
    expect(setValue(TEXT, "model", null)).toBe(TEXT);
  });

  it("gives back what was written, whatever it is", () => {
    for (const value of [
      "Use when: always",
      "ends with ",
      'say "hi"',
      "two\nlines",
      "true",
      "",
      "- dash",
      "12",
      "a #b",
    ]) {
      expect(readValue(setValue(TEXT, "description", value), "description")).toBe(value);
    }
    const names = ["Bash(npm run *)", "mcp__github__list"];
    expect(readList(setList(TEXT, "allowed-tools", names), "allowed-tools")).toEqual(names);
  });

  it("adds settings to a text that has none", () => {
    expect(setValue("Do it.", "name", "a")).toBe("---\nname: a\n---\n\nDo it.");
  });

  it("says who can start it in the file's own words", () => {
    const you = setWhoStarts(TEXT, "you");
    expect(you).toContain("\ndisable-model-invocation: true\n");
    expect(whoStarts(you)).toBe("you");
    const claude = setWhoStarts(you, "claude");
    expect(claude).toContain("\nuser-invocable: false\n");
    expect(whoStarts(claude)).toBe("claude");
    expect(setWhoStarts(claude, "both")).toBe(TEXT);
    expect(whoStarts(TEXT, "user-invocable-only")).toBe("you");
  });
});

describe("names", () => {
  it("points out a name that can't be typed", () => {
    expect(nameProblem("release-notes")).toBeNull();
    expect(nameProblem("Release Notes")).toBe("Use small letters and dashes. release-notes would work.");
    expect(nameProblem("")).toBe("A skill needs a name.");
  });

  it("finds a free name", () => {
    expect(freeName("notes", [])).toBe("notes");
    expect(freeName("notes", ["notes", "notes-2"])).toBe("notes-3");
  });

  it("moves a skill only when its name was changed", () => {
    expect(newName(setValue(TEXT, "name", "notes"), TEXT, "release-notes")).toBe("notes");
    expect(newName(`${TEXT}more`, TEXT, "another-folder")).toBeNull();
    expect(newName("Do it.", null, "fresh")).toBe("fresh");
  });
});

describe("trying a skill", () => {
  it("tells whether Claude opened it", () => {
    const turn = newTurn("What changed?");
    expect(openedSkill([turn], "notes")).toBe(false);
    turn.items.push({
      kind: "tool",
      id: "t",
      name: "Skill",
      input: { skill: "notes" },
      summary: "notes",
      status: "done",
    });
    expect(openedSkill([turn], "notes")).toBe(true);
    expect(openedSkill([turn], "pdf")).toBe(false);
  });
});

describe("the list", () => {
  it("groups by where a skill comes from and says what's special", () => {
    const all = [
      skill("notes", { text: TEXT }),
      skill("pdf", { listing: "off" }),
      skill("check", { command: true }),
      skill("notes", { origin: "yours", text: TEXT }),
      skill("design", { origin: "plugin", plugin: "kit" }),
    ];
    expect(skillGroups(all, "Tenhand").map(({ title, skills }) => [title, skills.length])).toEqual([
      ["Tenhand", 3],
      ["Yours", 1],
      ["From plugins", 1],
    ]);
    expect(all.map((one) => aboutSkill(one, all))).toEqual([
      "Hidden by yours",
      "Off",
      "Command, only when you type it",
      "Use when writing release notes, or a changelog.",
      "Part of kit",
    ]);
  });

  it("knows a new skill by where it will be saved", () => {
    const at = (path: string) => newSkill(path, "", "C:\\me\\.claude", "C:\\p");
    expect(at("C:\\me\\.claude\\skills\\a\\SKILL.md")).toMatchObject({ name: "a", origin: "yours" });
    expect(at("C:\\p\\.claude\\skills\\b\\SKILL.md")).toMatchObject({ name: "b", origin: "project" });
    expect(at("C:\\other\\.claude\\skills\\b\\SKILL.md")).toBeNull();
    expect(at("C:\\p\\CLAUDE.md")).toBeNull();
  });
});
