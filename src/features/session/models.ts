import type { SelectOption } from "../../ui/SelectMenu";
import type { ModelOption } from "./protocol";

const DEFAULT = "default";
const SAVED_KEY = "tenhand.session.models";

const isModel = (value: unknown): value is ModelOption =>
  typeof value === "object" &&
  value !== null &&
  typeof (value as ModelOption).value === "string" &&
  typeof (value as ModelOption).displayName === "string" &&
  typeof (value as ModelOption).description === "string";

export function loadSavedModels(): ModelOption[] {
  try {
    const stored: unknown = JSON.parse(localStorage.getItem(SAVED_KEY) ?? "[]");
    return Array.isArray(stored) ? stored.filter(isModel) : [];
  } catch {
    return [];
  }
}

// The sidecar lists models before it has found their default efforts, so the ones already known carry over.
export const keepDefaultEfforts = (previous: ModelOption[], next: ModelOption[]): ModelOption[] =>
  next.map((model) => {
    if (model.defaultEffort) return model;
    const known = previous.find((old) => old.value === model.value)?.defaultEffort;
    return known ? { ...model, defaultEffort: known } : model;
  });

export const saveModels = (models: ModelOption[]) => localStorage.setItem(SAVED_KEY, JSON.stringify(models));

// Aliases such as "sonnet" follow the newest version; rows naming one exact version resolve to themselves.
const isAlias = (model: ModelOption) => !model.resolvedModel || model.value !== model.resolvedModel;

export interface ModelMenuOption extends SelectOption<string> {
  // The row standing in for the default also matches a session that chose its alias outright.
  alias?: string;
  isDefault?: boolean;
}

// The default row is folded into the model it resolves to, which keeps the value "default" so Claude Code's
// own choice still applies until the user picks something else.
export function modelMenuOptions(models: ModelOption[]): ModelMenuOption[] {
  const fallback = models.find((model) => model.value === DEFAULT);
  const standIn =
    fallback &&
    models.find((model) => model.value !== DEFAULT && isAlias(model) && model.resolvedModel === fallback.resolvedModel);
  return [
    ...models
      .filter((model) => isAlias(model) && !(standIn && model.value === DEFAULT))
      .map((model) =>
        model === standIn
          ? { value: DEFAULT, alias: model.value, label: model.displayName, detail: model.description, isDefault: true }
          : { value: model.value, label: model.displayName, detail: model.description },
      ),
    ...models
      .filter((model) => !isAlias(model))
      .map((model) => ({ value: model.value, label: model.displayName, extra: true })),
  ];
}

export function modelLabel(models: ModelOption[], value: string): string {
  const row = models.find((model) => model.value === value);
  if (!row) return value;
  if (row.value !== DEFAULT) return row.displayName;
  const same = models.find(
    (model) => model.value !== DEFAULT && isAlias(model) && model.resolvedModel === row.resolvedModel,
  );
  return same?.displayName ?? row.displayName;
}

export function matchModel(models: ModelOption[], current: string | null, reported: string): string {
  const chosen = current ?? DEFAULT;
  if (chosen === reported || models.find((model) => model.value === chosen)?.resolvedModel === reported) return chosen;
  return (
    models.find((model) => model.value === reported)?.value ??
    models.find((model) => model.value !== DEFAULT && model.resolvedModel === reported)?.value ??
    reported
  );
}

/** What to call a model that isn't the default one; null when it is, or while it isn't known. */
export function unusualModel(models: ModelOption[], chosen: string | null, reported: string | null): string | null {
  const resolved = (value: string) => models.find((model) => model.value === value)?.resolvedModel ?? value;
  const model = reported ? matchModel(models, chosen, reported) : (chosen ?? DEFAULT);
  return resolved(model) === resolved(DEFAULT) ? null : modelLabel(models, model);
}
