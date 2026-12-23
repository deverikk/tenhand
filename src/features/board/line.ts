import type { PlanUsage } from "../session/protocol";
import type { UsageWait } from "../session/waits";
import { limitName, resetText } from "../usage/limits";
import type { Card } from "./cards";
import type { StartChoice } from "./StartPopover";

export interface QueuedCard {
  card: Card;
  project: string;
}

/** Kept on a card in line, so it starts the way you chose. Without a choice, the defaults of that moment apply. */
export interface QueuedStart {
  choice?: StartChoice;
  /** What it waited for, when it joined the line by itself. */
  blocker?: string;
}

export function savedStart(card: Pick<Card, "startChoice">): QueuedStart {
  try {
    return (JSON.parse(card.startChoice ?? "{}") as QueuedStart | null) ?? {};
  } catch {
    return {};
  }
}

export const MOST_AT_ONCE = 10;

export interface QueueSettings {
  /** How many agents work at once; null is no limit. */
  atOnce: number | null;
  /** Off while you've paused the line. */
  starting: boolean;
}

export function parseQueueSettings(raw: string | null): QueueSettings {
  let saved: Partial<QueueSettings> = {};
  try {
    saved = (JSON.parse(raw ?? "{}") as Partial<QueueSettings> | null) ?? {};
  } catch {
    // Damaged settings fall back to the defaults.
  }
  const { atOnce, starting } = saved;
  const usable = atOnce === null || (Number.isInteger(atOnce) && atOnce! >= 1 && atOnce! <= MOST_AT_ONCE);
  return { atOnce: usable ? atOnce! : 3, starting: starting !== false };
}

export const fewer = (atOnce: number | null) => (atOnce === null ? MOST_AT_ONCE : Math.max(1, atOnce - 1));
export const more = (atOnce: number | null) => (atOnce === null || atOnce >= MOST_AT_ONCE ? null : atOnce + 1);

/** A used-up plan limit, which keeps cards from starting. */
export interface Hold {
  id: string;
  name: string;
  /** The model family it counts for; null when it counts for all. */
  family: string | null;
  until: number | null;
}

const familyOf = (id: string) => /^(?:model:|seven_day_)(\w+)/.exec(id)?.[1].toLowerCase() ?? null;

const nameOf = (id: string) => (id.startsWith("model:") ? `Weekly ${id.slice(6)} limit` : limitName(id));

/** Every limit used up now, the one that lasts longest first. */
export function holdsNow(usage: PlanUsage | null | undefined, waits: readonly UsageWait[], now: number): Hold[] {
  const found = [
    ...(usage?.limits ?? [])
      .filter((limit) => limit.percent >= 100)
      .map(({ id, resetsAt }) => ({ id, until: resetsAt ? Date.parse(resetsAt) : null })),
    ...waits.map(({ limit, until }) => ({ id: limit, until })),
  ].filter(({ until }) => until === null || until > now);
  const last = ({ until }: { until: number | null }) => until ?? Infinity;
  const longest = found.sort((a, b) => (last(a) === last(b) ? 0 : last(b) - last(a)));
  return longest
    .filter(({ id }, index) => longest.findIndex((other) => other.id === id) === index)
    .map(({ id, until }) => ({ id, name: nameOf(id), family: familyOf(id), until }));
}

export const covers = (hold: Hold, model: string) => !hold.family || model.toLowerCase().includes(hold.family);

export const hasRoom = (running: number, atOnce: number | null) => atOnce === null || running < atOnce;

export function waitText(place: number, hold: Hold | null, starting: boolean, now: number): string {
  if (!starting) return "Paused by you";
  if (hold) return hold.until ? `Not before ${resetText(hold.until, now)}` : "Not before the limit resets";
  return place === 0 ? "Starts when an agent is free" : "Starts after that";
}

const ENDINGS: Partial<Record<Intl.LDMLPluralRule, string>> = { one: "st", two: "nd", few: "rd" };
const ordinals = new Intl.PluralRules("en", { type: "ordinal" });

export const ordinal = (n: number) => `${n}${ENDINGS[ordinals.select(n)] ?? "th"}`;

const cards = (n: number) => `${n} ${n === 1 ? "card" : "cards"}`;

export function goingOnText(carryOn: number, inLine: number): string {
  const starts = `${inLine === 1 ? "starts" : "start"} when an agent is free`;
  if (!carryOn) return `${cards(inLine)} ${starts}`;
  const going = `${cards(carryOn)} ${carryOn === 1 ? "carries" : "carry"} on`;
  return inLine ? `${going}, ${inLine} more ${starts}` : going;
}
