import { describe, expect, it, vi } from "vitest";
import { heldModifier, keybindingFromEvent, matchesKeybinding, parseKeybindings, sameKeybinding } from "./keybindings";

// The module reads saved shortcuts when it loads, before any test runs.
vi.hoisted(() => {
  const store = new Map<string, string>();
  globalThis.localStorage = {
    getItem: (key: string) => store.get(key) ?? null,
    setItem: (key: string, value: string) => void store.set(key, value),
  } as Storage;
});

const press = (key: string, mods: { ctrl?: boolean; shift?: boolean; alt?: boolean; meta?: boolean } = {}) => ({
  key,
  ctrlKey: !!mods.ctrl,
  shiftKey: !!mods.shift,
  altKey: !!mods.alt,
  metaKey: !!mods.meta,
});

describe("matchesKeybinding", () => {
  it("matches the key with exactly the listed modifiers", () => {
    expect(matchesKeybinding("Ctrl+N", press("n", { ctrl: true }))).toBe(true);
    expect(matchesKeybinding("Ctrl+N", press("N", { ctrl: true, shift: true }))).toBe(false);
    expect(matchesKeybinding("Ctrl+N", press("n"))).toBe(false);
    expect(matchesKeybinding("Ctrl+N", press("n", { ctrl: true, meta: true }))).toBe(false);
  });

  it("handles named and punctuation keys", () => {
    expect(matchesKeybinding("Ctrl+Tab", press("Tab", { ctrl: true }))).toBe(true);
    expect(matchesKeybinding("Ctrl+.", press(".", { ctrl: true }))).toBe(true);
    expect(matchesKeybinding("Alt+A", press("a", { alt: true }))).toBe(true);
    expect(matchesKeybinding("Ctrl++", press("+", { ctrl: true }))).toBe(true);
  });
});

describe("heldModifier", () => {
  it("names the key to watch for release", () => {
    expect(heldModifier("Ctrl+Tab")).toBe("Control");
    expect(heldModifier("Alt+Shift+X")).toBe("Alt");
    expect(heldModifier("F2")).toBeUndefined();
  });
});

describe("keybindingFromEvent", () => {
  it("writes modifiers in a fixed order and capitalises letters", () => {
    expect(keybindingFromEvent(press("k", { shift: true, ctrl: true }))).toBe("Ctrl+Shift+K");
    expect(keybindingFromEvent(press("a", { alt: true }))).toBe("Alt+A");
    expect(keybindingFromEvent(press(" ", { ctrl: true }))).toBe("Ctrl+Space");
  });

  it("allows function keys on their own", () => {
    expect(keybindingFromEvent(press("F2"))).toBe("F2");
  });

  it("waits while only modifiers are down", () => {
    expect(keybindingFromEvent(press("Control", { ctrl: true }))).toBeNull();
    expect(keybindingFromEvent(press("Shift", { shift: true }))).toBeNull();
  });

  it("refuses keys that would type text without Ctrl or Alt", () => {
    expect(keybindingFromEvent(press("a"))).toBeNull();
    expect(keybindingFromEvent(press("A", { shift: true }))).toBeNull();
    expect(keybindingFromEvent(press("Enter"))).toBeNull();
    expect(keybindingFromEvent(press("ArrowUp"))).toBeNull();
  });
});

describe("sameKeybinding", () => {
  it("ignores modifier order and letter case", () => {
    expect(sameKeybinding("Shift+Ctrl+k", "Ctrl+Shift+K")).toBe(true);
    expect(sameKeybinding("Ctrl+K", "Ctrl+Shift+K")).toBe(false);
  });
});

describe("parseKeybindings", () => {
  it("keeps bindings and removals, drops anything else", () => {
    const raw = JSON.stringify({ map: { a: "Ctrl+J", b: null, c: 3, d: "" } });
    expect(parseKeybindings(raw)).toEqual({ map: { a: "Ctrl+J", b: null } });
  });

  it("falls back to no changes for a missing or damaged value", () => {
    expect(parseKeybindings(null)).toEqual({ map: {} });
    expect(parseKeybindings("{oops")).toEqual({ map: {} });
    expect(parseKeybindings(JSON.stringify({ map: ["x"] }))).toEqual({ map: {} });
  });
});
