import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { connectorStates, filledIn, fromLog, save } from "./connectors.ts";

const log = [
  '2026-12-23T12:02:14.683Z [DEBUG] MCP server "one": Successfully connected (transport: stdio) in 76ms',
  '2026-12-23T12:02:14.789Z [ERROR] MCP server "bad" Server stderr: Error: password authentication failed',
  "    at connect (db.js:3)",
  '2026-12-23T12:02:14.790Z [ERROR] MCP server "bad" Connection failed (CONNECTION_CLOSED): Connection closed',
].join("\n");

describe("fromLog", () => {
  it("finds what the program said and how long it took", () => {
    assert.deepEqual(fromLog(log, "bad"), { said: "Error: password authentication failed" });
    assert.deepEqual(fromLog(log, "one"), { tookMs: 76 });
    assert.deepEqual(fromLog(log, "o.e"), {});
  });
});

describe("connectorStates", () => {
  it("names tools as rules do and counts what is loaded apart", () => {
    const [linear, bad, ...rest] = connectorStates(
      [
        {
          name: "claude.ai Linear",
          status: "connected",
          source: "claudeai",
          tools: [{ name: "get.issue", annotations: { readOnly: true } }],
        },
        { name: "bad", status: "failed", error: "Connection closed", source: "user" },
        { name: "tenhand", status: "connected" },
      ],
      [
        { serverName: "claude_ai_Linear", name: "a", tokens: 30, isLoaded: true },
        { serverName: "claude_ai_Linear", name: "b", tokens: 12, isLoaded: false },
      ],
      log,
    );
    assert.deepEqual(linear.tools, [{ id: "mcp__claude_ai_Linear__get_issue", name: "get.issue", readOnly: true }]);
    assert.deepEqual([linear.tokens, linear.allTokens], [30, 42]);
    assert.equal(bad.error, "Error: password authentication failed");
    assert.equal(rest.length, 0);
  });
});

describe("filledIn", () => {
  it("fills in names and leaves unknown ones", () => {
    const config = { env: { A: "${KEY}", B: "${GONE:-x}", C: "${GONE}" }, args: ["-p", "${KEY}"], timeout: 5 };
    assert.deepEqual(filledIn(config, { KEY: "k" }), {
      env: { A: "k", B: "x", C: "${GONE}" },
      args: ["-p", "k"],
      timeout: 5,
    });
  });
});

describe("save", () => {
  const steps = (fail = false) => {
    const done: string[] = [];
    return {
      done,
      add: async (_: string, { name }: { name: string }) => {
        done.push(`add ${name}`);
        if (fail) throw new Error("no");
      },
      remove: async (_: string, { name }: { name: string }) => void done.push(`remove ${name}`),
    };
  };
  const ask = (name: string) => ({
    kind: "save" as const,
    name,
    scope: "user" as const,
    config: {},
    before: { name: "a", scope: "user" as const },
  });

  it("takes the old one away only once the new one is there", async () => {
    const calls = steps();
    await save("C:\\x", ask("b"), calls);
    assert.deepEqual(calls.done, ["add b", "remove a"]);
    const refused = steps(true);
    await assert.rejects(save("C:\\x", ask("b"), refused), /no/);
    assert.deepEqual(refused.done, ["add b"]);
  });

  it("refuses a name Claude Code can't use", async () => {
    await assert.rejects(save("C:\\x", ask("--scope"), steps()), /letters/);
  });
});
