import { describe, expect, it } from "vitest";
import { runsTests } from "./testRuns";

describe("runsTests", () => {
  it.each([
    "npm test",
    "cd app && npm run test -- --run",
    "cargo test --locked 2>&1",
    "npx vitest run",
    "CI=1 pytest -q",
  ])("knows %s", (command) => expect(runsTests(command)).toBe(true));

  it.each([
    "npm test | tail -5",
    "npm test; echo done",
    "npm test || true",
    "npm test &",
    "npm run build",
    "cat test.ts",
  ])("can't tell from %s", (command) => expect(runsTests(command)).toBe(false));
});
