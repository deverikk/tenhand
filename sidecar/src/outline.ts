import type { HistoryMessage } from "./protocol.ts";
import { noticesIn, promptOf, turnStarts } from "./turns.ts";

interface Block {
  type?: unknown;
  id?: unknown;
  name?: unknown;
  input?: unknown;
  text?: unknown;
  tool_use_id?: unknown;
  is_error?: unknown;
  content?: unknown;
}

const LONGEST = 300;
const SUBAGENTS = new Set(["Agent", "Task"]);
const EDITS = new Set(["Edit", "MultiEdit", "Write"]);
/** What these were given and answered says something about the whole session. */
const WHOLE = new Set(["TodoWrite", "TaskCreate", "TaskUpdate", "ExitPlanMode"]);
const ANSWERED = new Set([...SUBAGENTS, "Write", "TaskCreate", "ExitPlanMode", "mcp__tenhand__show_artifact"]);

const blocksOf = ({ message }: HistoryMessage): Block[] => {
  const content = (message as { content?: unknown } | null)?.content;
  return Array.isArray(content) ? content.filter((block) => typeof block === "object" && block !== null) : [];
};

const textOf = (content: unknown): string =>
  typeof content === "string"
    ? content
    : Array.isArray(content)
      ? content.map((part: { text?: unknown } | null) => part?.text ?? "").join("\n")
      : "";

const short = (input: Record<string, unknown>) =>
  Object.fromEntries(
    Object.entries(input).flatMap(([key, value]) => {
      if (typeof value === "string") return [[key, value.slice(0, LONGEST)]];
      return typeof value === "object" ? [] : [[key, value]];
    }),
  );

const withContent = (entry: HistoryMessage, content: Block[]): HistoryMessage => ({
  ...entry,
  message: { role: entry.type, content },
});

const isInterrupt = ({ message }: HistoryMessage) =>
  /^\[Request interrupted/m.test(textOf((message as { content?: unknown } | null)?.content));

/**
 * The same turns with little in them: who said what, the files and tasks, and how each step ended. It is what the app
 * knows of the part of a long chat that isn't loaded.
 */
export function outlineOf(messages: HistoryMessage[]): HistoryMessage[] {
  const starts = turnStarts(messages);
  const needed = new Set<number>();
  starts.forEach((start, turn) => {
    const end = starts[turn + 1] ?? messages.length;
    const own = (index: number) => !messages[index].parent_tool_use_id;
    for (const fits of [
      (index: number) => own(index) && messages[index].type === "assistant",
      (index: number) => own(index) && (messages[index].type !== "system" || isBoundary(messages[index])),
    ]) {
      let last = end - 1;
      while (last > start && !fits(last)) last--;
      needed.add(last);
    }
  });

  const seen = new Set<string>();
  const isNew = (key: string) => !seen.has(key) && !!seen.add(key);
  const kept = new Map<unknown, string>();
  const step = (block: Block): Block[] => {
    if (block.type !== "tool_use") return [];
    const name = String(block.name);
    const input = (typeof block.input === "object" && block.input) || {};
    const { file_path, notebook_path } = input as Record<string, unknown>;
    const path = file_path ?? notebook_path;
    const firstUse = isNew(name);
    const newPath = typeof path === "string" && isNew(`path ${path}`);
    if (!firstUse && !newPath && !EDITS.has(name) && !WHOLE.has(name) && !ANSWERED.has(name)) return [];
    kept.set(block.id, name);
    const said = WHOLE.has(name)
      ? input
      : typeof path === "string"
        ? { [file_path === undefined ? "notebook_path" : "file_path"]: path }
        : short(input as Record<string, unknown>);
    return [{ type: "tool_use", id: block.id, name, input: said }];
  };
  const result = (block: Block): Block[] => {
    const name = kept.get(block.tool_use_id);
    if (block.type !== "tool_result" || !name || (!block.is_error && !ANSWERED.has(name))) return [];
    const text = textOf(block.content);
    const content = name === "ExitPlanMode" ? text : text.slice(0, LONGEST);
    return [{ type: "tool_result", tool_use_id: block.tool_use_id, is_error: block.is_error, content }];
  };

  return messages.flatMap((entry, index) => {
    if (entry.parent_tool_use_id) return [];
    if (entry.type === "system") return isBoundary(entry) ? [{ ...entry, summary: undefined }] : [];
    if (promptOf(entry) !== null || (entry.type === "user" && isInterrupt(entry))) return [entry];
    const content = blocksOf(entry).flatMap(entry.type === "assistant" ? step : result);
    return content.length || needed.has(index) ? [withContent(entry, content)] : [];
  });
}

const isBoundary = (entry: HistoryMessage) => (entry as { subtype?: unknown }).subtype === "compact_boundary";

/** Every report about a background task that ended, without what it brought back. */
export const noticesOf = (messages: HistoryMessage[]): HistoryMessage[] =>
  messages.flatMap((entry) => {
    const notes = noticesIn(entry);
    if (!notes.length) return [];
    const text = (note: string) => note.replace(/<result>[\s\S]*<\/result>/, "");
    return [
      withContent(
        entry,
        notes.map((note) => ({ type: "text", text: text(note) })),
      ),
    ];
  });
