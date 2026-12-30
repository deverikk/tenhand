import assert from "node:assert/strict";
import { mkdtemp, writeFile } from "node:fs/promises";
import { homedir, tmpdir } from "node:os";
import { join, parse } from "node:path";
import { afterEach, beforeEach, describe, it, mock } from "node:test";
import { leftOut } from "./context.ts";
import {
  budgetFirst,
  flagSettings,
  outsideFolder,
  Spending,
  startOptions,
  suggestOptions,
  withSettings,
  withVariables,
  workOptions,
} from "./options.ts";
import type { SessionOptions } from "./protocol.ts";

const options = (some: Partial<SessionOptions> = {}): SessionOptions => ({
  folders: [],
  fallbackModel: null,
  fastMode: false,
  limit: null,
  outputStyle: null,
  ...some,
});

describe("suggestOptions", () => {
  it("asks for suggestions only when wanted, and keeps the other settings", () => {
    assert.deepEqual(suggestOptions(), {});
    const both = withSettings({ settings: { fastMode: true } }, suggestOptions(true));
    assert.equal(both.promptSuggestions, true);
    assert.deepEqual(both.settings, { fastMode: true, promptSuggestionEnabled: true });
  });
});

describe("startOptions", () => {
  it("adds nothing to a session without options", () => {
    assert.deepEqual(startOptions(undefined), {});
    assert.deepEqual(startOptions(options()), {});
  });

  it("passes folders, the backup model and fast replies as settings", () => {
    const { settings } = startOptions(options({ folders: ["D:\\lib"], fallbackModel: "sonnet", fastMode: true }));
    assert.deepEqual(settings, {
      permissions: { additionalDirectories: ["D:\\lib"] },
      fallbackModel: ["sonnet"],
      fastMode: true,
    });
  });

  it("gives the folder to work in when the session starts elsewhere, also after a change", () => {
    const given = { permissions: { additionalDirectories: ["C:\\studio\\web", "D:\\lib"] } };
    const chosen = options({ folders: ["D:\\lib"] });
    assert.deepEqual(startOptions(chosen, 0, "C:\\studio\\web").settings, given);
    assert.deepEqual(flagSettings(chosen, "C:\\studio\\web").permissions, given.permissions);
    assert.deepEqual(startOptions(undefined, 0, "C:\\studio\\web").settings, {
      permissions: { additionalDirectories: ["C:\\studio\\web"] },
    });
  });

  it("says where the work is only when that is elsewhere, and keeps the other arguments", () => {
    const base = { extraArgs: { "thinking-display": "summarized" } };
    assert.deepEqual(workOptions(undefined, base), {});
    const { extraArgs } = workOptions("C:\\studio\\web", base);
    assert.equal(extraArgs?.["thinking-display"], "summarized");
    assert.match(extraArgs?.["append-system-prompt"] ?? "", /C:\\studio\\web/);
  });

  it("names a style only when one was chosen, and can take it back while running", () => {
    assert.deepEqual(startOptions(options({ outputStyle: "Concise" })).settings, { outputStyle: "Concise" });
    assert.equal(startOptions(options()).settings, undefined);
    assert.equal(flagSettings(options()).outputStyle, null);
  });

  it("gives a run only what is left of the limit", () => {
    assert.equal(startOptions(options({ limit: 5 }), 1.5).maxBudgetUsd, 3.5);
    assert.ok(startOptions(options({ limit: 5 }), 9).maxBudgetUsd! > 0);
  });

  it("keeps the settings that leave connectors out", () => {
    const both = withSettings(startOptions(options({ fastMode: true })), leftOut(["Linear"], true));
    assert.deepEqual(both.settings, {
      fastMode: true,
      deniedMcpServers: [{ serverName: "Linear" }],
      disableAllHooks: true,
    });
    assert.deepEqual(withSettings(startOptions(options({ fastMode: true })), leftOut()).settings, { fastMode: true });
  });
});

describe("Spending", () => {
  const settled = () => new Promise<void>((resolve) => setImmediate(resolve));
  beforeEach(() => mock.timers.enable({ apis: ["setTimeout", "Date"], now: 100_000 }));
  afterEach(() => mock.timers.reset());

  function follow(limit: number | null) {
    const seen = { cost: 1, reads: 0, spent: [] as number[], reached: 0 };
    const spending = new Spending(
      limit,
      async () => {
        seen.reads++;
        return seen.cost;
      },
      (usd) => seen.spent.push(usd),
      () => seen.reached++,
    );
    return { spending, seen };
  }

  it("asks nothing without a limit", async () => {
    const { spending, seen } = follow(null);
    spending.note();
    await settled();
    assert.equal(seen.reads, 0);
  });

  it("shares one reading between steps that follow each other", async () => {
    const { spending, seen } = follow(5);
    spending.note();
    await settled();
    spending.note();
    spending.note();
    assert.equal(seen.reads, 1);
    mock.timers.tick(15_000);
    await settled();
    assert.equal(seen.reads, 2);
  });

  it("says once that the limit is reached", async () => {
    const { spending, seen } = follow(5);
    seen.cost = 5.02;
    spending.note();
    await settled();
    spending.note();
    mock.timers.tick(60_000);
    await settled();
    assert.deepEqual(seen, { cost: 5.02, reads: 1, spent: [5.02], reached: 1 });
  });

  it("looks at once when the limit changes", async () => {
    const { spending, seen } = follow(null);
    spending.change(0.5);
    await settled();
    assert.equal(seen.reached, 1);
  });
});

describe("outsideFolder", () => {
  it("names the folder of a file the session hasn't been given", async () => {
    const root = await mkdtemp(join(tmpdir(), "tenhand-outside-"));
    const file = join(root, "a.txt");
    await writeFile(file, "a");
    assert.equal(await outsideFolder("Read", { file_path: file }, ["C:\\work"]), root);
    assert.equal(await outsideFolder("Grep", { path: root }, ["C:\\work"]), root);
    assert.equal(await outsideFolder("Read", { file_path: file }, [root]), undefined);
    assert.equal(await outsideFolder("Bash", { command: `cat ${file}` }, []), undefined);
  });

  it("never offers a whole drive or the user's own folder", async () => {
    const { root } = parse(homedir());
    assert.equal(await outsideFolder("Read", { file_path: join(root, "a.txt") }, []), undefined);
    assert.equal(await outsideFolder("Read", { file_path: join(homedir(), "a.txt") }, []), undefined);
  });
});

it("tells whether a fix or the session runs out first", () => {
  const options: SessionOptions = { folders: [], fallbackModel: null, fastMode: false, limit: 5, outputStyle: null };
  assert.equal(budgetFirst(2, options, 1), true);
  assert.equal(budgetFirst(2, options, 4), false);
  assert.equal(budgetFirst(2, undefined, 40), true);
  assert.equal(budgetFirst(undefined, options), false);
});

it("puts the project's variables over the computer's, however they are written", () => {
  const env = { Path: "C:\\bin", api_url: "old", HOME: "x" };
  assert.deepEqual(withVariables(env, { API_URL: "new" }), { Path: "C:\\bin", HOME: "x", API_URL: "new" });
  assert.deepEqual(withVariables(env), env);
});
