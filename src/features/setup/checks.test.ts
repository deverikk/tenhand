import { describe, expect, it } from "vitest";
import { checksOf, firstRun, INSTALL_CLAUDE, INSTALL_GIT, parseSetup, summary, type Readiness } from "./checks";

const ready: Readiness = {
  claude: { found: "yes", version: "2.1.337" },
  signedIn: true,
  git: { found: "yes", version: "2.47.1" },
  gitBash: true,
};
const bare: Readiness = {
  claude: { found: "no", version: null },
  signedIn: null,
  git: { found: "no", version: null },
  gitBash: false,
};
const states = (found: Readiness) => checksOf(found).map((check) => check.state);
const check = (found: Readiness, id: string) => checksOf(found).find((one) => one.id === id)!;

describe("checksOf", () => {
  it("names what it found when all is well", () => {
    expect(checksOf(ready).map((one) => one.title)).toEqual([
      "Claude Code 2.1.337",
      "Signed in to Claude",
      "Git 2.47.1",
      "Git Bash",
    ]);
    expect(states(ready)).toEqual(["ok", "ok", "ok", "ok"]);
  });

  it("offers a fix only for what can be fixed now", () => {
    expect(states(bare)).toEqual(["missing", "waiting", "missing", "waiting"]);
    expect(checksOf(bare).map((one) => one.command)).toEqual([INSTALL_CLAUDE, undefined, INSTALL_GIT, undefined]);
  });

  it("tells an npm install and one that doesn't start from none at all", () => {
    expect(check({ ...ready, claude: { found: "npm", version: null } }, "claude").note).toContain("npm");
    expect(check({ ...ready, claude: { found: "broken", version: null } }, "claude").title).toContain("start");
  });

  it("asks to sign in only when Claude Code says nobody is", () => {
    expect(check({ ...ready, signedIn: false }, "account")).toMatchObject({ state: "missing", signIn: true });
    expect(check({ ...ready, signedIn: null }, "account").state).toBe("unknown");
  });

  it("calls Git Bash optional when Git is there without it", () => {
    expect(check({ ...ready, gitBash: false }, "bash").state).toBe("optional");
  });
});

describe("summary", () => {
  it("doesn't call it ready while something is missing or unsure", () => {
    expect(summary(checksOf(bare))).toContain("still needs");
    expect(summary(checksOf({ ...ready, signedIn: null }))).toBe("Nothing else is missing.");
    expect(summary(checksOf(ready))).toBe("Everything is ready.");
  });
});

describe("firstRun", () => {
  it("asks only when something needed is missing", () => {
    expect(firstRun(checksOf(bare))).toBe("ask");
    expect(firstRun(checksOf({ ...ready, signedIn: false }))).toBe("ask");
    expect(firstRun(checksOf(ready))).toBe("done");
    expect(firstRun(checksOf({ ...ready, gitBash: false }))).toBe("done");
  });

  it("looks again next time when the answer isn't certain", () => {
    expect(firstRun(checksOf({ ...ready, signedIn: null }))).toBe("later");
  });
});

describe("parseSetup", () => {
  it("survives missing and damaged values", () => {
    for (const raw of [null, "", "null", "{", '{"done":"yes"}']) {
      expect(parseSetup(raw)).toEqual({ done: false, welcomed: false });
    }
  });

  it("welcomes only people who are new", () => {
    expect(parseSetup('{"done":true}').welcomed).toBe(true);
    expect(parseSetup('{"done":true,"welcomed":false}').welcomed).toBe(false);
    expect(parseSetup('{"done":false,"welcomed":true}').welcomed).toBe(true);
  });
});
