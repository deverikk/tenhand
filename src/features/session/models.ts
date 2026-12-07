import type { SelectOption } from "../../ui/SelectMenu";
import type { ModelOption } from "./protocol";

const DEFAULT = "default";
const SAVED_KEY = "navarch.session.models";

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

export const saveModels = (models: ModelOption[]) => localStorage.setItem(SAVED_KEY, JSON.stringify(models));

// Aliases such as "sonnet" follow the newest version; rows naming one exact version resolve to themselves.
const isAlias = (model: ModelOption) => !model.resolvedModel || model.value !== model.resolvedModel;

export function modelMenuOptions(models: ModelOption[]): SelectOption<string>[] {
  return [
    ...models
      .filter(isAlias)
      .map((model) => ({ value: model.value, label: model.displayName, detail: model.description })),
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
