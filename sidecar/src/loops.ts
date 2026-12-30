import { tool } from "@anthropic-ai/claude-agent-sdk";
import { z } from "zod";

export const REPORT_TOOL = "mcp__tenhand__loop_report";

/** For a session that a loop started. The app reads the call itself, so there is nothing to answer. */
export const reportTool = () =>
  tool(
    "loop_report",
    "Tell the loop that started you what came of this piece of work. Call it once, when you are done or can't go on.",
    {
      summary: z
        .string()
        .max(200)
        .describe("What you did, in one short line, such as: Fixed the date sorting, opened a pull request"),
      changes: z
        .array(
          z.object({
            what: z.string().max(200).describe("Such as: Closed issue 12 as a duplicate"),
            where: z.string().max(60).describe("The service or system, such as: GitHub"),
            link: z.string().max(2000).optional().describe("A web address to look at it"),
          }),
        )
        .max(50)
        .optional()
        .describe("Everything you changed outside this computer: issues, pull requests, messages, data on a server."),
      notes: z
        .string()
        .max(8000)
        .optional()
        .describe(
          "What the next session of this loop should know, which starts without this conversation. Replaces the earlier notes; leave it out to keep them.",
        ),
    },
    async () => ({ content: [{ type: "text" as const, text: "Noted." }] }),
    { annotations: { openWorldHint: false } },
  );
