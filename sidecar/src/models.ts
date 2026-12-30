import type { ModelInfo, Query } from "@anthropic-ai/claude-agent-sdk";
import { accountId } from "./account.ts";
import { idleQuery } from "./claude.ts";
import { EFFORT_LEVELS, type EffortLevel, type ModelOption } from "./protocol.ts";
import { installedClaude } from "./updates.ts";

const MAX_AGE_MS = 3 * 60 * 60 * 1000;

interface Listing {
  claude: string;
  since: number;
  models: Promise<ModelOption[]>;
  // The same list with each model's default effort and window, which take several seconds longer to find out.
  complete: Promise<ModelOption[]>;
}

const listings = new Map<string, Listing>();

// The models depend on the account and the installed Claude Code, not the folder, so one idle process answers for
// all sessions.
export function listModels(): Listing {
  const account = accountId();
  const known = listings.get(account);
  const claude = installedClaude();
  if (known?.claude === claude && Date.now() - known.since < MAX_AGE_MS) return known;
  const idle = idleQuery();
  const models = idle.supportedModels().then(modelOptions);
  const complete = models
    .then(async (list) => {
      const copy = list.map((model) => ({ ...model }));
      await addDetails(idle, copy);
      return copy;
    })
    .finally(() => idle.close());
  const current: Listing = { claude, since: Date.now(), models, complete };
  complete.catch(() => {
    if (listings.get(account) === current) listings.delete(account);
  });
  listings.set(account, current);
  return current;
}

/** False once a newer listing took its place. */
export const isLatest = (listing: Listing) => listings.get(accountId()) === listing;

// Not in the SDK's typings: get_settings is the only answer that includes a model's own default effort.
type SettingsReader = { getSettings?(): Promise<{ applied?: { effort?: unknown } }> };

// Claude Code reports only the level it will apply next, so each model is switched to in turn; the user's
// effort settings for that model are already counted.
async function addDetails(idle: Query, models: ModelOption[]) {
  const reader = idle as Query & SettingsReader;
  for (const model of models) {
    try {
      await idle.setModel(model.value === "default" ? undefined : model.value);
      model.contextWindow = (await idle.getContextUsage({ detail: "summary" })).rawMaxTokens;
      if (!model.supportsEffort) continue;
      const effort = (await reader.getSettings?.())?.applied?.effort;
      if (isEffortLevel(effort)) model.defaultEffort = effort;
    } catch {
      // Some models refuse the switch, e.g. without usage credits; the menu then offers "Default" for them.
    }
  }
}

function modelOptions(models: ModelInfo[]): ModelOption[] {
  return models.map(
    ({
      value,
      resolvedModel,
      displayName,
      description,
      supportsAutoMode,
      supportsEffort,
      supportedEffortLevels,
      supportsFastMode,
    }) => ({
      value,
      resolvedModel,
      displayName,
      description,
      supportsAutoMode,
      supportsEffort,
      supportedEffortLevels,
      supportsFastMode,
    }),
  );
}

const isEffortLevel = (value: unknown): value is EffortLevel => EFFORT_LEVELS.includes(value as EffortLevel);
