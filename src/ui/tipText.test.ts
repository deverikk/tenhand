import { describe, expect, it } from "vitest";
import { parseTip } from "./tipText";

describe("parseTip", () => {
  it("pulls a shortcut out of the label", () => {
    expect(parseTip("Stop (Ctrl+.)")).toEqual({ text: "Stop", sub: "", keys: ["Ctrl", "."] });
    expect(parseTip("Zoom in (Ctrl++)")).toEqual({ text: "Zoom in", sub: "", keys: ["Ctrl", "+"] });
  });

  it("shows keys alone when the title is only a shortcut", () => {
    expect(parseTip("Alt+A")).toEqual({ text: "", sub: "", keys: ["Alt", "A"] });
  });

  it("keeps brackets that aren't keys and splits a second line", () => {
    expect(parseTip("Opus (1M context)")).toEqual({ text: "Opus (1M context)", sub: "", keys: [] });
    expect(parseTip("D:\\work\\old\nThis folder doesn't exist anymore.")).toEqual({
      text: "D:\\work\\old",
      sub: "This folder doesn't exist anymore.",
      keys: [],
    });
  });
});
