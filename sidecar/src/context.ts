import { setTimeout as delay } from "node:timers/promises";
import type {
  McpServerStatus,
  Options,
  Query,
  SDKControlGetContextUsageResponse,
} from "@anthropic-ai/claude-agent-sdk";
import { idleQuery } from "./claude.ts";
import type { ContextReading } from "./protocol.ts";

type Usage = Pick<
  SDKControlGetContextUsageResponse,
  | "categories"
  | "totalTokens"
  | "rawMaxTokens"
  | "model"
  | "memoryFiles"
  | "mcpTools"
  | "mcpInstructions"
  | "messageBreakdown"
  | "autoCompactThreshold"
  | "isAutoCompactEnabled"
>;

const CONNECT_LIMIT_MS = 10_000;
const CONNECT_CHECK_MS = 250;
// The first list comes back empty while the account's connectors are still being fetched.
const FIRST_LIST_MS = 2_500;

/** Tenhand's own tools reach Claude the way a connector's do. */
export const OWN_SERVER = "tenhand";

// Claude Code names tools after a server with every other character replaced.
export const toolPrefix = (server: string) => server.replace(/[^a-zA-Z0-9_-]/g, "_");

const sum = (counts: { tokens: number }[]) => counts.reduce((total, { tokens }) => total + tokens, 0);

export function contextReading(usage: Usage, servers: Pick<McpServerStatus, "name" | "status">[]): ContextReading {
  const used = (id: string) => sum(usage.categories.filter((row) => row.id === id && row.kind === "used"));

  const names = new Map(servers.map(({ name }) => [toolPrefix(name), name]));
  const perServer = new Map<string, number>();
  const count = (name: string, tokens: number) => perServer.set(name, (perServer.get(name) ?? 0) + tokens);
  for (const { serverName, tokens, isLoaded } of usage.mcpTools) {
    if (isLoaded !== false) count(names.get(serverName) ?? serverName, tokens);
  }
  for (const { serverName, tokens } of usage.mcpInstructions ?? []) count(serverName, tokens);
  const own = perServer.get(OWN_SERVER) ?? 0;
  perServer.delete(OWN_SERVER);

  const parts = usage.messageBreakdown;
  // Claude Code takes today's tools off the last reply's total, which leaves nothing for a short session from before
  // they grew. What was said is at least this much.
  const said =
    (parts?.toolCallTokens ?? 0) +
    (parts?.toolResultTokens ?? 0) +
    (parts?.assistantMessageTokens ?? 0) +
    (parts?.userMessageTokens ?? 0);
  const counted = used("messages");
  const messages = Math.max(counted, said);
  const replies = Math.min(messages, parts?.assistantMessageTokens ?? 0);
  const files = Math.min(messages - replies, parts?.attachmentTokens ?? 0);
  const yours = Math.min(messages - replies - files, parts?.userMessageTokens ?? 0);

  return {
    model: usage.model,
    used: usage.totalTokens + messages - counted,
    max: usage.rawMaxTokens,
    shortensAt: (usage.isAutoCompactEnabled && usage.autoCompactThreshold) || null,
    conversation: { work: messages - replies - files - yours, replies, files, messages: yours },
    connectors: [...perServer]
      .filter(([, tokens]) => tokens > 0)
      .map(([name, tokens]) => ({ name, tokens }))
      .sort((one, other) => other.tokens - one.tokens),
    builtIn: used("system_tools") + own,
    instructions: used("system_prompt") + used("skills") + used("custom_agents"),
    memory: usage.memoryFiles.map(({ path, type, tokens }) => ({ path, type, tokens })),
    servers: servers
      .filter(({ name, status }) => name !== OWN_SERVER && status !== "disabled")
      .map(({ name, status }) => ({ name, status })),
  };
}

/** Connectors join a few seconds after Claude Code starts, and only then count. */
export async function connected(query: Query) {
  const start = Date.now();
  while (true) {
    const servers = await query.mcpServerStatus();
    const waited = Date.now() - start;
    const pending = servers.length ? servers.some(({ status }) => status === "pending") : waited < FIRST_LIST_MS;
    if (!pending || waited > CONNECT_LIMIT_MS) return;
    await delay(CONNECT_CHECK_MS);
  }
}

export async function readContext(live: Query): Promise<ContextReading> {
  const [usage, servers] = await Promise.all([live.getContextUsage({ detail: "full" }), live.mcpServerStatus()]);
  return contextReading(usage, servers);
}

/** The reading tells whether it worked, so a failure to connect isn't one of its own. */
export async function reconnected(live: Pick<Query, "reconnectMcpServer">, name: string) {
  await live.reconnectMcpServer(name).catch(() => {});
}

/** Whether a connector that Claude was to use can't be reached. */
export async function hasTrouble(live: Query): Promise<boolean> {
  await connected(live);
  const servers = await live.mcpServerStatus();
  return servers.some(({ status }) => status === "failed" || status === "needs-auth");
}

/** Reads a session that isn't running. Nothing is sent to Claude and nothing is added to the transcript. */
export async function readIdleContext(cwd: string, options: Options): Promise<ContextReading> {
  const idle = idleQuery({ ...options, cwd });
  try {
    await connected(idle);
    return await readContext(idle);
  } finally {
    idle.close();
  }
}

/** Keeps connectors or hooks out of one session, whatever file they are set up in. */
export const leftOut = (connectors: string[] = [], hooks = false): Pick<Options, "settings" | "settingsDelivery"> =>
  connectors.length || hooks
    ? {
        settings: {
          ...(connectors.length && { deniedMcpServers: connectors.map((serverName) => ({ serverName })) }),
          ...(hooks && { disableAllHooks: true }),
        },
        settingsDelivery: "argv",
      }
    : {};
