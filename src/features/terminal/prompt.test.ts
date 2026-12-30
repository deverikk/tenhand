import type { Terminal } from "@xterm/xterm";
import { expect, it } from "vitest";
import { atPrompt, beforeCursor } from "./prompt";

it("knows the prompts of the usual shells and themes", () => {
  const prompts = [
    "PS C:\\code\\web> ",
    "C:\\code\\web>",
    "C:\\>",
    "$ ",
    "me@pc:~/code$ ",
    "root@pc:/# ",
    "(venv) $ ",
    "pc% ",
    "❯ ",
    "➜  web ",
    "~\\code \ue0b0 ",
  ];
  for (const prompt of prompts) expect(atPrompt(prompt), prompt).toBe(true);
});

it("doesn't take a question, a password or output for one", () => {
  const others = [
    "",
    "   ",
    "Password: ",
    "Enter passphrase for key 'C:\\Users\\me\\.ssh\\id': ",
    "Passphrase> ",
    "Would you like to update? [Y/n] ",
    "Press any key to continue . . . ",
    "Enter new UNIX username: ",
    "Loading 45% ",
    "Loading personal and system profiles took 900ms.",
    "Continue?> ",
  ];
  for (const other of others) expect(atPrompt(other), other).toBe(false);
});

it("reads a prompt that goes on in the next row", () => {
  const rows = ["Welcome     ", "PS C:\\long\\", "folder>     "];
  const getLine = (row: number) => ({
    isWrapped: row === 2,
    translateToString: (_trim: boolean, from = 0, to?: number) => rows[row].slice(from, to),
  });
  const active = { type: "normal", baseY: 1, cursorY: 1, cursorX: 8, getLine };
  expect(beforeCursor({ buffer: { active } } as unknown as Pick<Terminal, "buffer">)).toBe("PS C:\\long\\folder> ");
});
