import { relativePath } from "./paths";
import type { NewSession } from "./protocol";

type Input = Record<string, unknown> | undefined;

const text = (value: unknown) => (typeof value === "string" ? value : "");

export const SHOW_ARTIFACT = "mcp__tenhand__show_artifact";

export const READ_TERMINAL = "mcp__tenhand__terminal_read";

export const START_COMMAND = "mcp__tenhand__command_start";
export const COMMAND_OUTPUT = "mcp__tenhand__command_output";
export const START_SESSIONS = "mcp__tenhand__session_start";
export const MESSAGE_SESSION = "mcp__tenhand__session_message";

const LABELS: Record<string, string> = {
  [SHOW_ARTIFACT]: "Show artifact",
  mcp__tenhand__loop_report: "Report to the loop",
  PushNotification: "Notify you",
  mcp__tenhand__terminal_list: "List terminals",
  [READ_TERMINAL]: "Read terminal",
  mcp__tenhand__command_list: "List commands",
  [START_COMMAND]: "Start",
  mcp__tenhand__command_stop: "Stop",
  [COMMAND_OUTPUT]: "Read output",
  mcp__tenhand__terminal_suggest: "Fill in a command",
  mcp__tenhand__session_list: "List sessions",
  mcp__tenhand__session_read: "Read session",
  [START_SESSIONS]: "Start sessions",
  [MESSAGE_SESSION]: "Message session",
  mcp__tenhand__preview_open: "Open preview",
  mcp__tenhand__preview_screenshot: "Preview screenshot",
  mcp__tenhand__preview_read: "Read preview",
  mcp__tenhand__preview_click: "Click in preview",
  mcp__tenhand__preview_type: "Type in preview",
  mcp__tenhand__preview_press: "Press key in preview",
  mcp__tenhand__preview_eval: "Run in preview",
  mcp__tenhand__preview_zoom: "Zoom in",
  mcp__tenhand__preview_wait: "Wait",
  mcp__tenhand__preview_problems: "Read what went wrong",
  mcp__tenhand__preview_size: "Change the size",
  mcp__tenhand__preview_scroll: "Scroll in preview",
  mcp__tenhand__preview_drag: "Drag in preview",
};

export const toolLabel = (name: string) => {
  if (LABELS[name]) return LABELS[name];
  return name.startsWith("mcp__") ? name.split("__").slice(1).join(" ") : name;
};

const SUBAGENT_TOOLS = new Set(["Task", "Agent"]);

export const isSubagentTool = (name: string) => SUBAGENT_TOOLS.has(name);

const HOUSEKEEPING = new Set([
  "ToolSearch",
  "MarkChapter",
  "mcp__ccd_turn__update_plan",
  "mcp__ccd_turn__wrap_up",
  "mcp__ccd_session__mark_chapter",
]);

/** Steps with which Claude only keeps its own order, so they say nothing about the work. */
export const isHousekeeping = (name: string) => HOUSEKEEPING.has(name);

const SIZES: Record<string, string> = { responsive: "to fit the pane", phone: "to a phone", tablet: "to a tablet" };

/** An element in the preview, by the words on it when Claude used those. */
const partOfPage = (part: Input) => text(part?.text) || text(part?.selector);

function scrolled(input: NonNullable<Input>): string {
  const part = partOfPage(input);
  if (part) return `to ${part}`;
  const { down, right } = input;
  if (typeof down === "number" && down) return down > 0 ? "down" : "up";
  return typeof right === "number" && right ? (right > 0 ? "right" : "left") : "";
}

const fileName = (path: string) => path.split(/[\\/]/).pop() ?? "";

/** The file show_artifact put in .artifacts: the name its result reports, else the one it was asked for. */
export function shownArtifact(input: Input, output?: string): string {
  const reported = output?.match(/^Showing (.+) in the Artifacts pane\./)?.[1];
  return reported ?? (text(input?.name) || fileName(text(input?.path)));
}

export const newSessions = (input: Input): NewSession[] =>
  Array.isArray(input?.sessions)
    ? input.sessions.filter((one: NewSession | null) => text(one?.title) && text(one?.prompt))
    : [];

export function toolSummary(name: string, input: Input, cwd: string): string {
  if (!input) return "";
  const path = text(input.file_path) || text(input.notebook_path);
  switch (name) {
    case SHOW_ARTIFACT:
      return shownArtifact(input);
    case "mcp__tenhand__loop_report":
      return text(input.summary);
    case READ_TERMINAL:
      return text(input.terminal);
    case START_COMMAND:
    case COMMAND_OUTPUT:
    case "mcp__tenhand__command_stop":
      return `“${text(input.name)}”`;
    case "mcp__tenhand__terminal_suggest":
      return text(input.command);
    case "mcp__tenhand__preview_zoom":
      return partOfPage(input) ? `on ${partOfPage(input)}` : "on a part of the page";
    case "mcp__tenhand__preview_wait":
      return `${input.gone === true ? "until it is gone:" : "for"} ${text(input.selector) || `“${text(input.text)}”`}`;
    case "mcp__tenhand__preview_size":
      return SIZES[text(input.size)] ?? "to a laptop";
    case "mcp__tenhand__preview_click": {
      const times = input.count === 2 ? "twice on " : input.count === 3 ? "three times on " : "";
      return `${times}${partOfPage(input)}`;
    }
    case "mcp__tenhand__preview_scroll":
      return scrolled(input);
    case "mcp__tenhand__preview_drag":
      return `${partOfPage(input.from as Input)} onto ${partOfPage(input.to as Input)}`;
    case "mcp__tenhand__session_read":
      return text(input.search) && `for “${text(input.search)}”`;
    case START_SESSIONS:
      return newSessions(input)
        .map(({ title }) => title)
        .join(", ");
    case MESSAGE_SESSION:
      return text(input.text).trim().split("\n")[0];
    case "Skill":
      return text(input.skill);
    case "Read":
    case "Write":
    case "Edit":
    case "MultiEdit":
    case "NotebookEdit":
      return relativePath(path, cwd);
    case "Glob":
    case "Grep": {
      const where = text(input.path);
      return where ? `${text(input.pattern)} in ${relativePath(where, cwd)}` : text(input.pattern);
    }
    case "Bash":
    case "PowerShell":
      return text(input.description) || text(input.command).split("\n")[0];
    case "WebFetch":
      return text(input.url);
    case "WebSearch":
      return text(input.query);
    case "Task":
    case "Agent":
      return text(input.description);
    case "TodoWrite":
      return Array.isArray(input.todos) ? `${input.todos.length} items` : "";
    default:
      return Object.values(input).find((value): value is string => typeof value === "string") ?? "";
  }
}
