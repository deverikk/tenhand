import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { accountEnv, accountId, asAccount } from "./account.ts";
import { baseOptions } from "./claude.ts";

const work = { id: "a1", folder: "C:\\accounts\\a1", plugins: "C:\\main\\plugins" };

describe("asAccount", () => {
  it("leaves the environment alone for the account Claude Code uses by itself", () => {
    const env = { PATH: "x", CLAUDE_CONFIG_DIR: "C:\\own" };
    assert.equal(accountEnv(env), env);
    assert.equal(
      asAccount({ id: "main" }, () => accountEnv(env)),
      env,
    );
    assert.equal(accountId(), "main");
  });

  it("puts the account over what the environment says, whatever its case", () => {
    const env = asAccount(work, () => accountEnv({ PATH: "x", claude_config_dir: "C:\\project" }));
    assert.deepEqual(env, { PATH: "x", CLAUDE_CONFIG_DIR: work.folder, CLAUDE_CODE_PLUGIN_CACHE_DIR: work.plugins });
  });

  it("keeps two accounts apart while both are at work", async () => {
    const later = async () => {
      await new Promise((resolve) => setTimeout(resolve, 5));
      return accountId();
    };
    const both = [asAccount(work, later), asAccount({ id: "a2", folder: "C:\\accounts\\a2" }, later), later()];
    assert.deepEqual(await Promise.all(both), ["a1", "a2", "main"]);
  });

  it("signs in what baseOptions starts", () => {
    const before = process.env.TENHAND_CLAUDE_PATH;
    process.env.TENHAND_CLAUDE_PATH = process.execPath;
    try {
      assert.equal(asAccount(work, () => baseOptions("C:\\p")).env?.CLAUDE_CONFIG_DIR, work.folder);
    } finally {
      if (before === undefined) delete process.env.TENHAND_CLAUDE_PATH;
      else process.env.TENHAND_CLAUDE_PATH = before;
    }
  });
});
