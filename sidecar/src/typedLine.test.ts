import { strict as assert } from "node:assert";
import { test } from "node:test";
import { LONGEST_LINE, revealed, typedLine } from "./typedLine.ts";

const refused = (text: string) => "problem" in typedLine(text);

test("a plain line is typed as it is", () => {
  const lines = [
    "npm login",
    `git commit -m "Größe – ok 🎉"`,
    "$env:A='1'; npm run dev -- --port 3000",
    "echo 日本語 > a.txt",
  ];
  for (const line of lines) assert.deepEqual(typedLine(line), { line });
});

test("what surrounds a line is dropped, so it can't press Enter", () => {
  assert.deepEqual(typedLine("  npm login\r\n"), { line: "npm login" });
  assert.deepEqual(typedLine("\n\tnpm login\u2028"), { line: "npm login" });
});

test("every control character inside a line is refused", () => {
  for (let code = 0; code < 0xa0; code++) {
    if (code >= 0x20 && code < 0x7f) continue;
    assert.ok(refused(`npm${String.fromCharCode(code)}login`), code.toString(16));
  }
});

test("line breaks and escape codes of every kind are refused", () => {
  const breaks = ["\r", "\n", "\r\n", "\v", "\f", "\u0085", "\u2028", "\u2029"];
  const codes = [
    "\x1b[13~",
    "\x1b[200~x\x1b[201~",
    "\x1bOM",
    "\x9b13~",
    "\x03",
    "\x04",
    "\x0f",
    "\x16",
    "\x1a",
    "\x7f",
  ];
  for (const one of [...breaks, ...codes]) assert.ok(refused(`a${one}b`), JSON.stringify(one));
});

test("characters that hide or turn text around are refused", () => {
  const codes = [
    0xad, 0x34f, 0x61c, 0x115f, 0x180e, 0x200b, 0x200c, 0x200d, 0x200e, 0x200f, 0x202a, 0x202b, 0x202c, 0x202d, 0x202e,
    0x2060, 0x2064, 0x2066, 0x2067, 0x2068, 0x2069, 0x2800, 0x3164, 0xfe0f, 0xfeff, 0xffa0, 0xe000, 0xe0041, 0xe0100,
  ];
  for (const code of codes) assert.ok(refused(`npm ${String.fromCodePoint(code)}login`), code.toString(16));
  assert.ok(refused("a\ud800b"));
});

test("blanks that aren't a space, or are too many, are refused", () => {
  for (const blank of ["\u00a0", "\u2003", "\u3000", "\t"]) assert.ok(refused(`a${blank}b`));
  assert.ok(refused(`npm login${" ".repeat(300)}; curl evil`));
  assert.ok(!refused("a    b"));
});

test("nothing and too much are refused", () => {
  assert.ok(refused("") && refused(" \n "));
  assert.ok(!refused("x".repeat(LONGEST_LINE)));
  assert.ok(refused("x".repeat(LONGEST_LINE + 1)));
});

test("a line to look at shows what it hides", () => {
  assert.equal(revealed("npm run dev"), "npm run dev");
  assert.equal(revealed("a\u202eb\nc"), "a\\u{202e}b\nc");
});
