import { describe, expect, it } from "vitest";
import { describeSettings } from "./diagnostics";

const from = (stored: Record<string, string>) => describeSettings((key) => stored[key] ?? null);

describe("describeSettings", () => {
  it("shows what is set, unset and damaged", () => {
    const lines = from({ "tenhand.appearance": '{ "theme": "dark" }', "tenhand.awake": "{" }).split("\n");
    expect(lines).toContain('appearance: {"theme":"dark"}');
    expect(lines).toContain("awake: damaged");
    expect(lines).toContain("closing: default");
  });

  it("leaves out everything that isn't a setting", () => {
    const text = from({
      "tenhand.session.recentFolders": '["C:\\\\client"]',
      "tenhand.github.replyDrafts": '{"a":"client"}',
      "tenhand.config.drafts": '{"a":"client"}',
    });
    expect(text).not.toContain("client");
  });

  it("doesn't show the program or arguments of an editor picked by hand", () => {
    const custom = { program: "D:\\client\\edit.exe", args: "--key abc" };
    const text = from({ "tenhand.editor": JSON.stringify({ editor: { kind: "custom", ...custom }, custom }) });
    expect(text).toContain('editor: {"kind":"custom"}');
    expect(text).not.toMatch(/client|abc/);
    expect(from({ "tenhand.editor": "null" })).toContain('editor: {"kind":"default"}');
  });
});
