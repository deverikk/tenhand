import { describe, expect, it } from "vitest";
import { heldModifier, matchesKeybinding } from "./keybindings";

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
