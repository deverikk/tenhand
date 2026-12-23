import type { ConnectorAsk, ConnectorScope, ConnectorState, ConnectorTool } from "../session/protocol";
import { connectorName, tokensText } from "../session/context";

export type { ConnectorAsk, ConnectorScope, ConnectorState, ConnectorTool };

export type Config = Record<string, unknown>;

export interface FoundConnector {
  name: string;
  scope: ConnectorScope;
  config: Config;
  waiting: boolean;
}

export type Phase = "waiting" | "signIn" | "signing" | "looking" | "on" | "failed" | "off" | "skipped";

export interface Connector {
  name: string;
  label: string;
  /** The file it's kept in, when it's one that can be changed here. */
  kept: FoundConnector | null;
  state: ConnectorState | null;
  phase: Phase;
}

const PHASES: Record<ConnectorState["status"], Phase> = {
  connected: "on",
  failed: "failed",
  "needs-auth": "signIn",
  pending: "looking",
  disabled: "off",
};

/** `states` is null until Claude Code has answered. */
export function connectorList(
  found: FoundConnector[],
  states: ConnectorState[] | null,
  busy: { signing?: string; looking?: string[] } = {},
): Connector[] {
  const kept = new Map<string, FoundConnector>();
  for (const one of found) if (!kept.has(one.name)) kept.set(one.name, one);
  const names = new Set([...kept.keys(), ...(states ?? []).map(({ name }) => name)]);
  return [...names].map((name) => {
    const file = kept.get(name) ?? null;
    const state = states?.find((one) => one.name === name) ?? null;
    const phase = (): Phase => {
      if (file?.waiting) return "waiting";
      if (busy.signing === name) return "signing";
      if (!states || busy.looking?.includes(name)) return "looking";
      return state ? PHASES[state.status] : "skipped";
    };
    return { name, label: connectorName(name).replace(/^plugin:[^:]+:/, ""), kept: file, state, phase: phase() };
  });
}

const GROUPS: { title: string; phases: Phase[] }[] = [
  { title: "Needs you", phases: ["waiting", "signIn", "signing"] },
  { title: "On", phases: ["on", "looking", "failed"] },
  { title: "Off", phases: ["off", "skipped"] },
];

export function connectorGroups(list: Connector[]) {
  const sorted = [...list].sort((one, other) => one.label.localeCompare(other.label));
  return GROUPS.map(({ title, phases }) => ({
    title,
    connectors: sorted.filter(({ phase }) => phases.includes(phase)),
  })).filter(({ connectors }) => connectors.length);
}

const counted = (count: number, what: string) => `${count} ${what}${count === 1 ? "" : "s"}`;
export const toolCount = (count: number) => counted(count, "tool");

export function aboutConnector({ phase, state }: Connector, project: string): string {
  switch (phase) {
    case "waiting":
      return "Came with the project";
    case "signIn":
      return "Sign in to use it";
    case "signing":
      return "Finish in your browser";
    case "looking":
      return "Connecting";
    case "on":
      return toolCount(state?.tools.length ?? 0);
    case "failed":
      return state?.address ? "Didn't answer" : "Didn't start";
    case "off":
      return `Off in ${project}`;
    case "skipped":
      return "Claude Code skips it";
  }
}

export function connectorPlace({ kept, state, name }: Connector, project: string): string {
  if (kept) return scopeOptions(project).find(({ value }) => value === kept.scope)!.label;
  if (state?.scope === "claudeai") return "From your Claude account";
  const plugin = name.match(/^plugin:([^:]+):/)?.[1];
  return plugin ? `Comes with ${plugin}` : "Set up outside Tenhand";
}

export const scopeOptions = (project: string, open = true) =>
  [
    { value: "user" as const, label: "Every project, only you" },
    { value: "local" as const, label: `${project}, only you` },
    { value: "project" as const, label: `${project}, everyone who has it` },
  ].filter(({ value }) => open || value === "user");

