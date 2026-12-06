type Input = Record<string, unknown> | undefined;

const text = (value: unknown) => (typeof value === "string" ? value : "");

const relative = (path: string, cwd: string) => {
  const base = cwd.replace(/[\\/]+$/, "");
  if (!base || !path.toLowerCase().startsWith(base.toLowerCase())) return path;
  return path.slice(base.length).replace(/^[\\/]+/, "") || ".";
};

export const toolLabel = (name: string) =>
  name.startsWith("mcp__") ? name.split("__").slice(1).join(" ") : name;

export function toolSummary(name: string, input: Input, cwd: string): string {
  if (!input) return "";
  const path = text(input.file_path) || text(input.notebook_path);
  switch (name) {
    case "Read":
    case "Write":
    case "Edit":
    case "MultiEdit":
    case "NotebookEdit":
      return relative(path, cwd);
    case "Glob":
    case "Grep": {
      const where = text(input.path);
      return where ? `${text(input.pattern)} in ${relative(where, cwd)}` : text(input.pattern);
    }
    case "Bash":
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
