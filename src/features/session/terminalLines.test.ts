import { describe, expect, it } from "vitest";
import { cover, cutMiddle, linesFrom, takeLines, terminalTile, uncover } from "./terminalLines";

const DOTS = "••••••••";

describe("cover", () => {
  it("covers keys and passwords by name and by shape", () => {
    const cases: [string, string][] = [
      ["API_KEY=abc123", `API_KEY=${DOTS}`],
      ['"password": "two words",', `"password": ${DOTS},`],
      ["Authorization: Bearer abc.def", `Authorization: ${DOTS}`],
      ["curl -H 'X: bearer abcdefgh12'", `curl -H 'X: bearer ${DOTS}'`],
      ["login --password hunter2 now", `login --password ${DOTS} now`],
      ["postgres://me:hunter2@localhost/db", `postgres://me:${DOTS}@localhost/db`],
      ["using sk-ant-api03-abcdefgh", `using ${DOTS}`],
      ["remote ghp_abcdefgh1234", `remote ${DOTS}`],
      ["key AKIAIOSFODNN7EXAMPLE", `key ${DOTS}`],
      ["wJalrXUtnFEMIK7MDENGbPxRfiCYEXAMPLEKEY", DOTS],
    ];
    for (const [line, shown] of cases) expect(cover(line), line).toBe(shown);
  });

  it("leaves ordinary output alone", () => {
    for (const line of [
      "  VITE v6.2.0  ready in 412 ms",
      'Error: Cannot find module "./normalize"',
      "    at src/features/search/index.ts:2:27",
      "  ➜  Local:   http://localhost:5174/",
      "commit 5fbe497a0377f7734da1631457d3dbe3f863ff00",
      "3 tokens used, monkey: banana",
      "npm test -- --token-count",
    ]) {
      expect(cover(line), line).toBe(line);
    }
  });

  it("covers the inside of a private key", () => {
    const key = "-----BEGIN RSA PRIVATE KEY-----\nMIIE\nabcd\n-----END RSA PRIVATE KEY-----\ndone";
    expect(cover(key).split("\n")).toEqual([
      "-----BEGIN RSA PRIVATE KEY-----",
      DOTS,
      DOTS,
      "-----END RSA PRIVATE KEY-----",
      "done",
    ]);
  });
});

describe("uncover", () => {
  const text = "TOKEN=one\nplain\nTOKEN=two\nSECRET=three";

  it("brings the lines back, except changed ones", () => {
    const taken = takeLines(text);
    expect(taken.covers).toHaveLength(3);
    expect(uncover(taken.text, taken.covers)).toBe(text);
    const edited = taken.text.replace(`SECRET=${DOTS}`, `SECRET=${DOTS} (mine)`);
    expect(uncover(edited, taken.covers)).toBe(`TOKEN=one\nplain\nTOKEN=two\nSECRET=${DOTS} (mine)`);
  });

  it("never gives a line the secret of another", () => {
    const taken = takeLines(text);
    const without = taken.text.split("\n").slice(1).join("\n");
    expect(uncover(without, taken.covers)).toBe(`plain\nTOKEN=${DOTS}\nSECRET=three`);
    const long = Array.from({ length: 300 }, (_, i) => `TOKEN=t${i}`).join("\n");
    const cut = takeLines(long);
    expect(uncover(cut.text, cut.covers)).toBe(cutMiddle(long));
  });
});

describe("cutMiddle", () => {
  const lines = (count: number) => Array.from({ length: count }, (_, i) => `${i + 1}`).join("\n");

  it("keeps the start and the end of long output", () => {
    expect(cutMiddle(lines(200))).toBe(lines(200));
    const cut = cutMiddle(lines(540)).split("\n");
    expect(cut).toHaveLength(201);
    expect([cut[99], cut[100], cut[101], cut[200]]).toEqual(["100", "[340 lines left out here]", "441", "540"]);
    expect(cutMiddle(lines(201))).toContain("[1 line left out here]");
  });
});

describe("terminalTile", () => {
  it("counts the lines and what is covered", () => {
    expect(terminalTile("Tests", "a\nb")).toEqual({ name: "Tests, 2 lines", about: "from the terminal" });
    const again = terminalTile("Tests, 2 lines", `TOKEN=${DOTS}`);
    expect(again).toEqual({ name: "Tests, 1 line", about: "1 covered, from the terminal" });
    expect(linesFrom(again.about)).toBe("terminal");
    expect(linesFrom(terminalTile("Page errors", "a", "page").about)).toBe("page");
    expect(linesFrom("3 lines")).toBeUndefined();
    expect(linesFrom(undefined)).toBeUndefined();
  });
});
