import { query, type SDKMessage } from "@anthropic-ai/claude-agent-sdk";
import { baseOptions } from "./claude.ts";

const readOnlyTools = ["Read", "Glob", "Grep"];
const prompt = process.argv[2] ?? "Look at package.json in this folder and tell me in one sentence what this package is.";

const truncate = (value: unknown, max = 120) => {
  const text = (typeof value === "string" ? value : JSON.stringify(value)).replace(/\s+/g, " ");
  return text.length > max ? `${text.slice(0, max)}…` : text;
};

function print(message: SDKMessage) {
  switch (message.type) {
    case "system":
      if (message.subtype === "init") {
        console.log(`[init] model=${message.model} cwd=${message.cwd} tools=${message.tools.join(",")}`);
      } else {
        console.log(`[system:${message.subtype}]`);
      }
      return;

    case "assistant":
      for (const block of message.message.content) {
        if (block.type === "text") console.log(`[text] ${block.text}`);
        else if (block.type === "tool_use") console.log(`[tool_use] ${block.name} ${truncate(block.input)}`);
        else console.log(`[${block.type}]`);
      }
      return;

    case "user":
      if (typeof message.message.content === "string") return;
      for (const block of message.message.content) {
        if (block.type === "tool_result") {
          console.log(`[tool_result]${block.is_error ? " (error)" : ""} ${truncate(block.content)}`);
        }
      }
      return;

    case "result":
      if (message.subtype === "success") {
        console.log(
          `[result] ${message.num_turns} turns, ${message.duration_ms} ms, ~$${message.total_cost_usd.toFixed(4)}`,
        );
      } else {
        console.log(`[result:${message.subtype}] ${message.errors.join("; ")}`);
        process.exitCode = 1;
      }
      return;

    default:
      console.log(`[${message.type}]`);
  }
}

for await (const message of query({
  prompt,
  options: { ...baseOptions(process.cwd()), tools: readOnlyTools, allowedTools: readOnlyTools, maxTurns: 5 },
})) {
  print(message);
}
