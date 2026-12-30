import { relativePath } from "./paths";

type Input = Record<string, unknown> | undefined;

const text = (value: unknown) => (typeof value === "string" ? value : "");

export const SHOW_ARTIFACT = "mcp__tenhand__show_artifact";

export const READ_TERMINAL = "mcp__tenhand__terminal_read";

export const START_COMMAND = "mcp__tenhand__command_start";
export const COMMAND_OUTPUT = "mcp__tenhand__command_output";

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
  mcp__tenhand__preview_open: "Open preview",
  mcp__tenhand__preview_screenshot: "Preview screenshot",
  mcp__tenhand__preview_read: "Read preview",
  mcp__tenhand__preview_click: "Click in preview",
  mcp__tenhand__preview_type: "Type in preview",
  mcp__tenhand__preview_press: "Press key in preview",
  mcp__tenhand__preview_eval: "Run in preview",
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

const fileName = (path: string) => path.split(/[\\/]/).pop() ?? "";

/** The file show_artifact put in .artifacts: the name its result reports, else the one it was asked for. */
export function shownArtifact(input: Input, output?: string): string {
  const reported = output?.match(/^Showing (.+) in the Artifacts pane\./)?.[1];
  return reported ?? (text(input?.name) || fileName(text(input?.path)));
}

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
