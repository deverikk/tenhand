import type { ModelOption, SDKMessage } from "./protocol";

type Result = Extract<SDKMessage, { type: "result" }>;

export interface ModelSpend {
  model: string;
  input: number;
  output: number;
  cacheRead: number;
  cacheWrite: number;
  costUSD: number;
}

export interface SessionUsage {
  costUSD: number;
  models: ModelSpend[];
}

// Each result carries the session's running totals, including turns before a resume,
// so the newest one replaces what came before. A crashed run can report zeros: keep the larger total.
export function nextUsage(current: SessionUsage | null, result: Result): SessionUsage | null {
  if (current && result.total_cost_usd < current.costUSD) return current;
  const models = Object.entries(result.modelUsage ?? {}).map(([model, usage]) => ({
    model,
    input: usage.inputTokens,
    output: usage.outputTokens,
    cacheRead: usage.cacheReadInputTokens,
    cacheWrite: usage.cacheCreationInputTokens,
    costUSD: usage.costUSD,
  }));
  return models.length > 0 || result.total_cost_usd > 0 ? { costUSD: result.total_cost_usd, models } : current;
}

/** What the next message starts from: all that Claude read for this one, and what it wrote. */
export function tokensAfter({ message }: Extract<SDKMessage, { type: "assistant" }>): number | null {
  const usage = message.usage;
  if (!usage) return null;
  const read = usage.input_tokens + (usage.cache_read_input_tokens ?? 0) + (usage.cache_creation_input_tokens ?? 0);
  return read ? read + usage.output_tokens : null;
}

export const modelTokens = (spend: ModelSpend) => spend.input + spend.output + spend.cacheRead + spend.cacheWrite;

export const totalTokens = (usage: SessionUsage) => usage.models.reduce((sum, spend) => sum + modelTokens(spend), 0);

export function formatTokens(count: number): string {
  if (count < 1000) return String(count);
  const [value, unit] = count < 1_000_000 ? [count / 1000, "k"] : [count / 1_000_000, "M"];
  return `${value < 10 ? value.toFixed(1).replace(/\.0$/, "") : Math.round(value)}${unit}`;
}

export function formatCost(usd: number): string {
  if (usd === 0) return "$0";
  if (usd < 0.01) return "<$0.01";
  return `$${usd < 100 ? usd.toFixed(2) : Math.round(usd)}`;
}

export function modelName(models: ModelOption[], id: string): string {
  const row =
    models.find((model) => model.value === id) ??
    models.find((model) => model.resolvedModel === id && model.value !== "default");
  return row?.displayName ?? id;
}
