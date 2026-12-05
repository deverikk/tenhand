import { combineDisposables, type Disposable } from "./disposable";
import { commands, type Command } from "./commands";
import { panes, type PaneType } from "./panes";
import { events } from "./events";

export interface FeatureContext {
  readonly featureId: string;
  registerCommand(command: Command): void;
  registerPane(pane: PaneType): void;
  track(d: Disposable): void;
  readonly events: typeof events;
}

export interface Feature {
  id: string;
  activate(ctx: FeatureContext): void;
}

export function activateFeature(feature: Feature): Disposable {
  const owned: Disposable[] = [];
  const ctx: FeatureContext = {
    featureId: feature.id,
    registerCommand: (c) => void owned.push(commands.register(c)),
    registerPane: (p) => void owned.push(panes.register(p)),
    track: (d) => void owned.push(d),
    events,
  };
  try {
    feature.activate(ctx);
  } catch (err) {
    combineDisposables(owned).dispose();
    console.error(`[features] "${feature.id}" failed to activate`, err);
    return combineDisposables([]);
  }
  return combineDisposables(owned);
}
