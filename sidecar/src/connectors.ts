import { execFile } from "node:child_process";
import { mkdtemp, readFile, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { promisify } from "node:util";
import type { McpServerConfig, McpServerStatus, Options, Query } from "@anthropic-ai/claude-agent-sdk";
import { accountEnv } from "./account.ts";
import { baseOptions, findClaudeExecutable, idleQuery } from "./claude.ts";
import { connected, OWN_SERVER, toolPrefix, leftOut } from "./context.ts";
import type { Command, ConnectorState } from "./protocol.ts";

type Request = Extract<Command, { type: "connectors" }>;
type Ask = Request["ask"];
type Saving = Extract<Ask, { kind: "save" }>;
type Loaded = { serverName: string; name: string; tokens: number; isLoaded?: boolean }[];

const run = promisify(execFile);
const CLI_LIMIT_MS = 30_000;
const CLOSED = "Connection closed";
const ENDED = "It ended before it answered. Check that the command is right.";
const NAME = /^[A-Za-z0-9_][A-Za-z0-9_-]*$/;

const escaped = (text: string) => text.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");

/** Claude Code only says that a program closed; what the program said about it is in its log. */
export function fromLog(log: string, name: string): { said?: string; tookMs?: number } {
  const about = `MCP server "${escaped(name)}"`;
  const said = [...log.matchAll(new RegExp(`${about}:? Server stderr: ([^\\n]*(?:\\n(?!\\d{4}-)[^\\n]*)*)`, "g"))]
    .flatMap(([, text]) => text.split("\n"))
    .map((line) => line.trim())
    .filter(Boolean);
  const reason = said.findLast((line) => /error|fail|not found|denied|missing|invalid|must/i.test(line)) ?? said.at(-1);
  const took = log.match(new RegExp(`${about}: Successfully connected[^\\n]* in (\\d+)ms`))?.[1];
  return { ...(reason && { said: reason.slice(0, 300) }), ...(took && { tookMs: Number(took) }) };
}

export function connectorStates(servers: McpServerStatus[], loaded: Loaded, log: string): ConnectorState[] {
  return servers
    .filter(({ name }) => name !== OWN_SERVER)
    .map(({ name, status, error, scope, source, tools, config }) => {
      const { said, tookMs } = fromLog(log, name);
      const room = loaded.filter(({ serverName }) => toolPrefix(serverName) === toolPrefix(name));
      const sum = (rows: Loaded) => rows.reduce((total, { tokens }) => total + tokens, 0);
      return {
        name,
        status,
        ...(status === "failed" && { error: said ?? (error === CLOSED ? ENDED : error) ?? "It didn't say why." }),
        scope: source ?? scope ?? "",
        ...(config && "url" in config && { address: config.url }),
        ...(tookMs !== undefined && { tookMs }),
        tokens: sum(room.filter(({ isLoaded }) => isLoaded !== false)),
        allTokens: sum(room),
        tools: (tools ?? []).map((tool) => ({
          id: `mcp__${toolPrefix(name)}__${toolPrefix(tool.name)}`,
          name: tool.name,
          ...(tool.description && { description: tool.description }),
          ...(tool.annotations?.readOnly && { readOnly: true }),
          ...(tool.annotations?.destructive && { destructive: true }),
        })),
      };
    });
}

/** Puts in the values that `${NAME}` stands for, as Claude Code does for the connectors in its files. */
export function filledIn<T>(value: T, values: Record<string, string | undefined>): T {
  if (typeof value === "string") {
    return value.replace(/\$\{(\w+)(?::-([^}]*))?\}/g, (whole, name, other) => values[name] ?? other ?? whole) as T;
  }
  if (Array.isArray(value)) return value.map((one) => filledIn(one, values)) as T;
  if (typeof value !== "object" || value === null) return value;
  return Object.fromEntries(Object.entries(value).map(([key, one]) => [key, filledIn(one, values)])) as T;
}

async function states(options: Options, prepare?: (query: Query) => Promise<void>): Promise<ConnectorState[]> {
  const folder = await mkdtemp(join(tmpdir(), "tenhand-connectors-"));
  const file = join(folder, "log.txt");
  const { extraArgs } = baseOptions(options.cwd!);
  const idle = idleQuery({ ...options, extraArgs: { ...extraArgs, "debug-file": file } });
  try {
    await connected(idle);
    await prepare?.(idle);
    const [servers, usage] = await Promise.all([idle.mcpServerStatus(), idle.getContextUsage({ detail: "full" })]);
    return connectorStates(servers, usage.mcpTools, await readFile(file, "utf8").catch(() => ""));
  } finally {
    idle.close();
    await rm(folder, { recursive: true, force: true, maxRetries: 5, retryDelay: 200 }).catch(() => {});
  }
}

async function claude(cwd: string, args: string[]) {
  try {
    await run(findClaudeExecutable(), ["mcp", ...args], { cwd, timeout: CLI_LIMIT_MS, windowsHide: true });
  } catch (error) {
    // Its own message repeats the whole command, keys and all.
    const { stderr, stdout } = error as { stderr?: string; stdout?: string };
    throw new Error(stderr?.trim() || stdout?.trim() || "Claude Code couldn't change its connectors.");
  }
}

const remove = (cwd: string, { name, scope }: { name: string; scope: string }) =>
  claude(cwd, ["remove", "--scope", scope, "--", name]);
const add = (cwd: string, { name, scope, config }: Pick<Saving, "name" | "scope" | "config">) =>
  claude(cwd, ["add-json", "--scope", scope, "--", name, JSON.stringify(config)]);

/** One that only changes is edited in its file by the app; this is for new ones and those that move or get a new name. */
export async function save(cwd: string, { before, ...after }: Saving, steps = { add, remove }) {
  if (!NAME.test(after.name)) throw new Error("A name can only have letters, numbers, - and _.");
  await steps.add(cwd, after);
  if (before) await steps.remove(cwd, before);
}

export async function answerConnectors(request: Request): Promise<ConnectorState[]> {
  const { cwd, ask } = request;
  const env = accountEnv({ ...process.env, ...request.keys });
  const without = (others: string[]) => leftOut([...(request.withoutConnectors ?? []), ...others]);
  switch (ask.kind) {
    case "read":
      return states({ cwd, env, ...without(ask.only ? ask.others : []) });
    case "test": {
      const mcpServers = { [ask.name]: filledIn(ask.config, env) as unknown as McpServerConfig };
      return states({ cwd, settingSources: [], strictMcpConfig: true, mcpServers });
    }
    case "turn":
      return states({ cwd, env, ...without(ask.others) }, async (idle) => {
        await idle.toggleMcpServer(ask.name, ask.on);
        await connected(idle);
      });
    case "save":
      await save(cwd, ask);
      return [];
    case "remove":
      await remove(cwd, ask);
      return [];
  }
}
