import { activePane, toDisposable, type Feature } from "../../core";
import { applyAppearance, zoomShortcuts } from "./appearance";
import { AppearanceSection } from "./AppearanceSection";
import { GearIcon, PaletteIcon } from "./icons";
import { selectSection, SettingsPane } from "./SettingsPane";

export const settingsFeature: Feature = {
  id: "settings",
  activate(ctx) {
    ctx.track(toDisposable(applyAppearance()));
    ctx.track(toDisposable(zoomShortcuts()));

    let returnTo = "session";
    const shown = () => activePane.get() === "settings";
    const open = () => {
      if (shown()) return;
      returnTo = activePane.get();
      activePane.set("settings");
    };
    const close = () => {
      if (shown()) activePane.set(returnTo);
    };

    ctx.registerCommand({
      id: "settings.open",
      title: "Open settings",
      category: "Settings",
      run: (args?: { section?: string }) => {
        if (args?.section) selectSection(args.section);
        open();
      },
    });
    ctx.registerCommand({ id: "settings.close", title: "Close settings", category: "Settings", run: close });
    ctx.registerPane({ id: "settings", title: "Settings", component: SettingsPane, hidesSidebar: true });
    ctx.registerActivityBarItem({
      id: "settings",
      title: "Settings",
      icon: GearIcon,
      placement: "bottom",
      order: 100,
      keybinding: "Ctrl+,",
      active: shown,
      run: () => (shown() ? close() : open()),
    });
    ctx.registerSettingsSection({
      id: "appearance",
      title: "Appearance",
      description: "Changes apply instantly. Ctrl+, opens settings from anywhere.",
      icon: PaletteIcon,
      order: 20,
      keywords: ["theme", "dark", "light", "zoom", "scale", "text size", "motion", "animation", "font", "accent"],
      component: AppearanceSection,
    });
  },
};
