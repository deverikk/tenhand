import { describe, expect, it } from "vitest";
import {
  connectorGroups,
  connectorList,
  mainLine,
  nameProblem,
  parts,
  readPasted,
  ruleOf,
  suggestedName,
  withValues,
  type ConnectorState,
  type FoundConnector,
} from "./connectors";

const state = (name: string, about: Partial<ConnectorState> = {}): ConnectorState => ({
  name,
  status: "connected",
  scope: "user",
  tokens: 0,
  allTokens: 0,
  tools: [],
  ...about,
});
const found = (name: string, about: Partial<FoundConnector> = {}): FoundConnector => ({
  name,
  scope: "user",
  config: {},
  waiting: false,
  ...about,
});

describe("connectorList", () => {
  it("puts files and what Claude Code says together, nearest first", () => {
    const list = connectorList(
      [
        found("linear", { scope: "local" }),
        found("linear"),
        found("db", { scope: "project", waiting: true }),
        found("x"),
      ],
      [state("linear"), state("claude.ai Figma", { status: "needs-auth" }), state("pg", { status: "disabled" })],
    );
    expect(list.map(({ label, phase }) => [label, phase])).toEqual([
      ["linear", "on"],
      ["db", "waiting"],
      ["x", "skipped"],
      ["Figma", "signIn"],
      ["pg", "off"],
    ]);
    expect(list[0].kept?.scope).toBe("local");
    expect(connectorGroups(list).map(({ title, connectors }) => [title, connectors.length])).toEqual([
      ["Needs you", 2],
      ["On", 1],
      ["Off", 2],
    ]);
  });

  it("is still looking until Claude Code answers", () => {
    expect(connectorList([found("a")], null)[0].phase).toBe("looking");
    expect(connectorList([found("a")], [state("a")], { signing: "a" })[0].phase).toBe("signing");
  });
});

describe("readPasted", () => {
  const read = (text: string) => {
    const result = readPasted(text);
    return result && "pasted" in result ? result.pasted : result;
  };

  it("takes an address", () => {
    expect(read("https://mcp.sentry.dev/mcp")).toEqual({
      name: "sentry",
      config: { type: "http", url: "https://mcp.sentry.dev/mcp" },
    });
    expect(read("https://mcp.asana.com/sse")).toMatchObject({ name: "asana", config: { type: "sse" } });
    expect(read("https://mcp.a.dev and more")).toHaveProperty("problem");
  });

  it("takes a command with values in front", () => {
    expect(read('API_KEY="a b" npx -y @acme/postgres-mcp@latest --dir "C:\\my docs"')).toEqual({
      name: "postgres",
      config: {
        type: "stdio",
        command: "npx",
        args: ["-y", "@acme/postgres-mcp@latest", "--dir", "C:\\my docs"],
        env: { API_KEY: "a b" },
      },
    });
  });

  it("takes the line for Claude Code itself", () => {
    expect(
      read("claude mcp add --transport http linear https://mcp.linear.app/mcp -H 'Authorization: Bearer x'"),
    ).toEqual({
      name: "linear",
      config: { type: "http", url: "https://mcp.linear.app/mcp", headers: { Authorization: "Bearer x" } },
    });
    expect(read("claude mcp add db -e KEY=1 -- npx -y db-mcp -e")).toEqual({
      name: "db",
      config: { type: "stdio", command: "npx", args: ["-y", "db-mcp", "-e"], env: { KEY: "1" } },
    });
  });

  it("takes JSON in the shapes services give it", () => {
    const github = { command: "docker", args: ["run", "ghcr.io/github/github-mcp-server"], env: { TOKEN: "x" } };
    const expected = { name: "github", config: { ...github, type: "stdio" } };
    expect(read(JSON.stringify({ mcpServers: { github } }))).toEqual(expected);
    expect(read(JSON.stringify({ mcp: { servers: { github } } }))).toEqual(expected);
    expect(read(`"github": ${JSON.stringify(github)}`)).toEqual(expected);
    expect(read('{ "url": "https://x.test/mcp", "timeout": 5 }')).toEqual({
      name: "x",
      config: { type: "http", url: "https://x.test/mcp", timeout: 5 },
    });
    expect(read(JSON.stringify({ a: github, b: github }))).toHaveProperty("problem");
    expect(read("{ oops")).toHaveProperty("problem");
    expect(read("  ")).toBeNull();
  });
});

describe("connectors", () => {
  it("writes a command back so it reads the same", () => {
    const args = ["-p", "a b", 'say "hi"', "", "C:\\x\\", "C:\\my docs\\", "it's"];
    expect(parts(mainLine({ command: "node", args }))).toEqual(["node", ...args]);
  });

  it("names a program after what it runs", () => {
    const name = (command: string, ...args: string[]) => suggestedName({ command, args });
    expect(name("cmd", "/c", "npx", "-y", "mcp-server-time")).toBe("time");
    expect(name("C:\\tools\\blender-mcp.exe")).toBe("blender");
    expect(name("node", "server.js")).toBe("server");
  });

  it("keeps what the dialog doesn't show", () => {
    const before = { command: "a", env: { OLD: "1" }, timeout: 9000, alwaysLoad: true };
    expect(
      withValues(
        { type: "http", url: "https://x", headers: {} },
        [
          { name: "K", value: "v" },
          { name: " ", value: "" },
        ],
        before,
      ),
    ).toEqual({ type: "http", url: "https://x", headers: { K: "v" }, timeout: 9000, alwaysLoad: true });
  });

  it("keeps the kind of an address that didn't change", () => {
    const before = { type: "sse", url: "https://x/events" };
    const typed = (url: string) => withValues({ type: "http", url }, [], before).type;
    expect([typed("https://x/events"), typed("https://y/mcp")]).toEqual(["sse", "http"]);
  });

  it("follows the strictest rule, and says when it's for all of them", () => {
    const rules = { mcp__a__x: "allow", mcp__b: "ask", mcp__b__y: "allow", mcp__b__z: "deny" } as const;
    expect(ruleOf(rules, "mcp__a__x")).toEqual({ rule: "allow", wide: false });
    expect(ruleOf(rules, "mcp__a__other")).toEqual({ rule: "none", wide: false });
    expect(ruleOf(rules, "mcp__b__y")).toEqual({ rule: "ask", wide: true });
    expect(ruleOf(rules, "mcp__b__z")).toEqual({ rule: "deny", wide: false });
  });

  it("refuses names Claude Code can't use", () => {
    expect(nameProblem("my-db_2", [])).toBeNull();
    expect(nameProblem("my db", [])).not.toBeNull();
    expect(nameProblem("db", ["db"])).toMatch(/already/);
  });
});
