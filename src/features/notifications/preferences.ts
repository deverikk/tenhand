import { storedSettings } from "../../core";
import { GITHUB_EVENTS, type GithubEvent } from "../github/githubEvents";
import { REMIND_AFTER } from "./reminders";
import type { ToastPlace } from "./toasts";

export type Delivery = "toast" | "app" | "off";
export type NotifiedEvent = "permission" | "finished" | "failed" | "limit";

export const DELIVERIES: Delivery[] = ["toast", "app", "off"];
export const NOTIFIED_EVENTS: NotifiedEvent[] = ["permission", "finished", "failed", "limit"];

export interface EventPreference {
  delivery: Delivery;
  sound: boolean;
}

/** On shows a toast, Silent only keeps it in the inbox. */
export type GithubMode = "on" | "silent" | "off";
export const GITHUB_MODES: GithubMode[] = ["on", "silent", "off"];

export interface GithubPreference {
  mode: GithubMode;
  sound: boolean;
}

export interface Preferences {
  events: Record<NotifiedEvent, EventPreference>;
  github: Record<GithubEvent, GithubPreference>;
  approveFromToast: boolean;
  /** Minutes until something that waits is brought up again; 0 is never. */
  remindAfter: number;
}

const KEY = "tenhand.notifications";

export const DEFAULTS: Preferences = {
  events: {
    permission: { delivery: "toast", sound: true },
    finished: { delivery: "toast", sound: false },
    failed: { delivery: "toast", sound: true },
    limit: { delivery: "app", sound: false },
  },
  github: {
    checksFailed: { mode: "on", sound: false },
    reviewRequested: { mode: "on", sound: false },
    changesRequested: { mode: "on", sound: false },
    newComment: { mode: "silent", sound: false },
    readyToMerge: { mode: "on", sound: false },
    conflict: { mode: "on", sound: false },
    claudeReviewed: { mode: "on", sound: false },
  },
  approveFromToast: true,
  remindAfter: 10,
};

function parseGithub(stored: unknown, fallback: GithubPreference): GithubPreference {
  const event = (typeof stored === "object" && stored ? stored : {}) as Partial<GithubPreference>;
  return {
    mode: GITHUB_MODES.includes(event.mode as GithubMode) ? (event.mode as GithubMode) : fallback.mode,
    sound: typeof event.sound === "boolean" ? event.sound : fallback.sound,
  };
}

function parseEvent(stored: unknown, fallback: EventPreference): EventPreference {
  const event = (typeof stored === "object" && stored ? stored : {}) as Partial<EventPreference>;
  return {
    delivery: DELIVERIES.includes(event.delivery as Delivery) ? (event.delivery as Delivery) : fallback.delivery,
    sound: typeof event.sound === "boolean" ? event.sound : fallback.sound,
  };
}

export function parsePreferences(raw: string | null): Preferences {
  let stored: Partial<Preferences> = {};
  try {
    stored = JSON.parse(raw ?? "{}") ?? {};
  } catch {
    // A damaged value falls back to the defaults.
  }
  const events = (stored.events ?? {}) as Partial<Preferences["events"]>;
  const github = (stored.github ?? {}) as Partial<Preferences["github"]>;
  return {
    events: Object.fromEntries(
      NOTIFIED_EVENTS.map((kind) => [kind, parseEvent(events[kind], DEFAULTS.events[kind])]),
    ) as Preferences["events"],
    github: Object.fromEntries(
      GITHUB_EVENTS.map((kind) => [kind, parseGithub(github[kind], DEFAULTS.github[kind])]),
    ) as Preferences["github"],
    approveFromToast:
      typeof stored.approveFromToast === "boolean" ? stored.approveFromToast : DEFAULTS.approveFromToast,
    remindAfter: REMIND_AFTER.includes(stored.remindAfter as number) ? stored.remindAfter! : DEFAULTS.remindAfter,
  };
}

// "In app" never reaches past Tenhand's window: away from it, the inbox still keeps the event.
export function deliver(place: ToastPlace, delivery: Delivery): ToastPlace {
  if (delivery === "off") return "none";
  if (delivery === "app" && place === "windows") return "none";
  return place;
}

export const preferences = (() => {
  const { value, update } = storedSettings(KEY, parsePreferences);
  const updateEvent = (kind: NotifiedEvent, patch: Partial<EventPreference>) =>
    update({ events: { ...value().events, [kind]: { ...value().events[kind], ...patch } } });
  const updateGithub = (kind: GithubEvent, patch: Partial<GithubPreference>) =>
    update({ github: { ...value().github, [kind]: { ...value().github[kind], ...patch } } });
  return { value, update, updateEvent, updateGithub };
})();
