import { describe, expect, it } from "vitest";
import type { SessionSummary } from "./history";
import {
  branchLabel,
  changesLabel,
  gitSummary,
  groupProjects,
  projectInitials,
  projectKey,
  projectsByName,
  sessionTree,
  switcherProjects,
} from "./projects";

const session = (id: string, folder: string | null, updatedAt: number): SessionSummary => ({
  id,
  title: id,
  worktree: null,
  branch: null,
  parent: null,
  port: null,
  folder,
  outcome: null,
  limitReached: false,
  onBoard: false,
  pinned: false,
  unread: false,
  group: null,
  archivedAt: null,
  pickedUpAt: null,
  createdAt: 0,
  updatedAt,
  costUsd: 0,
});

describe("projectKey", () => {
  it("treats slashes, case and trailing separators alike", () => {
    expect(projectKey("C:/Users/Me/Tenhand/")).toBe(projectKey("c:\\users\\me\\tenhand"));
  });

  it("is empty without a folder", () => {
    expect(projectKey(null)).toBe("");
  });
});

describe("projectInitials", () => {
  it("takes the first two letters of one word", () => {
    expect(projectInitials("Tenhand")).toBe("Te");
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
      session("a", "C:\\code\\Tenhand", 1),
      session("b", "C:\\code\\site", 3),
      session("c", "C:/code/Tenhand/", 2),
      session("d", null, 0),
    ]);
    expect(projects.map((p) => [p.name, p.parent, p.sessions.map((s) => s.id)])).toEqual([
      ["site", "code", ["b"]],
      ["Tenhand", "code", ["c", "a"]],
      ["Without a project", null, ["d"]],
    ]);
  });

  it("puts the Claude app's scratch chats with the sessions that have no folder", () => {
    const scratch = "C:\\Users\\me\\AppData\\Local\\Claude-Data\\c\\scratch-workspaces\\a\\b\\scratch-1";
    const projects = groupProjects([session("a", scratch, 2), session("b", null, 1)]);
    expect(projects.map((p) => [p.name, p.sessions.map((s) => s.id)])).toEqual([["Without a project", ["a", "b"]]]);
  });

  it("keeps a project's tone stable", () => {
    const [first] = groupProjects([session("a", "C:\\code\\Tenhand", 1)]);
    const [again] = groupProjects([session("b", "c:/code/tenhand", 9)]);
    expect(first?.tone).toBe(again?.tone);
  });
});

describe("projectsByName", () => {
  it("groups by name with sessions newest first and the folderless group last", () => {
    const groups = projectsByName([
      session("a", null, 9),
      session("b", "C:\\code\\site", 1),
      session("c", "C:\\code\\Tenhand", 2),
      session("d", "C:\\code\\site", 5),
    ]);
    expect(groups.map((g) => [g.name, g.sessions.map((s) => s.id)])).toEqual([
      ["site", ["d", "b"]],
      ["Tenhand", ["c"]],
      ["Without a project", ["a"]],
    ]);
  });
});

describe("switcherProjects", () => {
  it("lists projects by name and leaves out sessions without one", () => {
    const projects = switcherProjects(
      [session("a", "C:\\code\\site", 3), session("b", "C:\\code\\Tenhand", 1), session("c", null, 2)],
      "C:\\code\\site",
    );
    expect(projects.map((p) => p.name)).toEqual(["site", "Tenhand"]);
  });

  it("includes the current folder before it has any sessions", () => {
    const projects = switcherProjects([session("a", "C:\\code\\site", 1)], "C:\\code\\api");
    expect(projects.map((p) => [p.name, p.sessions.length])).toEqual([
      ["api", 0],
      ["site", 1],
    ]);
  });
});

describe("sessionTree", () => {
  const child = (id: string, parent: string) => ({ ...session(id, "C:\\code\\Tenhand", 0), parent });
  const shape = (sessions: SessionSummary[]) => {
    const { tops, subs } = sessionTree(sessions);
    return tops.map((top) => [top.id, (subs.get(top.id) ?? []).map((sub) => sub.id)]);
  };

  it("puts subsessions under their parent, at the place of the family's first session", () => {
    const sessions = [child("b", "a"), session("x", null, 0), session("a", null, 0), child("c", "a")];
    expect(shape(sessions)).toEqual([
      ["a", ["b", "c"]],
      ["x", []],
    ]);
  });

  it("keeps a whole chain under its topmost session", () => {
    expect(shape([session("a", null, 0), child("b", "a"), child("c", "b")])).toEqual([["a", ["b", "c"]]]);
  });

  it("lists a subsession on its own when its parent isn't there", () => {
    expect(shape([child("b", "gone")])).toEqual([["b", []]]);
  });

  it("loses no session when parents form a loop", () => {
    expect(shape([child("a", "b"), child("b", "a")])).toEqual([
      ["a", []],
      ["b", []],
    ]);
  });
});

describe("git labels", () => {
  const status = { branch: "main", commit: "4f70644", ahead: 0, behind: 0, changes: 0 };

  it("says where the project stands in plain words", () => {
    expect(gitSummary(status)).toMatchObject({ branch: "main", changed: "", sync: "", detached: false });
    expect(gitSummary({ ...status, changes: 3 }).changed).toBe("3 changed");
    expect(gitSummary({ ...status, ahead: 2, behind: 1 }).sync).toBe("2 ahead, 1 behind");
    expect(gitSummary({ ...status, behind: 4 }).sync).toBe("4 behind");
    expect(gitSummary({ ...status, branch: null })).toMatchObject({ branch: "Detached at 4f70644", detached: true });
  });

  it("keeps git terms for the tooltip", () => {
    expect(gitSummary({ ...status, changes: 1, ahead: 2 }).title).toBe(
      "Branch main · 1 uncommitted file · 2 commits ahead of upstream",
    );
    expect(gitSummary({ ...status, branch: null }).title).toBe("Detached HEAD · No uncommitted changes");
  });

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
