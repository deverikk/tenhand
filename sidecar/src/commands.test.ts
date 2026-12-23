import assert from "node:assert/strict";
import { test } from "node:test";
import { commandOptions } from "./commands.ts";

test("keeps what the menu shows of a command", () => {
  assert.deepEqual(
    commandOptions([
      { name: "compact", description: "Free up context", argumentHint: "[what to keep]", builtin: true },
      { name: "docs:pdf", description: "Work with PDFs", argumentHint: "", aliases: ["pdf"] },
    ]),
    [
      { name: "compact", description: "Free up context", hint: "[what to keep]", aliases: [], builtin: true },
      { name: "docs:pdf", description: "Work with PDFs", hint: "", aliases: ["pdf"], builtin: false },
    ],
  );
});
