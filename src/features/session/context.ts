import type { Compacted, Turn } from "./messages";
import type { ContextReading } from "./protocol";

export const SHOW_NUMBER_AT = 70;
export const NEARLY_FULL = 80;
const HEAVY_SHARE = 0.05;

export const percentOf = (used: number, max: number) =>
  max > 0 && used > 0 ? Math.min(100, Math.max(1, Math.round((used / max) * 100))) : 0;

export function tokensText(count: number): string {
  if (count < 1000) return String(Math.round(count));
  const [value, unit] = count < 999_950 ? [count / 1000, "k"] : [count / 1_000_000, "M"];
  return `${value.toFixed(1).replace(/\.0$/, "")}${unit}`;
}

export interface ContextPart {
  name: string;
  tokens: number;
  /** Set on a connector that takes a lot of room and that Claude hasn't used here. */
  unused?: boolean;
  connector?: string;
}

export interface ContextGroup extends ContextPart {
  parts: ContextPart[];
}

const total = (parts: { tokens: number }[]) => parts.reduce((sum, { tokens }) => sum + tokens, 0);

/** Claude Code names a connector's tools after it, with every other character replaced. */
export const usesConnector = (toolName: string, connector: string) =>
  toolName.startsWith(`mcp__${connector.replace(/[^a-zA-Z0-9_-]/g, "_")}__`);

export const toolNames = (turns: readonly Turn[]) =>
  new Set(turns.flatMap(({ items }) => items.flatMap((item) => (item.kind === "tool" ? [item.name] : []))));

export function contextGroups(reading: ContextReading, tools: ReadonlySet<string>): ContextGroup[] {
  const { work, replies, files, messages } = reading.conversation;
  const used = (connector: string) => [...tools].some((tool) => usesConnector(tool, connector));
  const memory = reading.memory.filter(({ type }) => type.includes("Mem"));
  const written = reading.memory.filter((file) => !memory.includes(file));
  const group = (name: string, parts: ContextPart[]): ContextGroup => ({
    name,
    tokens: total(parts),
    parts: parts.filter(({ tokens }) => tokens > 0),
  });
  return [
    group("This conversation", [
      { name: "What Claude read and ran", tokens: work },
      { name: "Claude's replies", tokens: replies },
      { name: "Pictures and files you added", tokens: files },
      { name: "Your messages", tokens: messages },
    ]),
    group("Tools and connectors", [
      ...reading.connectors.map(({ name, tokens }) => ({
        name: connectorName(name),
        connector: name,
        tokens,
        ...(tokens > reading.max * HEAVY_SHARE && !used(name) && { unused: true }),
      })),
      { name: "Built-in tools", tokens: reading.builtIn },
    ]),
    { name: "Claude's own instructions", tokens: reading.instructions, parts: [] },
    group("Your project's instructions", [
      { name: "CLAUDE.md", tokens: total(written) },
      { name: "Memory", tokens: total(memory) },
    ]),
  ];
}

export const connectorName = (name: string) => name.replace(/^claude\.ai /, "");

/** The reading as it will be with some connectors left out, and for a model with another window. */
export function adjusted(reading: ContextReading, off: readonly string[], window?: number): ContextReading {
  const gone = total(reading.connectors.filter(({ name }) => off.includes(name)));
  const max = window ?? reading.max;
  const reserve = reading.shortensAt === null ? null : reading.max - reading.shortensAt;
  return {
    ...reading,
    used: reading.used - gone,
    max,
    shortensAt: reserve === null ? null : Math.max(0, max - reserve),
    connectors: reading.connectors.filter(({ name }) => !off.includes(name)),
  };
}

/** Said about models that hold less than the one the conversation is in. */
export function modelNote(used: number, max: number, window: number | undefined): string | null {
  if (!window || window >= max) return null;
  return used > window
    ? "This conversation is too long for it"
    : `This conversation would fill ${percentOf(used, window)}%`;
}

export function roomText({ used, shortensAt, max }: Pick<ContextReading, "used" | "shortensAt" | "max">): string {
  const left = (shortensAt ?? max) - used;
  if (left <= 0) {
    return shortensAt === null
      ? "There is no room left. Shorten the conversation to go on."
      : "Claude shortens the conversation by itself with your next message.";
  }
  const room = `Room for about ${tokensText(left >= 10_000 ? Math.round(left / 1000) * 1000 : left)} more.`;
  return shortensAt === null ? room : `${room} At the mark, Claude shortens the conversation by itself.`;
}

export interface Shortened {
  times: number;
  last: Compacted;
  turnId: string;
}

export function shortenedIn(turns: readonly Turn[]): Shortened | null {
  const all = turns.flatMap(({ id, items }) =>
    items.flatMap((item) => (item.kind === "compacted" ? [{ last: item, turnId: id }] : [])),
  );
  const last = all.at(-1);
  return last ? { ...last, times: all.length } : null;
}

const HOUR = 3_600_000;

export function agoText(then: number, now: number): string {
  const elapsed = Math.max(0, now - then);
  const [count, unit] =
    elapsed < HOUR
      ? [Math.floor(elapsed / 60_000), "minute"]
      : elapsed < 24 * HOUR
        ? [Math.floor(elapsed / HOUR), "hour"]
        : [Math.floor(elapsed / (24 * HOUR)), "day"];
  return count === 0 ? "just now" : `${count} ${unit}${count === 1 ? "" : "s"} ago`;
}

export function shortenedText({ times, last }: Shortened, now: number): string {
  const when = last.at === null ? "" : agoText(last.at, now);
  if (times > 1) return `Shortened ${times} times${when && `, last ${when}`}`;
  const sizes = last.after === null ? "" : `${tokensText(last.before)} became ${tokensText(last.after)}`;
  return [when ? `Shortened ${when}` : "Shortened", sizes].filter(Boolean).join(" · ");
}
