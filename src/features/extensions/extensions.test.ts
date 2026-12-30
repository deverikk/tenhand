import { describe, expect, it } from "vitest";
import { readDialog } from "./dialogs";
import {
  accessList,
  compareVersions,
  idFrom,
  initials,
  isId,
  newAccess,
  paneOf,
  paneType,
  partsOf,
  settingValues,
  type Manifest,
} from "./extensions";

const manifest = (fields: Partial<Manifest> = {}): Manifest => ({
  id: "acme.tickets",
  name: "Acme tickets",
  version: "1.2.0",
  tenhand: 1,
  description: "",
  author: "",
  icon: null,
  main: "main.js",
  permissions: { "sessions.read": "To match tickets" },
  network: { "https://tickets.example.com": "To load tickets" },
  adds: {
    panes: [{ id: "list", title: "Tickets", page: "list.html", place: "right" }],
    commands: [{ id: "open", title: "Open a ticket", description: null, shortcut: null, palette: true }],
    menus: { session: [], chat: [], card: [{ command: "open", title: null }] },
    activityBar: null,
    sidebar: [],
    settings: [],
    themes: [],
    fileIcons: [],
    messageBox: null,
  },
  ...fields,
});

describe("extensions", () => {
  it("names what one may ask for, with its reasons", () => {
    expect(accessList(manifest()).map(({ wants, why, host }) => [wants, why, host])).toEqual([
      ["see your sessions", "To match tickets", null],
      ["reach tickets.example.com", "To load tickets", "tickets.example.com"],
    ]);
  });

  it("finds only the access an update adds", () => {
    const next = manifest({ permissions: { "sessions.read": "Another reason", "files.read": "To find notes" } });
    expect(newAccess(manifest(), next).map((access) => access.permission)).toEqual(["files.read"]);
    expect(newAccess(null, manifest())).toHaveLength(2);
  });

  it("says what one adds in plain words", () => {
    expect(partsOf(manifest()).map(({ title, about }) => `${title}: ${about}`)).toEqual([
      "1 pane: Tickets",
      "1 command: Open a ticket",
      "1 menu item: Open a ticket, in a task's menu",
    ]);
  });

  it("tells newer versions from older ones", () => {
    expect(compareVersions("1.10.0", "1.9.3")).toBeGreaterThan(0);
    expect(compareVersions("1.2", "1.2.0")).toBe(0);
    expect(compareVersions("0.9.9", "1.0.0")).toBeLessThan(0);
  });

  it("makes ids and initials from names", () => {
    expect(idFrom("  Café: my Tickets! ")).toBe("cafe-my-tickets");
    expect(isId(idFrom("Standup notes"))).toBe(true);
    expect(isId("Not an id")).toBe(false);
    expect([initials("Standup notes"), initials("jira")]).toEqual(["Sn", "Ji"]);
  });

  it("knows its own panes", () => {
    expect(paneOf(paneType("acme.tickets", "list"))).toEqual({ extension: "acme.tickets", pane: "list" });
    expect(paneOf("terminal")).toBeNull();
  });

  it("falls back when a kept setting no longer fits, and never gives out a key", () => {
    const base = { description: null };
    const values = settingValues(
      [
        { ...base, id: "sort", label: "Sort", type: "choice", options: ["New", "Old"], default: "Old" },
        { ...base, id: "mine", label: "Mine", type: "switch", default: true },
        { ...base, id: "key", label: "Key", type: "key" },
      ],
      { "setting:sort": '"Gone"', "setting:mine": "broken{", "setting:key": '"secret"' },
      ["key"],
    );
    expect(values).toEqual({ sort: "Old", mine: true, key: true });
  });
});

describe("a dialog from an extension", () => {
  it("takes only what Tenhand can draw", () => {
    const dialog = readDialog({
      title: "Start",
      fields: [
        { id: "branch", label: "Branch", required: true },
        { id: "where", label: "Where", type: "choice", options: ["A", "B"], value: "C" },
      ],
      cancel: false,
    });
    expect(dialog.cancel).toBeNull();
    expect(dialog.action).toBe("OK");
    expect(dialog.fields.map((field) => field.value)).toEqual(["", "A"]);
  });

  it("refuses a dialog without a title, with a key or with too many fields", () => {
    expect(() => readDialog({})).toThrow("title");
    expect(() => readDialog({ title: "A", fields: [{ id: "k", label: "K", type: "key" }] })).toThrow("no field");
    const field = { id: "a", label: "A" };
    expect(() => readDialog({ title: "A", fields: Array(6).fill(field) })).toThrow("up to 5");
  });
});
