import type { TurnItem } from "./messages";
import { isTaskTool } from "./taskList";
import type { ToolCall } from "./ToolCard";
import { kindOf } from "./toolFacts";

const LOOKING = new Set(
  "cat cd cut dir du echo file find grep head ls nl pwd rg sort stat tail tree type uniq wc where which get-childitem get-content get-location get-command select-object select-string measure-object test-path resolve-path".split(
    " ",
  ),
);
const GIT_LOOKING = new Set(
  "blame cat-file describe diff grep log ls-files ls-tree rev-list rev-parse show status".split(" "),
);
const CHANGES = /[>`]|\$\(|\s(?:-delete|-exec(?:dir)?|-ok(?:dir)?|-fprint\w*|-o|--output)\b/;

/** True for a command that only shows something. Any doubt counts as doing something. */
export function onlyLooks(command: string): boolean {
  const quiet = command.replace(/\s\d?>\s?(?:\/dev\/null|\$null|&\d)/g, " ").replace(/"[^"$`]*"|'[^']*'/g, "x");
  if (CHANGES.test(quiet)) return false;
  const parts = quiet.split(/&&|\|\||[;|\n]/).map((part) => part.trim().split(/\s+/));
  return parts.every(([program, ...rest]) => {
    if (!program) return parts.length > 1;
    if (program === "git") {
      const at = rest[0] === "-C" ? 2 : 0;
      return GIT_LOOKING.has(rest[at]);
    }
    if (program === "sed") return rest[0] === "-n";
    return LOOKING.has(program.toLowerCase());
  });
}

function looks(item: TurnItem): item is ToolCall {
  if (item.kind !== "tool" || item.status !== "done" || item.pictures?.length) return false;
  const kind = kindOf(item.name);
  if (kind !== "command") return kind === "read" || kind === "search" || kind === "web" || kind === "page";
  const { command, run_in_background: background } = item.input ?? {};
  return typeof command === "string" && background !== true && onlyLooks(command);
}

/** Shown nowhere or only along the way, so it doesn't end a run of steps. */
const passes = (item: TurnItem) =>
  (item.kind === "thinking" && !item.live) ||
  (item.kind === "hook" && item.result === "quiet") ||
  (item.kind === "tool" && isTaskTool(item.name));

/** Two or more steps in a row that only look around, by the id of the first. */
export function lookingRuns(items: readonly TurnItem[]): Map<string, TurnItem[]> {
  const runs = new Map<string, TurnItem[]>();
  let run: TurnItem[] = [];
  let steps: ToolCall[] = [];
  let between: TurnItem[] = [];
  const close = () => {
    if (steps.length > 1) runs.set(steps[0].id, run);
    [run, steps, between] = [[], [], []];
  };
  for (const item of items) {
    if (looks(item)) {
      run.push(...between, item);
      steps.push(item);
      between = [];
    } else if (steps.length && passes(item)) between.push(item);
    else close();
  }
  close();
  return runs;
}

const times = (count: number) => (count === 1 ? "once" : count === 2 ? "twice" : `${count} times`);
const several = (count: number, one: string) => `${count} ${one}${count === 1 ? "" : "s"}`;

/** "Read 12 files, searched twice, ran 3 commands" */
export function lookingLabel(items: readonly TurnItem[]): string {
  const files = new Set<string>();
  const counts = { search: 0, web: 0, page: 0, command: 0 };
  for (const item of items) {
    if (item.kind !== "tool") continue;
    const kind = kindOf(item.name);
    if (kind === "read") files.add(String(item.input?.file_path ?? item.id));
    else if (kind in counts) counts[kind as keyof typeof counts]++;
  }
  const label = [
    files.size && `read ${several(files.size, "file")}`,
    counts.search && `searched ${times(counts.search)}`,
    counts.web && `searched the web ${times(counts.web)}`,
    counts.page && `read ${several(counts.page, "web page")}`,
    counts.command && `ran ${several(counts.command, "command")}`,
  ]
    .filter(Boolean)
    .join(", ");
  return label.charAt(0).toUpperCase() + label.slice(1);
}
