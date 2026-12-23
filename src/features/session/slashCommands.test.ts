import { describe, expect, it } from "vitest";
import {
  closestCommand,
  matchCommands,
  ownCommand,
  slashCommands,
  slashWord,
  startedCommand,
  type SlashCommand,
} from "./slashCommands";

const option = (name: string, more: Partial<SlashCommand> = {}): SlashCommand => ({
  name,
  description: "",
  hint: "",
  aliases: [],
  builtin: false,
  source: "",
  ...more,
});
const names = (groups: ReturnType<typeof matchCommands>) =>
  groups.map(({ title, commands }) => [title, ...commands.map(({ name }) => name)]);

describe("slashCommands", () => {
  const found = [
    option("compact", { builtin: true, description: "Free up context" }),
    option("heapdump", { builtin: true }),
    option("__remote", { builtin: true }),
    option("clear", { builtin: true }),
    option("notes"),
    option("docs:pdf", { description: "(docs) Work with PDFs" }),
  ];

  it("leaves out what only a terminal can use, and says where skills are from", () => {
    const list = slashCommands(found, new Map([["notes", "Yours"]]), ["clear"]);
    expect(list.map(({ name, source }) => [name, source])).toEqual([
      ["clear", ""],
      ["compact", ""],
      ["notes", "Yours"],
      ["docs:pdf", "Plugin"],
    ]);
    expect(list[1].hint).toBe("[what to keep]");
    expect(list[3].description).toBe("Work with PDFs");
  });

  it("offers nothing that can't be opened from here", () => {
    expect(slashCommands(found, new Map(), []).some(({ name }) => name === "clear")).toBe(false);
  });

  it("lets a skill take the name of a command", () => {
    const list = slashCommands([option("help")], new Map(), ["help"]);
    expect(list).toHaveLength(1);
    expect(list[0].builtin).toBe(false);
  });
});

describe("matchCommands", () => {
  const list = [
    option("batch", { builtin: true }),
    option("compact", { builtin: true }),
    option("security-review", { builtin: true }),
    option("invoice-check", { source: "Project" }),
    option("docs:review", { source: "Plugin" }),
    option("release-notes", { source: "Yours", aliases: ["changes"] }),
  ];

  it("shows everything before a letter is typed", () => {
    expect(names(matchCommands(list, ""))).toEqual([
      ["Commands", "compact", "batch", "security-review"],
      ["Skills", "invoice-check", "release-notes", "docs:review"],
    ]);
  });

  it("finds the middle of a name, and puts names that begin with it first", () => {
    expect(names(matchCommands(list, "REV"))).toEqual([
      ["Skills", "docs:review"],
      ["Commands", "security-review"],
    ]);
  });

  it("finds other names of a command", () => {
    expect(names(matchCommands(list, "chan"))).toEqual([["Skills", "release-notes"]]);
  });
});

describe("closestCommand", () => {
  const list = [option("changelog"), option("run")];
  it("forgives a slip", () => expect(closestCommand(list, "changlog")?.name).toBe("changelog"));
  it("doesn't guess from very little", () => expect(closestCommand(list, "rx")).toBeNull());
  it("offers nothing for another word", () => expect(closestCommand(list, "home/user")).toBeNull());
});

describe("slashWord", () => {
  it("is only at the start of a message", () => {
    expect(slashWord("/inv", 4)).toEqual({ typed: "inv", end: 4 });
    expect(slashWord("see /inv", 8)).toBeNull();
  });
  it("ends at the first space", () => {
    expect(slashWord("/ hello", 1)).toEqual({ typed: "", end: 1 });
    expect(slashWord("/inv ", 5)).toBeNull();
    expect(slashWord("/inv", 0)).toBeNull();
  });
});

describe("startedCommand", () => {
  const list = [option("check", { hint: "<file>", aliases: ["c"] })];
  it("shows what is wanted next until something is typed", () => {
    expect(startedCommand(list, "/check ")).toEqual({ length: 6, ghost: "<file>" });
    expect(startedCommand(list, "/check a")).toEqual({ length: 6, ghost: "" });
    expect(startedCommand(list, "/c ")).toEqual({ length: 2, ghost: "<file>" });
  });
  it("leaves other text alone", () => {
    expect(startedCommand(list, "/checks ")).toBeNull();
    expect(startedCommand(list, "check")).toBeNull();
  });
});

it("knows the commands that open something here", () => {
  expect(ownCommand(" /model ", ["model"])).toBe("model");
  expect(ownCommand("/model opus", ["model"])).toBeUndefined();
  expect(ownCommand("/context", ["model"])).toBeUndefined();
});
