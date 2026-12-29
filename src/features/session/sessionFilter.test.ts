import { describe, expect, it } from "vitest";
import type { SessionSummary } from "./history";
import {
  branchesOf,
  filterParts,
  isFiltered,
  matchesFilter,
  NO_FILTER,
  nothingText,
  parseSessionOrders,
  sortFigure,
  sortSessions,
  toggleState,
  type SessionFilter,
  type SessionState,
} from "./sessionFilter";

const DAY = 24 * 60 * 60_000;
const NOW = new Date(2026, 11, 23, 12).getTime();

const session = (id: string, change: Partial<SessionSummary> = {}): SessionSummary => ({
  id,
  title: id,
  folder: "C:\\code",
  worktree: null,
  branch: null,
  parent: null,
  port: null,
  outcome: "completed",
  limitReached: false,
  onBoard: false,
  pinned: false,
  unread: false,
  group: null,
  archivedAt: null,
  pickedUpAt: null,
  createdAt: NOW,
  updatedAt: NOW,
  costUsd: 0,
  ...change,
});

const matches = (filter: Partial<SessionFilter>, change: Partial<SessionSummary> = {}, states: SessionState[] = []) =>
  matchesFilter(session("a", change), states, { ...NO_FILTER, ...filter }, NOW);

describe("matchesFilter", () => {
  it("lets everything through without a filter", () => {
    expect(matches({})).toBe(true);
    expect(isFiltered({ ...NO_FILTER, branch: "  " })).toBe(false);
  });

  it("takes any of the states, and all of the rest", () => {
    const filter: Partial<SessionFilter> = { states: ["running", "failed"], branch: "FEAT/" };
    expect(matches(filter, { branch: "feat/search" }, ["failed", "unread"])).toBe(true);
    expect(matches(filter, { branch: "feat/search" }, ["unread"])).toBe(false);
    expect(matches(filter, { branch: "fix/feat" }, ["failed"])).toBe(false);
    expect(matches(filter, {}, ["failed"])).toBe(false);
  });

  it("goes by when a session was last active", () => {
    const at = (updatedAt: number) => ({ updatedAt });
    expect(matches({ age: "today" }, at(NOW - DAY / 4))).toBe(true);
    expect(matches({ age: "today" }, at(NOW - (3 * DAY) / 4))).toBe(false);
    expect(matches({ age: "week" }, at(NOW - 7 * DAY))).toBe(true);
    expect(matches({ age: "week" }, at(NOW - 8 * DAY))).toBe(false);
    expect(matches({ age: "month" }, at(NOW - 30 * DAY))).toBe(true);
    expect(matches({ age: "older" }, at(NOW - 30 * DAY))).toBe(false);
    expect(matches({ age: "older" }, at(NOW - 31 * DAY))).toBe(true);
  });
});

describe("the words for a filter", () => {
  it("names the parts in the order of the menu", () => {
    const filter = toggleState(toggleState(NO_FILTER, "failed"), "needsYou");
    expect(filterParts({ ...filter, branch: " feat/ ", age: "week" })).toEqual([
      "Needs you",
      "Failed",
      "feat/",
      "Last 7 days",
    ]);
    expect(toggleState(filter, "failed").states).toEqual(["needsYou"]);
  });

  it("says what wasn't found", () => {
    expect(nothingText({ ...NO_FILTER, states: ["failed"] }, "Tenhand")).toBe("Nothing failed in Tenhand");
    expect(nothingText({ ...NO_FILTER, states: ["failed"], age: "week" }, null)).toBe("No sessions match");
  });
});

describe("sortSessions", () => {
  const sessions = [
    session("b10", { costUsd: 1, createdAt: 3, updatedAt: 9 }),
    session("B2", { costUsd: 3, createdAt: 1, updatedAt: 8 }),
    session("a", { costUsd: 2, createdAt: 2, updatedAt: 7 }),
  ];
  const ids = (sort: Parameters<typeof sortSessions>[1]) => sortSessions(sessions, sort).map(({ id }) => id);

  it("orders by each choice", () => {
    expect(ids(null)).toEqual(["b10", "B2", "a"]);
    expect(ids("active")).toEqual(["b10", "B2", "a"]);
    expect(ids("created")).toEqual(["b10", "a", "B2"]);
    expect(ids("cost")).toEqual(["B2", "a", "b10"]);
    expect(ids("name")).toEqual(["a", "B2", "b10"]);
  });

  it("shows the figure it sorts by", () => {
    const one = session("a", { costUsd: 1.5, updatedAt: NOW - 2 * DAY });
    expect(sortFigure(one, "cost", NOW)).toBe("$1.50");
    expect(sortFigure(one, "active", NOW)).toBe("2 d ago");
    expect(sortFigure(session("a"), "cost", NOW)).toBe("");
    expect(sortFigure(one, "name", NOW)).toBe("");
    expect(sortFigure(one, null, NOW)).toBe("");
  });
});

describe("stored orders and branches", () => {
  it("keeps the orders it knows", () => {
    expect(parseSessionOrders('{"orders":{"c:\\\\a":"cost","c:\\\\b":"size"}}').orders).toEqual({ "c:\\a": "cost" });
    expect(parseSessionOrders("{broken").orders).toEqual({});
    expect(parseSessionOrders(null).orders).toEqual({});
  });

  it("lists each branch once, by name", () => {
    const on = (branch: string | null) => session("a", { branch });
    expect(branchesOf([on("fix/b"), on(null), on("feat/a"), on("fix/b")])).toEqual(["feat/a", "fix/b"]);
  });
});
