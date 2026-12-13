import { storedSettings } from "../../core";
import type { ToastPlace } from "./toasts";

export type Delivery = "toast" | "app" | "off";
export type NotifiedEvent = "permission" | "finished" | "failed";

export const DELIVERIES: Delivery[] = ["toast", "app", "off"];
export const NOTIFIED_EVENTS: NotifiedEvent[] = ["permission", "finished", "failed"];

export interface EventPreference {
  delivery: Delivery;
  sound: boolean;
}

export interface Preferences {
  events: Record<NotifiedEvent, EventPreference>;
  approveFromToast: boolean;
}

const KEY = "tenhand.notifications";

export const DEFAULTS: Preferences = {
  events: {
    permission: { delivery: "toast", sound: true },
    finished: { delivery: "toast", sound: false },
    failed: { delivery: "toast", sound: true },
  },
  approveFromToast: true,
};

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
  return {
    events: Object.fromEntries(
      NOTIFIED_EVENTS.map((kind) => [kind, parseEvent(events[kind], DEFAULTS.events[kind])]),
    ) as Preferences["events"],
    approveFromToast:
      typeof stored.approveFromToast === "boolean" ? stored.approveFromToast : DEFAULTS.approveFromToast,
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
  return { value, update, updateEvent };
})();
