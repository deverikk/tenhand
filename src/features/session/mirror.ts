import { ownWindow, tellWindow } from "../../core/ownWindow";
import { ownWindows } from "../../core/ownWindows";

export interface Mirrored {
  store: string;
  name: string;
  args: unknown[];
}

declare module "../../core/ownWindow" {
  interface WindowMessages {
    mirror: Mirrored;
  }
}

type Change = (sessionId: string, ...args: never[]) => unknown;

const stores = new Map<string, Record<string, Change>>();

const send = (change: Mirrored, but?: string) => {
  if (ownWindow) return tellWindow("main", "mirror", change);
  for (const { sessionId, label } of ownWindows.all()) {
    if (sessionId === change.args[0] && label !== but) tellWindow(label, "mirror", change);
  }
};

/**
 * Makes the changes named here in every window that shows the session, as each window has a copy of it.
 * The first argument of each is the session's id, and all of them have to be plain data.
 */
export function mirrored<T extends object>(store: string, own: T, names: readonly (keyof T & string)[]): T {
  const raw = own as Record<string, Change>;
  stores.set(store, Object.fromEntries(names.map((name) => [name, raw[name]])));
  const copy = { ...raw };
  for (const name of names) {
    copy[name] = (...args) => {
      send({ store, name, args });
      return raw[name](...args);
    };
  }
  return copy as T;
}

/** Makes a change another window made, and passes it on to the rest. */
export function applyMirrored(change: Mirrored, from: string) {
  if (!ownWindow) send(change, from);
  stores.get(change.store)?.[change.name]?.(...(change.args as [string]));
}
