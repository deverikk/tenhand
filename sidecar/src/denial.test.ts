import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { denialMessage, readDenial } from "./denial.ts";

describe("denialMessage", () => {
  it("tells Claude to ask when no reason is given", () => {
    assert.match(denialMessage("Bash"), /Ask what they want instead/);
    assert.match(denialMessage("ExitPlanMode", "  "), /Ask what to change/);
  });

  it("keeps your words exactly, and reads them back", () => {
    const words = 'Use padStart: it\'s "built in".\nNo new packages.';
    assert.equal(denialMessage("Bash", words), `The user denied this and said:\n${words}`);
    for (const tool of ["Bash", "ExitPlanMode"]) {
      assert.deepEqual(readDenial(denialMessage(tool, words)), { reason: words });
      assert.deepEqual(readDenial(denialMessage(tool)), { reason: "" });
    }
  });

  it("doesn't take another failure for a denial", () => {
    assert.equal(readDenial("npm error code E404"), null);
    assert.equal(readDenial(undefined), null);
  });
});
