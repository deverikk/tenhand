import { describe, expect, it } from "vitest";
import {
  addTab,
  changeTab,
  closeTab,
  commandName,
  MAX_TABS,
  moveTab,
  NO_TABS,
  parseTabs,
  programName,
  type SessionTabs,
  type TerminalTab,
} from "./tabs";

const tab = (id: string): TerminalTab => ({ id, shell: "powershell", cwd: "C:\\code\\a", name: null, command: null });
const three: SessionTabs = { tabs: ["a", "b", "c"].map(tab), active: "b" };
const ids = (state: SessionTabs) => state.tabs.map(({ id }) => id).join("");

describe("terminal tabs", () => {
  it("shows a new tab at the end", () => {
    expect(addTab(NO_TABS, tab("a"))).toEqual({ tabs: [tab("a")], active: "a" });
    expect(addTab(three, tab("d")).active).toBe("d");
  });

  it("leaves the tab on screen alone for one opened in the background", () => {
    expect(addTab(three, tab("d"), true)).toMatchObject({ active: "b", tabs: [{}, {}, {}, { id: "d" }] });
    expect(addTab(NO_TABS, tab("a"), true).active).toBe("a");
  });

  it("shows a neighbour when the tab on screen closes", () => {
    expect(closeTab(three, "b")).toEqual({ tabs: [tab("a"), tab("c")], active: "c" });
    expect(closeTab({ ...three, active: "c" }, "c").active).toBe("b");
    expect(closeTab(three, "a").active).toBe("b");
    expect(closeTab(addTab(NO_TABS, tab("a")), "a")).toEqual(NO_TABS);
    expect(closeTab(three, "gone")).toEqual(three);
  });

  it("moves a tab, stopping at the ends", () => {
    expect(ids(moveTab(three, "a", 1))).toBe("bac");
    expect(ids(moveTab(three, "c", 0))).toBe("cab");
    expect(ids(moveTab(three, "a", -1))).toBe("abc");
    expect(ids(moveTab(three, "a", 9))).toBe("bca");
  });

  it("changes one tab only", () => {
    const named = changeTab(three, "b", { name: "Tests" });
    expect(named.tabs.map(({ name }) => name)).toEqual([null, "Tests", null]);
  });
});

describe("commandName", () => {
  it("keeps the first plain words", () => {
    expect(commandName("npm run dev")).toBe("npm run dev");
    expect(commandName("  cargo   test --locked terminal ")).toBe("cargo test");
    expect(commandName("docker compose up db redis")).toBe("docker compose up db");
    expect(commandName("")).toBeNull();
  });

  it("leaves out anything that may hold a secret", () => {
    expect(commandName("mysql -psecret")).toBe("mysql");
    expect(commandName('curl "https://x.dev?key=1"')).toBe("curl");
    expect(commandName("curl https://me:pw@x.dev")).toBe("curl");
    expect(commandName("TOKEN=abc npm start")).toBeNull();
    expect(commandName("$env:TOKEN = 'abc'")).toBeNull();
  });

  it("names a program by its file", () => {
    expect(programName("node.exe")).toBe("node");
    expect(programName("vim")).toBe("vim");
  });
});

describe("saved tabs", () => {
  it("come back as they were", () => {
    const saved = { s1: changeTab(three, "a", { name: "App", shell: "wsl:Ubuntu" }) };
    expect(parseTabs(JSON.stringify(saved))).toEqual(saved);
  });

  it("drop what is damaged", () => {
    for (const raw of [null, "{oops", "null", "[]", '{"s":null}', '{"s":{"tabs":[{"id":"a"}]}}']) {
      expect(parseTabs(raw), String(raw)).toEqual({});
    }
    expect(parseTabs(JSON.stringify({ s: { ...three, active: "gone" } })).s.active).toBe("a");
    const many = { tabs: Array.from({ length: 12 }, (_, i) => tab(`t${i}`)), active: null };
    expect(parseTabs(JSON.stringify({ s: many })).s.tabs).toHaveLength(MAX_TABS);
  });
});
