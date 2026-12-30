import { stat } from "node:fs/promises";
import { homedir } from "node:os";
import { dirname, isAbsolute, parse, relative, resolve } from "node:path";
import type { Options, Query } from "@anthropic-ai/claude-agent-sdk";
import type { SessionOptions } from "./protocol.ts";

type FlagSettings = Parameters<Query["applyFlagSettings"]>[0];

const NONE: SessionOptions = { folders: [], fallbackModel: null, fastMode: false, limit: null, outputStyle: null };

const withWork = (folders: string[], workFolder?: string) => (workFolder ? [workFolder, ...folders] : folders);

/**
 * Passed as settings rather than options of their own, which Claude Code would put above any
 * change made while it runs.
 */
export const flagSettings = ({ folders, fallbackModel, fastMode, outputStyle }: SessionOptions, workFolder?: string) =>
  ({
    permissions: { additionalDirectories: withWork(folders, workFolder) },
    fallbackModel: fallbackModel ? [fallbackModel] : null,
    fastMode,
    outputStyle,
  }) satisfies FlagSettings;

/** What a session starts with, and only what differs from having no options. */
export function startOptions(options: SessionOptions = NONE, spent = 0, workFolder?: string): Partial<Options> {
  const { fallbackModel, fastMode, limit, outputStyle } = options;
  const folders = withWork(options.folders, workFolder);
  const settings: Options["settings"] = {
    ...(folders.length && { permissions: { additionalDirectories: folders } }),
    ...(fallbackModel && { fallbackModel: [fallbackModel] }),
    ...(fastMode && { fastMode }),
    ...(outputStyle && { outputStyle }),
  };
  return {
    ...(Object.keys(settings).length && { settings, settingsDelivery: "argv" as const }),
    // Claude Code counts from zero again in every run, also when it resumes a session.
    ...(limit !== null && { maxBudgetUsd: Math.max(limit - spent, 0.01) }),
  };
}

/** Tells Claude where the work is when it starts elsewhere. A system prompt option would replace what Claude Code says by itself. */
export const workOptions = (workFolder: string | undefined, { extraArgs }: Partial<Options>): Partial<Options> =>
  workFolder
    ? {
        extraArgs: {
          ...extraArgs,
          "append-system-prompt": `The code to change in this session is in ${workFolder}, not in the folder you started in. Make changes there unless the user asks for another place, and run git and the project's commands from there.`,
        },
      }
    : {};

/** On because the user asked for it here, whatever Claude Code's own setting says. */
export const suggestOptions = (suggest = false): Partial<Options> =>
  suggest ? { promptSuggestions: true, settings: { promptSuggestionEnabled: true } } : {};

/** Whether a turn that fixes a pull request runs out of its own budget before the session reaches its limit. */
export const budgetFirst = (budget: number | undefined, options: SessionOptions = NONE, spent = 0): budget is number =>
  budget !== undefined && (options.limit === null || budget < options.limit - spent);

/** Both sides may leave settings, which one would otherwise replace whole. */
export function withSettings(one: Partial<Options>, other: Partial<Options>): Partial<Options> {
  if (typeof one.settings !== "object" || typeof other.settings !== "object") return { ...one, ...other };
  return { ...one, ...other, settings: { ...one.settings, ...other.settings } };
}

// A cost reading is a question to Claude Code, so a run of short steps shares one.
const READ_EVERY_MS = 15_000;

/** Follows what a session has cost while it works, and says when that reaches its limit. */
export class Spending {
  limit: number | null;
  readonly #read: () => Promise<number | undefined>;
  readonly #onSpent: (usd: number) => void;
  readonly #onReached: () => void;
  #last = 0;
  #reading = false;
  #timer?: NodeJS.Timeout;
  #done = false;

  constructor(
    limit: number | null,
    read: () => Promise<number | undefined>,
    onSpent: (usd: number) => void,
    onReached: () => void,
  ) {
    this.limit = limit;
    this.#read = read;
    this.#onSpent = onSpent;
    this.#onReached = onReached;
  }

  change(limit: number | null) {
    this.limit = limit;
    this.#last = 0;
    this.note();
  }

  /** Claude finished a step, so the cost may have grown. */
  note() {
    if (this.limit === null || this.#done || this.#timer || this.#reading) return;
    const wait = this.#last + READ_EVERY_MS - Date.now();
    if (wait <= 0) return void this.#look();
    this.#timer = setTimeout(() => {
      this.#timer = undefined;
      void this.#look();
    }, wait);
  }

  close() {
    this.#done = true;
    clearTimeout(this.#timer);
  }

  async #look() {
    this.#reading = true;
    this.#last = Date.now();
    const usd = await this.#read().catch(() => undefined);
    this.#reading = false;
    if (usd === undefined || this.#done) return;
    this.#onSpent(usd);
    if (this.limit === null || usd < this.limit) return;
    this.close();
    this.#onReached();
  }
}

/** What the running session has cost so far, earlier runs included. */
export async function readCost(live: Query): Promise<number | undefined> {
  const usage = await live.usage_EXPERIMENTAL_MAY_CHANGE_DO_NOT_RELY_ON_THIS_API_YET?.({ skipBehaviors: true });
  return usage?.session.total_cost_usd;
}

const READERS: Record<string, string> = { Read: "file_path", Glob: "path", Grep: "path" };

const inside = (folder: string, path: string) => {
  const way = relative(folder, path);
  return way === "" || (!way.startsWith("..") && !isAbsolute(way));
};

/** The folder a reading tool needs that this session hasn't been given, when it can be given at all. */
export async function outsideFolder(
  toolName: string,
  input: Record<string, unknown>,
  given: readonly string[],
): Promise<string | undefined> {
  const path = input[READERS[toolName] ?? ""];
  if (typeof path !== "string" || !isAbsolute(path)) return;
  const target = resolve(path);
  if (given.some((folder) => inside(folder, target))) return;
  const found = await stat(target).catch(() => null);
  const folder = found?.isDirectory() ? target : dirname(target);
  return canBeGiven(folder) ? folder : undefined;
}

const canBeGiven = (folder: string) => parse(folder).root !== folder && !inside(folder, homedir());

/** Windows takes `Path` and `PATH` for the same name, and Node would keep whichever sorts first. */
export function withVariables(env: NodeJS.ProcessEnv, own: Record<string, string> = {}): NodeJS.ProcessEnv {
  const names = new Set(Object.keys(own).map((name) => name.toUpperCase()));
  const others = Object.entries(env).filter(([name]) => !names.has(name.toUpperCase()));
  return { ...Object.fromEntries(others), ...own };
}
