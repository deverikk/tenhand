import { tool, type Options, type PermissionMode } from "@anthropic-ai/claude-agent-sdk";
import { z } from "zod";
import { AppRequests } from "./appRequests.ts";
import { denialMessage } from "./denial.ts";
import type { CommandReply, CommandRequest } from "./protocol.ts";
import { MOST_LINES, readTerminal, said, told, type AskUser } from "./terminals.ts";
import { LONGEST_LINE, typedLine } from "./typedLine.ts";

const START = "mcp__tenhand__command_start";

/** Claude Code never asks about these: the app asks the user itself, once for each command. */
export const COMMAND_TOOLS = [
  START,
  ...["command_list", "command_stop", "command_output", "terminal_suggest"].map((name) => `mcp__tenhand__${name}`),
];

// Longer than the app waits for an address or a prompt.
export const commandRequests = new AppRequests<CommandReply>("Tenhand didn't answer in time.", 60_000);

type Ask = Omit<CommandRequest, "sessionId" | "requestId">;
type AskApp = (request: Ask) => Promise<CommandReply>;

const PLANNING = "This session is planning, so nothing is started or stopped. Put it in the plan instead.";
// A file that keeps changing under the question isn't worth asking about forever.
const MOST_ASKS = 3;

export async function startSaved(
  { name, port }: { name: string; port?: number },
  askApp: AskApp,
  askUser: AskUser,
  signal?: AbortSignal,
) {
  let reply = await askApp({ action: "start", name, port });
  for (let asks = 0; reply.ask; asks++) {
    if (asks === MOST_ASKS) return said("The command keeps changing, so it wasn't started.", true);
    const { ask } = reply;
    const answer = await askUser(
      {
        toolName: START,
        input: { ...ask },
        title: `Claude wants to start “${ask.name}”`,
        description: ask.was ? "It changed since you allowed it" : "It came with the project's files",
      },
      signal,
    );
    if (!answer) return said("The session stopped before the user answered.", true);
    if (answer.decision === "deny") return said(denialMessage(START, answer.reason), true);
    const { command, folder } = ask;
    reply = await askApp({ action: "start", name, port, allowed: { command, folder } });
  }
  return told(reply);
}

/** Follows the mode a session is in, as Claude can change it by itself. */
export class ModeNow {
  #mode: PermissionMode;

  constructor(mode: PermissionMode = "default") {
    this.#mode = mode;
  }

  readonly now = () => this.#mode;
  readonly planning = () => this.#mode === "plan";

  note(mode: unknown) {
    if (typeof mode === "string") this.#mode = mode as PermissionMode;
  }

  /** Told right before a tool runs, so it is never a step behind. */
  readonly hooks: NonNullable<NonNullable<Options["hooks"]>["PreToolUse"]> = [
    {
      matcher: "mcp__tenhand__(command|preview)_.*",
      hooks: [
        async (input) => {
          this.note(input.permission_mode);
          return {};
        },
      ],
    },
  ];
}

const name = z.string().describe("The command's name, as command_list gives it.");

/** Lets Claude start what the user saved for the project, in terminal tabs the user sees. */
export function commandTools(
  sessionId: string,
  emit: (request: CommandRequest) => void,
  askUser: AskUser,
  planning: () => boolean,
) {
  const ask: AskApp = (request) =>
    commandRequests.ask(sessionId, (requestId) => emit({ sessionId, requestId, ...request }));
  const signalOf = (extra: unknown) => (extra as { signal?: AbortSignal } | undefined)?.signal;
  const annotations = { openWorldHint: false };
  const reads = { annotations: { ...annotations, readOnlyHint: true } };
  return [
    tool(
      "command_list",
      "List the commands saved for this project, such as its dev servers, with whether each runs in this session and at which address.",
      {},
      async () => told(await ask({ action: "list" })),
      reads,
    ),
    tool(
      "command_start",
      "Start one of the project's saved commands in a terminal tab of this session, and wait until its address answers. It keeps running after you are done, unlike what you start in the background of your own shell, so use this for servers the user should keep. One that runs already just gives its address. The user is asked the first time, and again when the command changed.",
      {
        name,
        port: z
          .number()
          .int()
          .min(1024)
          .max(65535)
          .optional()
          .describe("Only when a start said that the port is taken: the free one it named."),
      },
      (args, extra) =>
        planning() ? Promise.resolve(said(PLANNING, true)) : startSaved(args, ask, askUser, signalOf(extra)),
      { annotations },
    ),
    tool(
      "command_stop",
      "Stop a saved command that runs in this session, and close its tab.",
      { name },
      async (args) => (planning() ? said(PLANNING, true) : told(await ask({ action: "stop", ...args }))),
      { annotations },
    ),
    tool(
      "command_output",
      "Read the last lines a saved command printed in this session. The user is asked first when they started it themselves.",
      {
        name,
        lines: z
          .number()
          .int()
          .min(1)
          .max(MOST_LINES)
          .optional()
          .describe(`How many lines from the end; ${MOST_LINES} if left out.`),
      },
      (args, extra) =>
        readTerminal(
          { terminal: args.name, lines: args.lines },
          async ({ terminal, lines, allowed }) => {
            const { read, ...reply } = await ask({ action: "output", name: terminal, lines, reading: allowed });
            return { ...reply, ask: read };
          },
          askUser,
          signalOf(extra),
        ),
      reads,
    ),
    tool(
      "terminal_suggest",
      "Open a new terminal tab with a command typed in, but not run. The user reads it and presses Enter. For what they should do themselves, such as signing in. One line only.",
      {
        command: z.string().max(LONGEST_LINE).describe("The line to type in."),
        name: z.string().max(40).describe("A short name for the tab, such as: Sign in to npm"),
        reason: z.string().describe("Why the user should run it, in a few plain words."),
      },
      async ({ command, name }) => {
        const [line, title] = [typedLine(command), typedLine(name)];
        if ("problem" in line) return said(line.problem, true);
        if ("problem" in title) return said("Give the tab a short name of plain characters.", true);
        return told(await ask({ action: "suggest", name: title.line, command: line.line }));
      },
      { annotations },
    ),
  ];
}
