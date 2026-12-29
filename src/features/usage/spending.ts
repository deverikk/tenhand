export interface Spending {
  sessionId: string;
  folder: string | null;
  day: string;
  costUsd: number;
  tokens: number;
}

export interface Amount {
  costUsd: number;
  tokens: number;
}

export interface Day extends Amount {
  day: string;
}

export interface ProjectSpending extends Amount {
  key: string;
  folder: string | null;
  sessions: number;
}

export const RANGES = [7, 30, 90] as const;
export type Range = (typeof RANGES)[number];

export function dayKey(date: Date): string {
  const two = (part: number) => String(part).padStart(2, "0");
  return `${date.getFullYear()}-${two(date.getMonth() + 1)}-${two(date.getDate())}`;
}

export function dayDate(day: string): Date {
  const [year, month, date] = day.split("-").map(Number);
  return new Date(year, month - 1, date);
}

export function daysUntil(now: number, count: number, ago = 0): string[] {
  const today = new Date(now);
  return Array.from({ length: count }, (_, index) =>
    dayKey(new Date(today.getFullYear(), today.getMonth(), today.getDate() - ago - (count - 1 - index))),
  );
}

const sum = (rows: Amount[]): Amount => ({
  costUsd: rows.reduce((total, row) => total + row.costUsd, 0),
  tokens: rows.reduce((total, row) => total + row.tokens, 0),
});

export function spendingOver(rows: Spending[], range: Range, now: number, keyOf: (folder: string | null) => string) {
  const days = daysUntil(now, range);
  const before = new Set(daysUntil(now, range, range));
  const byDay = new Map<string, Spending[]>(days.map((day) => [day, []]));
  const byProject = new Map<string, Spending[]>();
  for (const row of rows) {
    const day = byDay.get(row.day);
    if (!day) continue;
    day.push(row);
    const key = keyOf(row.folder);
    byProject.set(key, [...(byProject.get(key) ?? []), row]);
  }
  return {
    days: days.map((day): Day => ({ day, ...sum(byDay.get(day) ?? []) })),
    total: sum([...byDay.values()].flat()),
    before: sum(rows.filter(({ day }) => before.has(day))),
    projects: [...byProject]
      .map(([key, spent]): ProjectSpending => ({
        key,
        folder: spent[0].folder,
        sessions: new Set(spent.map(({ sessionId }) => sessionId)).size,
        ...sum(spent),
      }))
      .sort((a, b) => b.costUsd - a.costUsd || b.tokens - a.tokens),
  };
}

export type SpendingView = ReturnType<typeof spendingOver>;

export function changeText(now: number, before: number, range: Range): string | null {
  if (before <= 0) return null;
  const percent = Math.round(((now - before) / before) * 100);
  const than = `the ${range} days before`;
  if (Math.abs(percent) <= 1) return `About the same as ${than}`;
  return `${Math.abs(percent)}% ${percent > 0 ? "more" : "less"} than ${than}`;
}

const dollars = new Intl.NumberFormat("en-US", { style: "currency", currency: "USD" });

export const dollarsAndCents = (usd: number) => (usd > 0 && usd < 0.01 ? "<$0.01" : dollars.format(usd));

export interface AxisLabel {
  index: number;
  text: string;
}

export function axisLabels(days: string[]): AxisLabel[] {
  const last = days.length - 1;
  const labels = days.flatMap((day, index): AxisLabel[] => {
    const date = dayDate(day);
    if (days.length <= 7) return [{ index, text: date.toLocaleDateString(undefined, { weekday: "short" }) }];
    const marked = days.length <= 31 ? (last - index) % 7 === 0 : date.getDate() === 1;
    // Leaves room for "Today".
    if (!marked || last - index < days.length * 0.08) return [];
    return [{ index, text: date.toLocaleDateString(undefined, { day: "numeric", month: "short" }) }];
  });
  return [...labels.filter(({ index }) => index !== last), { index: last, text: "Today" }];
}

export function niceTop(highest: number): number {
  if (highest <= 0.1) return 0.1;
  const size = 10 ** Math.floor(Math.log10(highest));
  return ([1, 2, 5, 10].find((step) => step * size >= highest) ?? 10) * size;
}
