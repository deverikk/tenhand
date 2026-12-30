import { timeOfDay } from "../../core/clock";
import { blockedOf, blockedText } from "./blocked";
import { noteLine, ownWords, readLinked } from "./linkedText";
import type { Turn, TurnItem } from "./messages";
import { noteText, tookOverText } from "./notes";
import { canShow, pictureUrl } from "./pictures";
import { PLAN_TOOL, planOf } from "./plan";
import type { Attachment } from "./protocol";
import { ASK_USER, givenAnswers, questionsOf } from "./questions";
import { isTaskTool } from "./taskList";
import type { ToolCall } from "./ToolCard";
import { cardLabel, kindOf, toolChange, toolFields } from "./toolFacts";

export interface ExportOptions {
  steps: boolean;
  thinking: boolean;
  files: boolean;
}

export interface ExportFile {
  name: string;
  /** A data address. */
  picture?: string;
  text?: string;
}

export interface Code {
  language: string;
  text: string;
}

export type Block =
  | { kind: "you"; text: string; at?: string; note?: string; files: ExportFile[] }
  | { kind: "reply"; markdown: string }
  | { kind: "aside"; title: string; markdown: string }
  | { kind: "step"; name: string; about: string; note: string; code: Code[]; files: ExportFile[]; inside: Block[] }
  | { kind: "note"; text: string };

/** What was read of an attachment, by its path. Missing when it couldn't be. */
export type LoadedFiles = ReadonlyMap<string, Pick<ExportFile, "picture" | "text">>;

const ENDINGS = { running: "still running", failed: "failed", stopped: "stopped", done: "" };

const code = (language: string, text: string): Code[] => (text.trim() ? [{ language, text: text.trimEnd() }] : []);

function codeOf(tool: ToolCall): Code[] {
  const kind = kindOf(tool.name);
  const output = tool.output ?? "";
  if (kind === "command") {
    const command = typeof tool.input?.command === "string" ? tool.input.command : "";
    return [...code(tool.name === "PowerShell" ? "powershell" : "bash", command), ...code("text", output)];
  }
  if (kind === "edit") {
    const marks = { add: "+", remove: "-", context: " " };
    const hunks = toolChange(tool)?.hunks ?? [];
    const lines = hunks.map((hunk) => hunk.map((line) => marks[line.kind] + line.text).join("\n"));
    return [...code("diff", lines.join("\n…\n")), ...(tool.status === "failed" ? code("text", output) : [])];
  }
  // What was read is in the project, and would make up most of the file.
  if (kind === "read") return tool.status === "failed" ? code("text", output) : [];
  const fields = kind === "other" ? toolFields(tool.input).map(({ name, value }) => `${name}: ${value}`) : [];
  return [...code("text", fields.join("\n")), ...code("text", output)];
}

function answersOf(tool: ToolCall): Block {
  const questions = questionsOf(tool.input);
  const answers = givenAnswers(questions, tool.output ?? "");
  const lines = questions.map(({ question }, index) => `**${question}**\n\n${answers[index]?.text ?? "Not answered"}`);
  return { kind: "aside", title: "Claude asked", markdown: lines.join("\n\n") };
}

const dayOf = (at: number) => new Date(at).toLocaleDateString([], { day: "numeric", month: "long", year: "numeric" });

