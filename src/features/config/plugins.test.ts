import { describe, expect, it } from "vitest";
import {
  checkedText,
  countParts,
  distinctParts,
  initials,
  isStale,
  nameOf,
  partsText,
  partText,
  removeText,
  search,
  sourceOf,
  versionsText,
  type Part,
  type PartKind,
  type Source,
} from "./plugins";

const part = (kind: PartKind, name = "x"): Part => ({ kind, name, about: null, file: null, runs: false });

describe("what a plugin brings", () => {
  it("counts by kind", () => {
    expect(countParts([part("skill"), part("skill"), part("hook")])).toEqual(["2 skills", "1 hook"]);
    expect(partsText([])).toBe("Nothing Claude uses");
    expect(partsText([part("command"), part("agent")])).toBe("1 command, 1 subagent");
    expect(partsText([part("skill"), part("agent"), part("hook")])).toBe("1 skill and more");
  });

  it("never hides what it doesn't know", () => {
    expect(countParts([part("skill"), part("other", "monitors")])).toEqual(["1 skill", "something else"]);
    expect(partText(part("other", "monitors"))).toContain("monitors");
    expect(partText(part("hook", "BrandNew"))).toBe("On BrandNew");
  });

  it("lists the same hook once, without its folder's placeholder", () => {
    const hook = { ...part("hook", "Stop"), about: 'bash "${CLAUDE_PLUGIN_ROOT}/a.sh"' };
    expect(distinctParts([hook, { ...hook }, part("hook", "Stop")]).map(({ about }) => about)).toEqual([
      'bash "a.sh"',
      null,
    ]);
  });

  it("says what goes with it, and where", () => {
    const seven = Array.from({ length: 7 }, () => part("skill"));
    expect(removeText({ scope: "user", parts: seven }, "Shop")).toBe(
      "Its 7 skills go too, in every project. You can add it again any time.",
    );
    expect(removeText({ scope: "local", parts: [part("hook")] }, "Shop")).toMatch(/^Its hook goes too, in Shop\./);
    expect(removeText({ scope: "project", parts: [part("hook"), part("skill")] }, "Shop")).toMatch(
      /^Everything it brought goes too, for everyone who has Shop\./,
    );
  });
});

describe("names", () => {
  it("splits a plugin from its source", () => {
    expect([nameOf("a.b@c"), sourceOf("a.b@c")]).toEqual(["a.b", "c"]);
    expect([initials("frontend-design"), initials("x")]).toEqual(["Fr", "X"]);
  });

  it("finds by every word, names first", () => {
    const plugins = [
      { id: "review@m", about: "Checks code" },
      { id: "code@m", about: "Writes it" },
    ];
    expect(search(plugins, "CODE").map(({ id }) => id)).toEqual(["code@m", "review@m"]);
    expect(search(plugins, "code checks").map(({ id }) => id)).toEqual(["review@m"]);
    expect(search(plugins, " ")).toBe(plugins);
  });
});

describe("versions and checks", () => {
  it("shortens commits and leaves out what has no number", () => {
    expect(versionsText("1.0", "1.1")).toBe("1.0 → 1.1");
    expect(versionsText("a41f9c2aaaaaaaaa", "7be03d1bbbbbbbbb")).toBe("a41f9c2 → 7be03d1");
    expect(versionsText("1.0", "files-ab")).toBe("");
    expect(versionsText(null, "1.1")).toBe("");
  });

  it("goes by days on the calendar", () => {
    const now = new Date(2026, 11, 23, 9).getTime();
    const at = (day: number, hour: number) => new Date(2026, 11, day, hour).toISOString();
    expect(checkedText(at(23, 1), now)).toBe("checked today");
    expect(checkedText(at(22, 23), now)).toBe("checked yesterday");
    expect(checkedText(at(20, 12), now)).toBe("checked 3 days ago");
    expect(checkedText(null, now)).toBe("never checked");
    const source = (checked: string | null) => ({ checked }) as Source;
    expect([at(22, 10), at(22, 8), null].map((checked) => isStale(source(checked), now))).toEqual([false, true, true]);
  });
});
