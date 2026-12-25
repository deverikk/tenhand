import { describe, expect, it } from "vitest";
import { repeatedCorrections, withLines, type Typed } from "./repeated";

const said = (...texts: string[]): Typed[] => texts.map((text, index) => ({ session: `s${index}`, text }));
const lines = (messages: Typed[], instructions: string[] = [], hidden: string[] = []) =>
  repeatedCorrections(messages, instructions, hidden).map(({ line }) => line);

describe("repeatedCorrections", () => {
  it("finds what was said in more than one session, however it was put", () => {
    const messages = said(
      "Looks good. No, don't add comments to the code!",
      "please never add comments to code, and fix the header",
      "always run the tests\nthanks",
      "Always run the tests before you finish",
      "dont add code comments",
    );
    expect(repeatedCorrections(messages, [])).toEqual([
      {
        key: "not add code comment",
        line: "Don't add comments to the code.",
        said: [
          "don't add comments to the code",
          "never add comments to code, and fix the header",
          "dont add code comments",
        ],
        sessions: 3,
      },
      {
        key: "run test",
        line: "Always run the tests.",
        said: ["always run the tests", "Always run the tests before you finish"],
        sessions: 2,
      },
    ]);
  });

  it("leaves out what was said once, or twice in the same session", () => {
    expect(lines(said("Never use npm"))).toEqual([]);
    expect(lines([...said("Never use npm"), ...said("Never use npm")])).toEqual([]);
  });

  it("doesn't mix up doing and not doing", () => {
    expect(lines(said("always use semicolons", "never use semicolons"))).toEqual([]);
  });

  it("leaves out tasks and questions", () => {
    expect(lines(said("Fix the login button", "Fix the login button"))).toEqual([]);
    expect(lines(said("why did you use npm?", "why did you use npm?"))).toEqual([]);
  });

  it("leaves out what the instructions say, what was dismissed and what has a key in it", () => {
    const messages = said("use pnpm instead of npm", "Use pnpm instead of npm");
    expect(lines(messages)).toEqual(["Use pnpm instead of npm."]);
    expect(lines(messages, ["# App\n- Use pnpm, not npm, for packages."])).toEqual([]);
    expect(
      lines(
        messages,
        [],
        repeatedCorrections(messages, []).map(({ key }) => key),
      ),
    ).toEqual([]);
    expect(lines(said("always use API_KEY=abc123def456", "always use API_KEY=abc123def456"))).toEqual([]);
  });
});

describe("withLines", () => {
  it("continues a list at the end, or begins one", () => {
    expect(withLines("# App\n\n- One\n", ["Two", "Three"])).toBe("# App\n\n- One\n- Two\n- Three\n");
    expect(withLines("# App\nText", ["One"])).toBe("# App\nText\n\n- One\n");
    expect(withLines("", ["One"])).toBe("- One\n");
  });
});