/** A session as the parts a file is made of, with only what was asked for. */
export function exportBlocks(
  turns: readonly Turn[],
  options: ExportOptions,
  loaded: LoadedFiles,
  clean: (text: string) => string,
): Block[] {
  const filesOf = (attachments: Attachment[]): ExportFile[] =>
    attachments.map(({ name, path }) => {
      const read = options.files ? loaded.get(path) : undefined;
      return {
        name: clean(name),
        ...(read?.picture && { picture: read.picture }),
        ...(read?.text && { text: clean(read.text) }),
      };
    });

  const linkedBlocks = (prompt: string): Block[] =>
    readLinked(prompt).flatMap((part): Block[] => {
      if (part.kind === "own") return [];
      if (part.kind === "notes") return part.notes.map((note) => ({ kind: "note", text: clean(noteLine(note)) }));
      return [{ kind: "aside", title: clean(`From “${part.title}”`), markdown: clean(part.text) }];
    });

  const itemBlocks = (item: TurnItem): Block[] => {
    switch (item.kind) {
      case "text":
        return [{ kind: "reply", markdown: clean(item.text) }];
      case "prompt": {
        const at = item.at === undefined ? {} : { at: timeOfDay(item.at) };
        const files = filesOf(item.attachments ?? []);
        const text = clean(ownWords(item.text));
        const own = text || files.length;
        return [
          ...linkedBlocks(item.text),
          ...(own ? [{ kind: "you" as const, text, note: "Read while Claude worked", files, ...at }] : []),
        ];
      }
      case "thinking":
        return options.thinking && item.text ? [{ kind: "aside", title: "Thinking", markdown: clean(item.text) }] : [];
      case "compacted":
        return [{ kind: "note", text: "Conversation shortened" }];
      case "tookOver":
        return item.declined
          ? [{ kind: "note", text: clean([tookOverText(item), item.why].filter(Boolean).join(". ")) }]
          : [];
      case "note": {
        if (item.tone === "detail") return [];
        return [{ kind: "note", text: clean([noteText(item), item.more].filter(Boolean).join(". ")) }];
      }
      case "hook": {
        if (!options.steps || item.result === "quiet") return [];
        const shown = code("text", clean(item.text));
        const about = `${item.when} ${item.outcome}`;
        return [{ kind: "step", name: "Hook", about, note: "", code: shown, files: [], inside: [] }];
      }
      case "tool":
        return toolBlocks(item);
    }
  };

  const toolBlocks = (tool: ToolCall): Block[] => {
    if (isTaskTool(tool.name)) return [];
    if (tool.name === PLAN_TOOL) return [{ kind: "aside", title: "Plan", markdown: clean(planOf(tool)) }];
    if (tool.name === ASK_USER) {
      const asked = answersOf(tool);
      return asked.kind === "aside" ? [{ ...asked, markdown: clean(asked.markdown) }] : [];
    }
    const pictures = options.files ? (tool.pictures ?? []).filter(canShow) : [];
    const files = pictures.map((picture) => ({ name: cardLabel(tool.name), picture: pictureUrl(picture) }));
    const blocked = blockedOf(tool);
    if (!options.steps) return files.length ? [{ kind: "you", text: "", files }].map(asPictures) : [];
    return [
      {
        kind: "step",
        name: cardLabel(tool.name),
        about: clean(tool.summary),
        note: blocked ? blockedText(blocked) : ENDINGS[tool.status],
        code: codeOf(tool).map(({ language, text }) => ({ language, text: clean(text) })),
        files,
        inside: tool.agent ? tool.agent.work.items.flatMap(itemBlocks) : [],
      },
    ];
  };
  const asPictures = ({ files }: { files: ExportFile[] }): Block => ({
    kind: "step",
    name: files[0].name,
    about: "",
    note: "",
    code: [],
    files,
    inside: [],
  });

  let day = "";
  const sentAt = (at: number) => {
    const before = day;
    day = dayOf(at);
    return day === before ? timeOfDay(at) : `${day}, ${timeOfDay(at)}`;
  };

  return turns.flatMap((turn): Block[] => {
    const prompt = ownWords(turn.prompt);
    const asked = prompt || turn.attachments.length;
    const streaming = turn.streaming.trim();
    return [
      ...linkedBlocks(turn.prompt),
      ...(asked
        ? [
            {
              kind: "you" as const,
              text: clean(prompt),
              files: filesOf(turn.attachments),
              ...(turn.sentAt !== undefined && { at: sentAt(turn.sentAt) }),
            },
          ]
        : []),
      ...turn.items.flatMap(itemBlocks),
      ...(streaming ? [{ kind: "reply" as const, markdown: clean(streaming) }] : []),
      ...(turn.status === "failed" || turn.status === "stopped"
        ? [{ kind: "note" as const, text: clean(turn.detail || (turn.status === "failed" ? "Failed" : "Stopped")) }]
        : []),
    ];
  });
}

const stepsIn = (items: readonly TurnItem[]): number =>
  items.reduce((count, item) => {
    if (item.kind !== "tool" || isTaskTool(item.name) || item.name === ASK_USER || item.name === PLAN_TOOL)
      return count;
    return count + 1 + (item.agent ? stepsIn(item.agent.work.items) : 0);
  }, 0);

export const countSteps = (turns: readonly Turn[]) => turns.reduce((count, turn) => count + stepsIn(turn.items), 0);

export const hasThinking = (turns: readonly Turn[]) =>
  turns.some((turn) => turn.items.some((item) => item.kind === "thinking" && item.text));

/** The attachments that can be put in the file: pictures and pasted text. */
export const filesToLoad = (turns: readonly Turn[]): Attachment[] => {
  const all = turns.flatMap((turn) => [
    ...turn.attachments,
    ...turn.items.flatMap((item) => (item.kind === "prompt" ? (item.attachments ?? []) : [])),
  ]);
  const wanted = all.filter(({ kind }) => kind === "image" || kind === "text");
  return [...new Map(wanted.map((file) => [file.path, file])).values()];
};

const picturesIn = (items: readonly TurnItem[]): number =>
  items.reduce((size, item) => {
    if (item.kind !== "tool") return size;
    const own = (item.pictures ?? []).filter(canShow).reduce((sum, { data }) => sum + data.length, 0);
    return size + own + (item.agent ? picturesIn(item.agent.work.items) : 0);
  }, 0);

/** Roughly how much they add to the file. */
export function filesSize(turns: readonly Turn[], loaded: LoadedFiles): number {
  let size = turns.reduce((sum, turn) => sum + picturesIn(turn.items), 0);
  for (const { picture, text } of loaded.values()) size += (picture ?? text ?? "").length;
  return size;
}
