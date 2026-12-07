import { homedir } from "node:os";
import { query, type ModelInfo } from "@anthropic-ai/claude-agent-sdk";
import { baseOptions } from "./claude.ts";
import type { ModelOption } from "./protocol.ts";

let listing: Promise<ModelOption[]> | undefined;

// The models depend on the account, not the folder, so one idle Claude Code process answers for all sessions.
export function listModels(): Promise<ModelOption[]> {
  listing ??= fetchModels().catch((error: unknown) => {
    listing = undefined;
    throw error;
  });
  return listing;
}

async function fetchModels(): Promise<ModelOption[]> {
  const idle = query({ prompt: never(), options: { ...baseOptions(homedir()), persistSession: false } });
  try {
    return modelOptions(await idle.supportedModels());
  } finally {
    idle.close();
  }
}

async function* never(): AsyncGenerator<never> {
  await new Promise(() => {});
}

function modelOptions(models: ModelInfo[]): ModelOption[] {
  return models.map(
    ({ value, resolvedModel, displayName, description, supportsAutoMode, supportsEffort, supportedEffortLevels }) => ({
      value,
      resolvedModel,
      displayName,
      description,
      supportsAutoMode,
      supportsEffort,
      supportedEffortLevels,
    }),
  );
}
