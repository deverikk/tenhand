import { describe, expect, it } from "vitest";
import { isKnownText, kindOf } from "./kinds";

describe("kindOf", () => {
  it("picks the renderer by extension", () => {
    expect(kindOf("release-notes.md").kind).toBe("markdown");
    expect(kindOf("pane-layout.SVG").kind).toBe("svg");
    expect(kindOf("shot.png")).toEqual({ kind: "image", label: "Image", mime: "image/png" });
    expect(kindOf("spec.pdf").kind).toBe("pdf");
    expect(kindOf("Usage.tsx")).toEqual({ kind: "react", label: "React", mime: "text/plain" });
    expect(kindOf("sizes.TSV")).toEqual({ kind: "table", label: "TSV", mime: "text/csv" });
    expect(kindOf("flow.mmd").kind).toBe("diagram");
    expect(kindOf("dashboard.HTM").kind).toBe("html");
  });

  it("shows anything else as text, named by its extension", () => {
    expect(kindOf("data.xml")).toEqual({ kind: "text", label: "XML", mime: "text/plain" });
    expect(kindOf("README")).toEqual({ kind: "text", label: "Text", mime: "text/plain" });
  });
});

describe("isKnownText", () => {
  it("tells plain text apart from kinds without a renderer", () => {
    expect(isKnownText("notes.txt")).toBe(true);
    expect(isKnownText("README")).toBe(true);
    expect(isKnownText("table.parquet")).toBe(false);
  });
});
