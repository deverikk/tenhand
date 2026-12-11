import type { EffortLevel, ModelOption } from "./protocol";

export const DEFAULT_EFFORT = "default" as const;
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

export interface EffortMenuOption {
  value: EffortChoice;
  level: EffortLevel | null;
  label: string;
  detail: string;
  isDefault: boolean;
}

export const defaultEffort = (models: ModelOption[], model: string): EffortLevel | undefined =>
  models.find((candidate) => candidate.value === model)?.defaultEffort;

// The level Claude Code would apply anyway keeps the value "default", so its settings still decide later on.
// Without a known default level the menu offers "Default" as a choice of its own.
export function effortMenuOptions(levels: EffortLevel[], fallback?: EffortLevel): EffortMenuOption[] {
  const known = fallback !== undefined && levels.includes(fallback);
  return [
    ...(known
      ? []
      : [
          {
            value: DEFAULT_EFFORT,
            level: null,
            label: "Default",
            detail: "What Claude Code's settings or the model pick",
            isDefault: true,
          },
        ]),
    ...levels.map((level) => ({
      value: level === fallback ? DEFAULT_EFFORT : level,
      level,
      ...LEVELS[level],
      isDefault: level === fallback,
    })),
  ];
}

export const effortLevel = (effort: EffortChoice): EffortLevel | null => (effort === DEFAULT_EFFORT ? null : effort);

export function effortLabel(effort: EffortChoice): string {
  return effort === DEFAULT_EFFORT ? "Default effort" : `${LEVELS[effort].label} effort`;
}
