import { describe, expect, it } from "vitest";
import type { SessionSummary } from "./history";
import { groupList, groupMark, groupsOf, namedLike } from "./sessionGroups";

const session = (id: string, group: string | null) => ({ id, group }) as unknown as SessionSummary;

const SESSIONS = [
  session("a", null),
  session("b", "Release 10"),
  session("c", "notifications"),
  session("d", null),
  session("e", "Release 10"),
  session("f", "Release 9"),
];

describe("session groups", () => {
  it("sit where their first session would be", () => {
    const { items, groups } = groupList(SESSIONS);
    expect(items.map((item) => (typeof item === "string" ? item : item.id))).toEqual([
      "a",
      "Release 10",
      "notifications",
      "d",
      "Release 9",
    ]);
    expect(groups.get("Release 10")!.map(({ id }) => id)).toEqual(["b", "e"]);
  });

  it("are listed by name", () => {
    expect(groupsOf(SESSIONS).map(({ name, sessions }) => `${name} ${sessions.length}`)).toEqual([
      "notifications 1",
      "Release 9 1",
      "Release 10 2",
    ]);
  });

  it("are found whatever the capitals", () => {
    expect(namedLike(groupsOf(SESSIONS), "  Notifications ")).toBe("notifications");
    expect(namedLike(groupsOf(SESSIONS), "Release")).toBeUndefined();
  });

  it("show what matters most while folded", () => {
    expect(groupMark([["running"], ["failed", "unread"]])).toBe("failed");
    expect(groupMark([["failed"], ["needsYou"]])).toBe("needsYou");
    expect(groupMark([["unread"], []])).toBe("unread");
    expect(groupMark([[], []])).toBeUndefined();
  });
});
