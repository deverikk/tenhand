import { homedir } from "node:os";
import { query, type ModelInfo, type Query } from "@anthropic-ai/claude-agent-sdk";
import { baseOptions } from "./claude.ts";
import { EFFORT_LEVELS, type EffortLevel, type ModelOption } from "./protocol.ts";

interface Listing {
  models: Promise<ModelOption[]>;
  // The same list with each model's default effort, which takes several seconds longer to find out.
  withEfforts: Promise<ModelOption[]>;
}

let listing: Listing | undefined;

// The models depend on the account, not the folder, so one idle Claude Code process answers for all sessions.
export function listModels(): Listing {
  if (listing) return listing;
  const idle = query({ prompt: never(), options: { ...baseOptions(homedir()), persistSession: false } });
  const models = idle.supportedModels().then(modelOptions);
  const withEfforts = models
    .then(async (list) => {
      const copy = list.map((model) => ({ ...model }));
      await addDefaultEfforts(idle, copy);
      return copy;
    })
    .finally(() => idle.close());
  const current: Listing = { models, withEfforts };
  withEfforts.catch(() => {
    if (listing === current) listing = undefined;
  });
  return (listing = current);
}

async function* never(): AsyncGenerator<never> {
  await new Promise(() => {});
}

// Not in the SDK's typings: get_settings is the only answer that includes a model's own default effort.
type SettingsReader = { getSettings?(): Promise<{ applied?: { effort?: unknown } }> };

// Claude Code reports only the level it will apply next, so each model is switched to in turn; the user's
// effort settings for that model are already counted.
async function addDefaultEfforts(idle: Query, models: ModelOption[]) {
  const reader = idle as Query & SettingsReader;
  if (typeof reader.getSettings !== "function") return;
  for (const model of models) {
    if (!model.supportsEffort) continue;
    try {
      await idle.setModel(model.value === "default" ? undefined : model.value);
      const effort = (await reader.getSettings()).applied?.effort;
      if (isEffortLevel(effort)) model.defaultEffort = effort;
    } catch {
      // Some models refuse the switch, e.g. without usage credits; the menu then offers "Default" for them.
    }
  }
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

const isEffortLevel = (value: unknown): value is EffortLevel => EFFORT_LEVELS.includes(value as EffortLevel);
