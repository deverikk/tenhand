import { tool } from "@anthropic-ai/claude-agent-sdk";
import { z } from "zod";
import { AppRequests } from "./appRequests.ts";
import { denialMessage } from "./denial.ts";
import type { PermissionReply, PermissionRequest, TerminalReply, TerminalRequest } from "./protocol.ts";

export const MOST_LINES = 200;
const READ = "mcp__tenhand__terminal_read";

/** Claude Code never asks about these: reading asks the user itself, in every permission mode. */
export const TERMINAL_TOOLS = ["mcp__tenhand__terminal_list", READ];

export const terminalRequests = new AppRequests<TerminalReply>("Tenhand didn't answer in time.", 20_000);

export type OwnAsk = Pick<PermissionRequest, "toolName" | "input" | "description" | "preview"> & { title: string };

/** The user's answer, or null when the session stopped first. */
export type AskUser = (ask: OwnAsk, signal?: AbortSignal) => Promise<PermissionReply | null>;

export const said = (text: string, isError = false) => ({ content: [{ type: "text" as const, text }], isError });
export const told = (reply: { text?: string; error?: string }) =>
  said(reply.error ?? reply.text ?? "", reply.error !== undefined);

export async function readTerminal(
  args: { terminal: string; reason?: string; lines?: number },
  askApp: (request: Pick<TerminalRequest, "terminal" | "lines" | "allowed">) => Promise<TerminalReply>,
  askUser: AskUser,
  signal?: AbortSignal,
) {
  const { terminal, reason, lines = MOST_LINES } = args;
  const reply = await askApp({ terminal, lines });
  if (!reply.ask) return told(reply);
  const answer = await askUser(
    {
      toolName: READ,
      input: { terminal: reply.ask, lines },
      title: `Claude wants to read “${reply.ask}”`,
      ...(reason && { description: reason }),
    },
    signal,
  );
  if (!answer) return said("The session stopped before the user answered.", true);
  if (answer.decision === "deny") return said(denialMessage(READ, answer.reason), true);
  return told(await askApp({ terminal, lines, allowed: answer.always ? "session" : "once" }));
}

/** Lets Claude look at the terminals the user has open. It can never type in them. */
export function terminalTools(sessionId: string, emit: (request: TerminalRequest) => void, askUser: AskUser) {
  const ask = (request: Omit<TerminalRequest, "sessionId" | "requestId">): Promise<TerminalReply> =>
    terminalRequests.ask(sessionId, (requestId) => emit({ sessionId, requestId, ...request }));
  const annotations = { openWorldHint: false, readOnlyHint: true };
  return [
    tool(
      "terminal_list",
      "List the terminals the user has open in this session, by name. These are the user's own, separate from your shell.",
      {},
      async () => told(await ask({ action: "list" })),
      { annotations },
    ),
    tool(
      "terminal_read",
      "Read the last lines of one of the user's own terminals, such as the dev server they started, to see an error or its output. The user is asked first, so only use it when you need what is there, and say why. You can't type in these terminals.",
      {
        terminal: z.string().describe("The terminal's name, as terminal_list gives it."),
        reason: z.string().describe("Why you need it, in a few plain words, such as: To see why the page doesn't load"),
        lines: z
          .number()
          .int()
          .min(1)
          .max(MOST_LINES)
          .optional()
          .describe("How many lines from the end; 200 if left out."),
      },
      (args, extra) =>
        readTerminal(
          args,
          (request) => ask({ action: "read", ...request }),
          askUser,
          (extra as { signal?: AbortSignal } | undefined)?.signal,
        ),
      { annotations },
    ),
  ];
}
