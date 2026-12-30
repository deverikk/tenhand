import { foldsOf, type Detail } from "./folding";
import { handoffKey, readHandoff } from "./handoffText";
import { shownPrompt } from "./linkedText";
import type { Turn, TurnItem } from "./messages";
import { PLAN_TOOL } from "./plan";
import { ASK_USER } from "./questions";
import { plainText } from "./replyCopy";
import { isSubagent } from "./subagents";
import { isTaskTool } from "./taskList";
import type { ToolCall } from "./ToolCard";
import { cardLabel } from "./toolFacts";
import { isHousekeeping } from "./tools";

export interface Match {
  turnId: string;
  /** The part of the turn it is in, as marked with `data-block` in the page. */
  block: string;
  /** Which of the matches in that part. A step counts once. */
  nth: number;
  step: boolean;
}

export const PROMPT_BLOCK = "prompt";

/** Tools have an id; other items are known by their place, which never changes. */
export const blockOf = (item: TurnItem, index: number) => ("id" in item ? item.id : String(index));

/** Where a word is, without regard to case. */
export function placesOf(text: string, query: string): number[] {
  const wanted = query.toLowerCase();
  const lower = text.toLowerCase();
  if (!wanted || lower.length !== text.length) return [];
  const places: number[] = [];
  for (let at = lower.indexOf(wanted); at >= 0; at = lower.indexOf(wanted, at + wanted.length)) places.push(at);
  return places;
}

const isStep = (item: TurnItem): item is ToolCall =>
  item.kind === "tool" &&
  !isTaskTool(item.name) &&
  !isHousekeeping(item.name) &&
  !isSubagent(item) &&
  item.name !== PLAN_TOOL &&
  item.name !== ASK_USER;

const stepText = ({ name, summary, input, output }: ToolCall) =>
  [cardLabel(name), summary, input?.command, input?.file_path, input?.pattern, output].filter(Boolean).join("\n");

/** Reading Markdown for each letter typed would be slow in a long chat. */
export function createSearch() {
  const read = new Map<string, string>();
  const plain = (markdown: string) => {
    let text = read.get(markdown);
    if (text === undefined) read.set(markdown, (text = plainText(markdown, false)));
    return text;
  };
  return (turns: readonly Turn[], query: string, steps: boolean): Match[] => {
    if (!query.trim()) return [];
    const matches: Match[] = [];
    const add = (turnId: string, block: string, text: string) =>
      placesOf(text, query).forEach((_, nth) => matches.push({ turnId, block, nth, step: false }));
    for (const turn of turns) {
      add(turn.id, PROMPT_BLOCK, readHandoff(turn.prompt)?.body ?? shownPrompt(turn.prompt));
      turn.items.forEach((item, index) => {
        const block = blockOf(item, index);
        if (item.kind === "text") add(turn.id, block, plain(item.text));
        else if (item.kind === "prompt") add(turn.id, block, shownPrompt(item.text));
        else if (steps && isStep(item) && placesOf(stepText(item), query).length) {
          matches.push({ turnId: turn.id, block, nth: 0, step: true });
        }
      });
    }
    return matches;
  };
}

export const sameMatch = (a: Match | undefined, b: Match | undefined) =>
  !!a && !!b && a.turnId === b.turnId && a.block === b.block && a.nth === b.nth;

/** What has to be open for a part of a turn to be on screen. */
export function foldsAround(turn: Turn, block: string, detail: Detail): string[] {
  if (block === PROMPT_BLOCK) return readHandoff(turn.prompt) ? [handoffKey(turn.id)] : [];
  const item = turn.items.find((one, index) => blockOf(one, index) === block);
  if (!item) return [];
  const own = "id" in item ? [block] : [];
  const fold = foldsOf(turn.items, detail).find(({ items }) => items.includes(item));
  return fold ? [foldKey(turn.id, fold.id), ...own] : own;
}

/** Folds are only told apart within their turn, and all turns share one memory of what is open. */
export const foldKey = (turnId: string, foldId: string) => `${turnId}/${foldId}`;