const isText = (value: unknown): value is string => typeof value === "string";
const texts = (value: unknown) => (Array.isArray(value) ? value.filter(isText) : []);
const quoted = (part: string) => {
  if (part && !/[\s"']/.test(part)) return part;
  return /"|\\$/.test(part) && !part.includes("'") ? `'${part}'` : `"${part.replaceAll('"', '\\"')}"`;
};

/** Its address, or the program it starts. */
export const mainLine = (config: Config): string =>
  isText(config.url)
    ? config.url
    : [isText(config.command) ? config.command : "", ...texts(config.args)]
        .filter((p, i) => i || p)
        .map(quoted)
        .join(" ");

export const isAddress = (config: Config) => isText(config.url);

export interface Value {
  name: string;
  value: string;
}

export const valuesOf = (config: Config): Value[] => {
  const values = config[isAddress(config) ? "headers" : "env"];
  return typeof values === "object" && values !== null
    ? Object.entries(values).map(([name, value]) => ({ name, value: String(value) }))
    : [];
};

/** Splits a command the way a shell does, keeping what's in quotes together. */
export function parts(line: string): string[] {
  const found: string[] = [];
  let part: string | null = null;
  let quote = "";
  for (let i = 0; i < line.length; i++) {
    const c = line[i];
    if (c === "\\" && line[i + 1] === '"' && quote !== "'") part = (part ?? "") + line[++i];
    else if (quote) {
      if (c === quote) quote = "";
      else part += c;
    } else if (c === '"' || c === "'") {
      quote = c;
      part ??= "";
    } else if (/\s/.test(c)) {
      if (part !== null) found.push(part);
      part = null;
    } else part = (part ?? "") + c;
  }
  if (part !== null) found.push(part);
  return found;
}

export interface Pasted {
  name: string;
  config: Config;
}

export type Read = { pasted: Pasted } | { problem: string } | null;

const KINDS: Record<string, string> = { http: "http", sse: "sse", ws: "ws", "streamable-http": "http" };
const VALUE = /^([A-Za-z_]\w*)=(.*)$/s;

function addressConfig(url: string): Config {
  const type = /^wss?:/i.test(url) ? "ws" : /\/sse\/?(\?|$)/i.test(url) ? "sse" : "http";
  return { type, url };
}

const nameOf = (text: string) =>
  text
    .toLowerCase()
    .replace(/[^a-z0-9_-]+/g, "-")
    .replace(/^-+|-+$/g, "");

/** `https://mcp.sentry.dev/mcp` is sentry, `npx -y @acme/postgres-mcp` is postgres. */
export function suggestedName(config: Config): string {
  if (isText(config.url)) {
    const host = URL.canParse(config.url) ? new URL(config.url).hostname : "";
    if (/^[\d.]+$|^localhost$|^\[/.test(host)) return "local";
    const words = host.split(".").filter((word) => !["www", "mcp", "api"].includes(word));
    return nameOf(words.at(words.length > 1 ? -2 : 0) ?? "");
  }
  const args = texts(config.args);
  const runs = [String(config.command ?? ""), ...args].filter((part) => !part.startsWith("-") && !VALUE.test(part));
  const runner = /(^|[\\/])(npx|npm|uvx|uv|bunx|bun|pnpm|node|python3?|docker|cmd|deno)(\.exe|\.cmd)?$/i;
  const words = ["/c", "exec", "run", "dlx", "x", "tool"];
  const main = runs.find((part) => !runner.test(part) && !words.includes(part.toLowerCase())) ?? runs[0] ?? "";
  const last = main.split(/[\\/]/).pop()!;
  const plain = last.replace(/(.)@.*$/, "$1").replace(/\.\w+$/, "");
  return nameOf(plain.replace(/^(mcp-server|server|mcp)-|-(mcp-server|mcp|server)$/gi, "")) || nameOf(plain);
}

function fromClaudeCommand(args: string[]): Read {
  const config: Config = {};
  const values: Record<string, string> = {};
  const rest: string[] = [];
  let transport = "";
  for (let i = 0; i < args.length; i++) {
    const arg = args[i];
    if (arg === "--") {
      rest.push(...args.slice(i + 1));
      break;
    }
    // After the name and the program, everything is the program's own.
    if (rest.length > 1 && !/^https?:/.test(rest[1])) rest.push(arg);
    else if (["-t", "--transport"].includes(arg)) transport = args[++i] ?? "";
    else if (["-s", "--scope"].includes(arg)) i++;
    else if (["-e", "--env"].includes(arg)) {
      const [, name, value] = args[++i]?.match(VALUE) ?? [];
      if (name) values[name] = value;
    } else if (["-H", "--header"].includes(arg)) {
      const [name, ...value] = (args[++i] ?? "").split(":");
      if (value.length) values[name.trim()] = value.join(":").trim();
    } else if (arg.startsWith("-")) return { problem: `Tenhand doesn't know what ${arg} means there.` };
    else rest.push(arg);
  }
  const [name, main, ...others] = rest;
  if (!main) return { problem: "That command has no address or program in it." };
  const isUrl = /^(https?|wss?):\/\//i.test(main);
  if (isUrl) Object.assign(config, addressConfig(main), KINDS[transport] && { type: KINDS[transport] });
  else Object.assign(config, { type: "stdio", command: main, args: others });
  if (Object.keys(values).length) config[isUrl ? "headers" : "env"] = values;
  return { pasted: { name, config } };
}

function fromJson(text: string): Read {
  let value: unknown;
  try {
    value = JSON.parse(text.startsWith("{") ? text : `{${text}}`);
  } catch {
    return { problem: "There's a mistake in that JSON." };
  }
  const isObject = (one: unknown): one is Config => typeof one === "object" && one !== null && !Array.isArray(one);
  const looksReady = (one: unknown): one is Config => isObject(one) && (isText(one.command) || isText(one.url));
  let servers = value as Config;
  for (const key of ["mcp", "mcpServers", "servers"]) if (isObject(servers[key])) servers = servers[key];
  const ready = (name: string, config: Config): Read => {
    const type = isText(config.type) ? KINDS[config.type] : undefined;
    const fixed = isText(config.url) ? { type: type ?? addressConfig(config.url).type } : { type: "stdio" };
    return { pasted: { name: name || suggestedName(config), config: { ...config, ...fixed } } };
  };
  if (looksReady(servers)) return ready("", servers);
  const all = Object.entries(servers).filter(([, one]) => looksReady(one));
  if (all.length > 1) return { problem: `That's ${all.length} connectors. Paste one at a time.` };
  if (!all.length) return { problem: "There's no address or command in that JSON." };
  return ready(nameOf(all[0][0]), all[0][1] as Config);
}

/** Works out what was pasted: an address, a command, or a block of JSON. */
export function readPasted(text: string): Read {
  const line = text.trim();
  if (!line) return null;
  if (line.startsWith("{") || /^"[^"]+"\s*:/.test(line)) return fromJson(line);
  if (/^(https?|wss?):\/\//i.test(line)) {
    if (!URL.canParse(line) || /\s/.test(line)) return { problem: "That address isn't whole." };
    const config = addressConfig(line);
    return { pasted: { name: suggestedName(config), config } };
  }
  const words = parts(line.replace(/\s*[\\`^]\r?\n\s*/g, " "));
  if (words[0] === "claude" && words[1] === "mcp" && words[2] === "add") return fromClaudeCommand(words.slice(3));
  const env: Record<string, string> = {};
  while (VALUE.test(words[0] ?? "")) {
    const [, name, value] = words.shift()!.match(VALUE)!;
    env[name] = value;
  }
  if (!words.length) return { problem: "There's no program in that command." };
  const [command, ...args] = words;
  const config: Config = { type: "stdio", command, args, ...(Object.keys(env).length && { env }) };
  return { pasted: { name: suggestedName(config), config } };
}

const OWN = ["type", "url", "command", "args", "env", "headers"];

/** Keeps what the dialog doesn't show, such as a time limit. */
export function withValues(pasted: Config, values: Value[], before: Config = {}): Config {
  const kept = Object.fromEntries(Object.entries(before).filter(([key]) => !OWN.includes(key)));
  const named = values.filter(({ name }) => name.trim());
  const { env: _env, headers: _headers, ...rest } = pasted;
  return {
    ...kept,
    ...rest,
    // The address alone doesn't always say which kind it is.
    ...(isAddress(before) && before.url === pasted.url && isText(before.type) && { type: before.type }),
    ...(named.length && {
      [isAddress(pasted) ? "headers" : "env"]: Object.fromEntries(named.map(({ name, value }) => [name.trim(), value])),
    }),
  };
}

export const nameProblem = (name: string, taken: string[]): string | null => {
  if (!/^[A-Za-z0-9_][A-Za-z0-9_-]*$/.test(name)) return "Only letters, numbers, - and _.";
  return taken.includes(name) ? "There's already one by this name there." : null;
};

export type Rule = "allow" | "ask" | "deny";
export const RULES: { value: Rule | "none"; label: string; detail?: string }[] = [
  { value: "none", label: "As usual", detail: "What the session's mode says" },
  { value: "allow", label: "Always allow" },
  { value: "ask", label: "Ask first" },
  { value: "deny", label: "Never" },
];
export const ruleLabel = (rule: Rule | "none") => RULES.find(({ value }) => value === rule)!.label;

const STRICT: Rule[] = ["deny", "ask", "allow"];

/** `wide` is a rule for the whole connector, which one for a tool can't loosen. */
export function ruleOf(rules: Record<string, Rule>, tool: string): { rule: Rule | "none"; wide: boolean } {
  const server = tool.slice(0, tool.indexOf("__", "mcp__".length));
  const wide = [rules[server], rules[`${server}__*`]].filter(Boolean);
  const own = rules[tool];
  const rule = STRICT.find((kind) => kind === own || wide.includes(kind)) ?? "none";
  return { rule, wide: rule !== "none" && wide.includes(rule) };
}

export function toolAbout({ description, readOnly, destructive }: ConnectorTool): string {
  if (description) return description.trim().split("\n")[0];
  return destructive ? "Can change or delete things" : readOnly ? "Only reads" : "";
}

export function roomText({ tokens, allTokens }: ConnectorState): string {
  if (tokens) return `${tokensText(tokens)} tokens in every message, used or not`;
  return allTokens ? `Almost none. Its ${tokensText(allTokens)} tokens load when Claude needs them` : "None";
}
