import { describe, expect, it } from "vitest";
import { isEnvText, nameProblem, parseEnv, replaced, savedText } from "./variables";

const read = (text: string) => Object.fromEntries(parseEnv(text).found.map(({ name, value }) => [name, value]));

describe("nameProblem", () => {
  it("offers a name that would work", () => {
    expect(nameProblem("API URL")).toBe("Use letters, numbers and _ only. API_URL would work.");
    expect(nameProblem("1ST")).toBe("A name can't start with a number. _1ST would work.");
    expect(nameProblem("ž")).toBe("Use letters, numbers and _ only.");
  });
  it("lets good and empty names be, but not PORT", () => {
    expect(nameProblem("")).toBeNull();
    expect(nameProblem("_api_URL2")).toBeNull();
    expect(nameProblem("port")).toContain("its own PORT");
    expect(nameProblem("PORT!")).toBe("Use letters, numbers and _ only.");
  });
});

describe("parseEnv", () => {
  it("reads plain, quoted and exported lines", () => {
    expect(
      read(
        `# comment\r\nA=1\r\n\r\nexport B = two words # note\r\nC="a # \\"b\\"\\nc" # x\r\nD='$raw\\n'\r\nE=\r\nF=a#b=c\r\n`,
      ),
    ).toEqual({ A: "1", B: "two words", C: 'a # "b"\nc', D: "$raw\\n", E: "", F: "a#b=c" });
  });
  it("reads a value over several lines and goes on after it", () => {
    expect(read('KEY="-----BEGIN\nabc==\n-----END"\nNEXT=1')).toEqual({
      KEY: "-----BEGIN\nabc==\n-----END",
      NEXT: "1",
    });
  });
  it("keeps the last of two and leaves out what can't be set", () => {
    const parsed = parseEnv("A=1\nPORT=3000\na-b=2\njust words\na=2\nX='open");
    expect(parsed.found).toEqual([
      { name: "a", value: "2" },
      { name: "X", value: "'open" },
    ]);
    expect(parsed.skipped).toEqual(["PORT", "a-b", "A line without a name"]);
  });
});

describe("isEnvText", () => {
  it("tells a .env from one value", () => {
    expect(isEnvText("A=1\nB=2")).toBe(true);
    expect(isEnvText("A=1")).toBe(false);
    expect(isEnvText("-----BEGIN KEY-----\nabc==\ndef=\n-----END KEY-----")).toBe(false);
  });
});

it("counts what is new and what changes", () => {
  expect(replaced([{ name: "api_url" }, { name: "B" }], [{ name: "API_URL" }])).toEqual([{ name: "api_url" }]);
  expect(savedText(4, 1)).toBe("4 added, 1 changed");
  expect(savedText(0, 1)).toBe("1 changed");
  expect(savedText(1, 0)).toBe("1 added");
});
