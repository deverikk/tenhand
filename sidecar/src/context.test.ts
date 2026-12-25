import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { contextReading, hasTrouble, leftOut, reconnected } from "./context.ts";

type Usage = Parameters<typeof contextReading>[0];

const row = (id: string, tokens: number, kind = "used") => ({ id, tokens, kind, name: id, color: "" });

const usage = (fields: Partial<Usage> = {}) =>
  ({
    model: "claude-opus-5-6",
    totalTokens: 900,
    rawMaxTokens: 2000,
    isAutoCompactEnabled: true,
    autoCompactThreshold: 1800,
    categories: [
      row("system_prompt", 100),
      row("skills", 20),
      row("system_tools", 200),
      row("mcp_tools_deferred", 5000, "deferred"),
      row("messages", 400),
      row("free_space", 1100, "free"),
    ],
    memoryFiles: [{ path: "C:\\work\\CLAUDE.md", type: "Project", tokens: 30 }],
    mcpTools: [],
    messageBreakdown: {
      toolCallTokens: 50,
      toolResultTokens: 100,
      attachmentTokens: 60,
      assistantMessageTokens: 70,
      userMessageTokens: 80,
    },
    ...fields,
  }) as unknown as Usage;

describe("contextReading", () => {
  it("splits the conversation into parts that add up to it", () => {
    const { conversation } = contextReading(usage(), []);
    assert.deepEqual(conversation, { work: 190, replies: 70, files: 60, messages: 80 });
  });

  it("counts what was said when Claude Code leaves nothing for it", () => {
    const { categories, totalTokens } = usage();
    const counted = categories.find(({ id }) => id === "messages")!.tokens;
    const old = usage({
      categories: categories.filter(({ id }) => id !== "messages"),
      totalTokens: totalTokens - counted,
    });
    const reading = contextReading(old, []);
    assert.deepEqual(reading.conversation, { work: 90, replies: 70, files: 60, messages: 80 });
    assert.equal(reading.used, totalTokens - counted + 300);
  });

  it("counts a connector's loaded tools and instructions under the name it is set up with", () => {
    const tool = { name: "search", serverName: "claude_ai_Docs", tokens: 40 };
    const reading = contextReading(
      usage({
        mcpTools: [
          { ...tool, isLoaded: true },
          { ...tool, isLoaded: false, tokens: 999 },
        ],
        mcpInstructions: [{ serverName: "claude.ai Docs", tokens: 10 }],
      }),
      [{ name: "claude.ai Docs", status: "connected" }],
    );
    assert.deepEqual(reading.connectors, [{ name: "claude.ai Docs", tokens: 50 }]);
  });

  it("counts Tenhand's own tools as built in", () => {
    const reading = contextReading(
      usage({ mcpTools: [{ name: "preview", serverName: "tenhand", tokens: 25, isLoaded: true }] }),
      [{ name: "tenhand", status: "connected" }],
    );
    assert.equal(reading.builtIn, 225);
    assert.deepEqual([reading.connectors, reading.servers], [[], []]);
  });

  it("has no mark when Claude Code doesn't shorten by itself", () => {
    assert.equal(contextReading(usage(), []).shortensAt, 1800);
    assert.equal(contextReading(usage({ isAutoCompactEnabled: false }), []).shortensAt, null);
  });
});

describe("leftOut", () => {
  it("changes nothing until one is turned off", () => {
    assert.deepEqual(leftOut(undefined), {});
    assert.deepEqual(leftOut([]), {});
    assert.deepEqual(leftOut(["Linear"]).settings, { deniedMcpServers: [{ serverName: "Linear" }] });
    assert.deepEqual(leftOut([], true).settings, { disableAllHooks: true });
  });
});

describe("a connector in trouble", () => {
  const live = (...statuses: string[]) =>
    ({ mcpServerStatus: async () => statuses.map((status, index) => ({ name: `c${index}`, status })) }) as never;

  it("is one that failed or needs a sign-in", async () => {
    assert.equal(await hasTrouble(live("connected", "failed")), true);
    assert.equal(await hasTrouble(live("needs-auth")), true);
    assert.equal(await hasTrouble(live("connected", "disabled")), false);
  });

  it("is still read when it can't connect again", async () => {
    await reconnected({ reconnectMcpServer: () => Promise.reject(new Error("no")) }, "figma");
  });
});
