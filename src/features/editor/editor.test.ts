import { describe, expect, it } from "vitest";
import { editorName, parseEditor, problemOf } from "./editor";

const custom = { program: "C:\\Tools\\micro.exe", args: "{file}" };

describe("editor setting", () => {
  it("falls back to the Windows default app", () => {
    for (const raw of [
      null,
      "{oops",
      "null",
      '{"editor":{"kind":"known"}}',
      '{"editor":{"kind":"custom","args":"x"}}',
    ]) {
      expect(parseEditor(raw).editor, String(raw)).toEqual({ kind: "default" });
    }
  });

  it("keeps a chosen editor and the program added by hand", () => {
    const editor = { kind: "known" as const, id: "vscode", name: "VS Code" };
    expect(parseEditor(JSON.stringify({ editor, custom }))).toEqual({ editor, custom });
    expect(parseEditor(JSON.stringify({ editor: { kind: "custom", ...custom } })).custom).toEqual(custom);
    expect(editorName({ kind: "custom", ...custom })).toBe("Micro");
  });

  it("explains why a file didn't open", () => {
    const cursor = { kind: "known" as const, id: "cursor", name: "Cursor" };
    expect(problemOf({ kind: "done" }, cursor, "C:\\a.js")).toBeNull();
    expect(problemOf({ kind: "gone" }, cursor, "C:\\a.js")?.title).toBe("Cursor didn't open");
    const runs = problemOf({ kind: "runs", app: "Windows Script Host" }, { kind: "default" }, "C:\\p\\build.js");
    expect(runs?.title).toBe("Windows would run build.js, not open it");
    expect(runs?.body).toContain("Windows Script Host");
  });
});
