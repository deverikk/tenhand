import { query } from "@anthropic-ai/claude-agent-sdk";

for await (const message of query({
  prompt: "say hi",
  options: { tools: [], maxTurns: 1 },
})) {
  if (message.type !== "result") continue;

  if (message.subtype === "success") {
    console.log(message.result);
  } else {
    console.error(`Claude failed (${message.subtype}):`, message.errors.join("\n"));
    process.exitCode = 1;
  }
}
