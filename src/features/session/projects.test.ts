import { describe, expect, it } from "vitest";
import type { SessionSummary } from "./history";
import { groupProjects, projectInitials, projectKey } from "./projects";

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
      ["No folder", null, ["d"]],
    ]);
  });

  it("puts the Claude app's scratch chats with the sessions that have no folder", () => {
    const scratch = "C:\\Users\\me\\AppData\\Local\\Claude-Data\\c\\scratch-workspaces\\a\\b\\scratch-1";
    const projects = groupProjects([session("a", scratch, 2), session("b", null, 1)]);
    expect(projects.map((p) => [p.name, p.sessions.map((s) => s.id)])).toEqual([["No folder", ["a", "b"]]]);
  });

  it("keeps a project's tone stable", () => {
    const [first] = groupProjects([session("a", "C:\\code\\Navarch", 1)]);
    const [again] = groupProjects([session("b", "c:/code/navarch", 9)]);
    expect(first?.tone).toBe(again?.tone);
  });
});
