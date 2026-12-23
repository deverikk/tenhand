import { describe, expect, it } from "vitest";
import { isReply, lineCount, terminalKey, tidyLines } from "./keys";

const key = (key: string, mods: Partial<{ ctrl: boolean; shift: boolean; alt: boolean }> = {}, code = "") => ({
  key,
  code,
  ctrlKey: !!mods.ctrl,
  shiftKey: !!mods.shift,
  altKey: !!mods.alt,
  metaKey: false,
});

describe("terminalKey", () => {
  it("lets the palette, the terminal toggle and F6 through to the app", () => {
    expect(terminalKey(key("k", { ctrl: true }), false)).toBe("app");
    expect(terminalKey(key("`", { ctrl: true }, "Backquote"), false)).toBe("app");
    expect(terminalKey(key("F6"), false)).toBe("app");
  });

  it("copies with Ctrl+C only when text is selected, else stops the process", () => {
    expect(terminalKey(key("c", { ctrl: true }), true)).toBe("copy");
    expect(terminalKey(key("c", { ctrl: true }), false)).toBe("shell");
    expect(terminalKey(key("C", { ctrl: true, shift: true }), false)).toBe("copy");
  });

  it("pastes and finds like Windows Terminal", () => {
    expect(terminalKey(key("v", { ctrl: true }), false)).toBe("paste");
    expect(terminalKey(key("f", { ctrl: true }), false)).toBe("find");
  });

  it("sends to Claude only when text is selected", () => {
    expect(terminalKey(key("Enter", { ctrl: true, shift: true }), true)).toBe("send");
    expect(terminalKey(key("Enter", { ctrl: true, shift: true }), false)).toBe("shell");
    expect(terminalKey(key("Enter", { ctrl: true }), true)).toBe("shell");
  });

  it("gives every other key to the shell", () => {
    expect(terminalKey(key("n", { ctrl: true }), false)).toBe("shell");
    expect(terminalKey(key("r", { ctrl: true }), false)).toBe("shell");
    expect(terminalKey(key("a"), false)).toBe("shell");
    expect(terminalKey(key("k", { ctrl: true, alt: true }), false)).toBe("shell");
  });
});

describe("lineCount", () => {
  it("ignores one trailing line break", () => {
    expect(lineCount("npm test")).toBe(1);
    expect(lineCount("npm test\n")).toBe(1);
    expect(lineCount("cd app\r\nnpm test")).toBe(2);
  });
});

describe("isReply", () => {
  it("tells xterm's own answers from typing", () => {
    for (const data of ["\x1b[1;1R", "\x1b[?1;2c", "\x1b[>0;276;0c", "\x1b[I", "\x1b]11;rgb:ffff/ffff/ffff\x1b\\"]) {
      expect(isReply(data), JSON.stringify(data)).toBe(true);
    }
    for (const data of ["a", "\r", "\x1b", "\x1b[A", "\x1b[3~", "\x1b[1;5C"]) {
      expect(isReply(data), JSON.stringify(data)).toBe(false);
    }
  });
});

describe("tidyLines", () => {
  it("drops the blanks around and after lines, not before them", () => {
    expect(tidyLines("\r\n\n  at a.ts:2  \r\n\nEnd   \n\n")).toBe("  at a.ts:2\n\nEnd");
    expect(tidyLines("   \n ")).toBe("");
  });
});
