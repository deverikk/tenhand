import { describe, expect, it } from "vitest";
import type { SessionSummary } from "./history";
import {
  branchLabel,
  changesLabel,
  groupProjects,
  projectInitials,
  projectKey,
  projectsByName,
  switcherProjects,
} from "./projects";

const session = (id: string, folder: string | null, updatedAt: number): SessionSummary => ({
  id,
  title: id,
  folder,
  outcome: null,
  pinned: false,
  updatedAt,
});

describe("projectKey", () => {
  it("treats slashes, case and trailing separators alike", () => {
    expect(projectKey("C:/Users/Me/Navarch/")).toBe(projectKey("c:\\users\\me\\navarch"));
  });

  it("is empty without a folder", () => {
    expect(projectKey(null)).toBe("");
  });
});

describe("projectInitials", () => {
  it("takes the first two letters of one word", () => {
    expect(projectInitials("Navarch")).toBe("Na");
  });

  it("takes the first letter of the first two words", () => {
    expect(projectInitials("client-portal")).toBe("Cp");
    expect(projectInitials("ClientPortal")).toBe("Cp");
    expect(projectInitials("my app v2")).toBe("Ma");
  });
});

describe("groupProjects", () => {
  it("groups by folder, newest project and session first", () => {
    const projects = groupProjects([
      session("a", "C:\\code\\Navarch", 1),
      session("b", "C:\\code\\site", 3),
      session("c", "C:/code/Navarch/", 2),
      session("d", null, 0),
    ]);
    expect(projects.map((p) => [p.name, p.parent, p.sessions.map((s) => s.id)])).toEqual([
      ["site", "code", ["b"]],
      ["Navarch", "code", ["c", "a"]],
      ["Without a project", null, ["d"]],
    ]);
  });

  it("puts the Claude app's scratch chats with the sessions that have no folder", () => {
    const scratch = "C:\\Users\\me\\AppData\\Local\\Claude-Data\\c\\scratch-workspaces\\a\\b\\scratch-1";
    const projects = groupProjects([session("a", scratch, 2), session("b", null, 1)]);
    expect(projects.map((p) => [p.name, p.sessions.map((s) => s.id)])).toEqual([["Without a project", ["a", "b"]]]);
  });

  it("keeps a project's tone stable", () => {
    const [first] = groupProjects([session("a", "C:\\code\\Navarch", 1)]);
    const [again] = groupProjects([session("b", "c:/code/navarch", 9)]);
    expect(first?.tone).toBe(again?.tone);
  });
});

describe("projectsByName", () => {
  it("groups by name with sessions newest first and the folderless group last", () => {
    const groups = projectsByName([
      session("a", null, 9),
      session("b", "C:\\code\\site", 1),
      session("c", "C:\\code\\Navarch", 2),
      session("d", "C:\\code\\site", 5),
    ]);
    expect(groups.map((g) => [g.name, g.sessions.map((s) => s.id)])).toEqual([
      ["Navarch", ["c"]],
      ["site", ["d", "b"]],
      ["Without a project", ["a"]],
    ]);
  });
});

describe("switcherProjects", () => {
  it("lists projects by name and leaves out sessions without one", () => {
    const projects = switcherProjects(
      [session("a", "C:\\code\\site", 3), session("b", "C:\\code\\Navarch", 1), session("c", null, 2)],
      "C:\\code\\site",
    );
    expect(projects.map((p) => p.name)).toEqual(["Navarch", "site"]);
  });

  it("includes the current folder before it has any sessions", () => {
    const projects = switcherProjects([session("a", "C:\\code\\site", 1)], "C:\\code\\api");
    expect(projects.map((p) => [p.name, p.sessions.length])).toEqual([
      ["api", 0],
      ["site", 1],
    ]);
  });
});

describe("git labels", () => {
  const status = { branch: "main", ahead: 0, behind: 0, changes: 0 };

  it("shows the branch with how far it is ahead and behind", () => {
    expect(branchLabel(status)).toBe("main");
    expect(branchLabel({ ...status, ahead: 2, behind: 1 })).toBe("main ↑2 ↓1");
    expect(branchLabel({ ...status, branch: null })).toBe("Detached HEAD");
  });

  it("counts uncommitted files", () => {
    expect(changesLabel(status)).toBe("Clean");
    expect(changesLabel({ ...status, changes: 1 })).toBe("1 uncommitted file");
    expect(changesLabel({ ...status, changes: 3 })).toBe("3 uncommitted files");
  });
});
