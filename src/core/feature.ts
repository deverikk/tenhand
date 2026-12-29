import { combineDisposables, type Disposable } from "./disposable";
import { commands, type Command } from "./commands";
import { pages, type Page } from "./pages";
import { menus, type MenuEntry } from "./menus";
import { panes, type PaneType } from "./panes";
import { sidebar, type SidebarSection } from "./sidebar";
import { activityBar, type ActivityBarItem } from "./activityBar";
import { overlays, type Overlay } from "./overlays";
import { titleBar, type TitleBarItem } from "./titleBar";
import { strips, type WindowStrip } from "./strips";
import { settingsSections, type SettingsSection } from "./settings";
import { events } from "./events";

export interface FeatureContext {
  readonly featureId: string;
  registerCommand(command: Command): void;
  registerPage(page: Page): void;
  registerPane(pane: PaneType): void;
  registerSidebarSection(section: SidebarSection): void;
  registerActivityBarItem(item: ActivityBarItem): void;
  registerOverlay(overlay: Overlay): void;
  registerTitleBarItem(item: TitleBarItem): void;
  registerStrip(strip: WindowStrip): void;
  registerSettingsSection(section: SettingsSection): void;
  registerMenuItem(item: MenuEntry): void;
  track(d: Disposable): void;
  readonly events: typeof events;
}

export interface Feature {
  id: string;
  activate(ctx: FeatureContext): void;
}

/** `keeps` leaves commands out, which a window of its own then runs in the main one. */
export function activateFeature(feature: Feature, keeps: (id: string) => boolean = () => true): Disposable {
  const owned: Disposable[] = [];
  const ctx: FeatureContext = {
    featureId: feature.id,
    registerCommand: (c) => void (keeps(c.id) && owned.push(commands.register(c))),
    registerPage: (p) => void owned.push(pages.register(p)),
    registerPane: (p) => void owned.push(panes.register(p)),
    registerSidebarSection: (s) => void owned.push(sidebar.register(s)),
    registerActivityBarItem: (i) => void owned.push(activityBar.register(i)),
    registerOverlay: (o) => void owned.push(overlays.register(o)),
    registerTitleBarItem: (i) => void owned.push(titleBar.register(i)),
    registerStrip: (s) => void owned.push(strips.register(s)),
    registerSettingsSection: (s) => void owned.push(settingsSections.register(s)),
    registerMenuItem: (i) => void owned.push(menus.register(i)),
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
