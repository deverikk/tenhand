import { describe, expect, it } from "vitest";
import {
  blankFrom,
  BUILT_IN,
  readTemplate,
  withoutBlanks,
  writeTemplate,
  type TemplateContent,
  type TemplateFile,
} from "./templates";

const file = (text: string | null, project = false): TemplateFile => ({
  path: "C:/app/.tenhand/tasks/new-screen.md",
  file: "new-screen.md",
  project,
  text,
});

const content: TemplateContent = {
  title: "Add: ‹which› screen",
  prompt: "Build ‹it›.\n\nUse the layout.",
  planFirst: true,
  model: "opus",
  effort: "high",
  permissionMode: "acceptEdits",
};

describe("templates", () => {
  it("comes back from its file as it was saved", () => {
    const text = writeTemplate("New: screen", content);
    expect(text).toContain("title: Add: {{which}} screen");
    expect(readTemplate(file(text))).toMatchObject({ name: "New: screen", ...content });
    for (const one of BUILT_IN) expect(readTemplate(file(writeTemplate(one.name, one)))?.prompt).toBe(one.prompt);
  });

  it("doesn't let a project's file loosen permissions", () => {
    expect(readTemplate(file(writeTemplate("A", content), true))?.permissionMode).toBeNull();
    const bypass = "---\npermissions: bypassPermissions\n---\nDo it";
    expect(readTemplate(file(bypass))?.permissionMode).toBeNull();
  });

  it("takes a plain file, and knows a broken one", () => {
    expect(readTemplate(file("Check {{ this }}.\r\n"))).toMatchObject({ name: "new-screen", prompt: "Check ‹this›." });
    expect(readTemplate(file("---\nname: A\nDo it"))).toBeNull();
    expect(readTemplate(file("---\nname: A\n---\n"))).toBeNull();
    expect(readTemplate(file(null))).toBeNull();
  });

  it("goes from blank to blank, and leaves out the ones not filled in", () => {
    const text = "When I ‹do›, then ‹see›.";
    expect(blankFrom(text, 0)).toEqual({ start: 7, end: 11 });
    expect(blankFrom(text, 11)).toEqual({ start: 18, end: 23 });
    expect(blankFrom(text, 23)).toBeNull();
    expect(withoutBlanks(text)).toBe("When I …, then ….");
  });
});
