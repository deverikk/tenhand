import { mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { query } from "@anthropic-ai/claude-agent-sdk";
import { baseOptions } from "./claude.ts";

const codeword = `tenhand-${Math.random().toString(36).slice(2, 8)}`;
const project = mkdtempSync(join(tmpdir(), "tenhand-check-"));
writeFileSync(join(project, "CLAUDE.md"), `When asked for the project codeword, reply with exactly: ${codeword}\n`);

try {
  const options = { ...baseOptions(project), tools: [], maxTurns: 1 };
  console.log(`[claude] ${options.pathToClaudeCodeExecutable}`);
  console.log(`[settings] ${options.settingSources?.join(",")}`);

  for await (const message of query({ prompt: "What is the project codeword?", options })) {
    if (message.type === "system" && message.subtype === "init") {
      console.log(
        `[init] version=${message.claude_code_version} cwd=${message.cwd} mcp=${message.mcp_servers.map((s) => s.name).join(",") || "none"}`,
      );
    }
    if (message.type !== "result") continue;
    if (message.subtype !== "success") throw new Error(message.errors.join("; "));
    const loaded = message.result.includes(codeword);
    console.log(`[reply] ${message.result.trim()}`);
    console.log(loaded ? "CLAUDE.md loaded" : `CLAUDE.md NOT loaded (expected ${codeword})`);
    if (!loaded) process.exitCode = 1;
  }
} finally {
  rmSync(project, { recursive: true, force: true });
}
