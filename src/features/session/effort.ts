import type { SelectOption } from "../../ui/SelectMenu";
import type { EffortLevel, ModelOption } from "./protocol";

export const DEFAULT_EFFORT = "default";
export type EffortChoice = EffortLevel | typeof DEFAULT_EFFORT;

const LEVELS: Record<EffortLevel, { label: string; detail: string }> = {
  low: { label: "Low", detail: "Quick answers with little thinking" },
  medium: { label: "Medium", detail: "Balances speed and depth" },
  high: { label: "High", detail: "Thinks problems through" },
  xhigh: { label: "Extra high", detail: "Thinks longer on hard problems" },
  max: { label: "Max", detail: "Thinks as long as it needs" },
};

export function effortLevels(models: ModelOption[], model: string): EffortLevel[] {
  const row = models.find((candidate) => candidate.value === model);
  if (!row) return Object.keys(LEVELS) as EffortLevel[];
  return row.supportsEffort ? (row.supportedEffortLevels ?? []) : [];
}

export function effortMenuOptions(levels: EffortLevel[]): SelectOption<EffortChoice>[] {
  return [
    { value: DEFAULT_EFFORT, label: "Default", detail: "What Claude Code's settings or the model pick" },
    ...levels.map((level) => ({ value: level, ...LEVELS[level] })),
  ];
}

export const effortLevel = (effort: EffortChoice): EffortLevel | null => (effort === DEFAULT_EFFORT ? null : effort);

export function effortLabel(effort: EffortChoice): string {
  return effort === DEFAULT_EFFORT ? "Default effort" : `${LEVELS[effort].label} effort`;
}
