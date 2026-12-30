import { activePage, toDisposable, type Feature } from "../../core";
import {
  appearance,
  applyAppearance,
  THEME_LABELS,
  THEMES,
  zoomShortcuts,
  type OwnTheme,
  type Theme,
} from "./appearance";
import { AppearanceSection } from "./AppearanceSection";
import { isOwnTheme, ownThemes } from "./ownThemes";
import { GearIcon, KeyboardIcon, PaletteIcon } from "./icons";
import { KeyboardSection } from "./KeyboardSection";
import { ResetIcon, ThemeIcon, ZoomInIcon, ZoomOutIcon } from "../../ui/commandIcons";
import { selectSection, SettingsPane } from "./SettingsPane";

export const settingsFeature: Feature = {
  id: "settings",
  activate(ctx) {
    ctx.track(toDisposable(applyAppearance()));
    ctx.track(toDisposable(zoomShortcuts()));

    let returnTo: string | null = null;
    const shown = () => activePage.get() === "settings";
    const open = () => {
      if (shown()) return;
      returnTo = activePage.get();
      activePage.set("settings");
    };
    const close = () => {
      if (shown()) activePage.set(returnTo);
    };

    ctx.registerCommand({
      id: "settings.open",
      title: "Open settings",
      category: "Settings",
      palette: true,
      icon: GearIcon,
      run: (args?: { section?: string }) => {
        if (args?.section) selectSection(args.section);
        open();
      },
    });
    ctx.registerCommand({ id: "settings.close", title: "Close settings", category: "Settings", run: close });
    const toggle = () => (shown() ? close() : open());
    ctx.registerCommand({
      id: "settings.toggle",
      title: "Open settings",
      category: "General",
      keybinding: "Ctrl+,",
      run: toggle,
    });
    ctx.registerCommand({
      id: "appearance.theme",
      title: "Change theme",
      category: "Appearance",
      palette: true,
      icon: ThemeIcon,
      options: () => [
        ...THEMES.map((theme) => ({
          label: THEME_LABELS[theme],
          current: !appearance.value().ownTheme && appearance.value().theme === theme,
          args: theme as Theme | OwnTheme,
        })),
        ...ownThemes().map((own) => ({ label: own.title, current: isOwnTheme(own), args: own.theme })),
      ],
      run: (theme: Theme | OwnTheme) =>
        appearance.update(typeof theme === "string" ? { theme, ownTheme: null } : { ownTheme: theme }),
    });
    ctx.registerCommand({
      id: "appearance.zoomIn",
      title: "Zoom in",
      category: "Appearance",
      keybinding: "Ctrl+=",
      palette: true,
      icon: ZoomInIcon,
      run: appearance.zoomIn,
    });
    ctx.registerCommand({
      id: "appearance.zoomOut",
      title: "Zoom out",
      category: "Appearance",
      keybinding: "Ctrl+-",
      palette: true,
      icon: ZoomOutIcon,
      run: appearance.zoomOut,
    });
    ctx.registerCommand({
      id: "appearance.resetZoom",
      title: "Reset zoom",
      category: "Appearance",
      palette: true,
      icon: ResetIcon,
      enabled: () => appearance.value().zoom !== 1,
      run: appearance.resetZoom,
    });
    ctx.registerPage({ id: "settings", title: "Settings", component: SettingsPane, hidesSidebar: true });
    ctx.registerActivityBarItem({
      id: "settings",
      title: "Settings",
      icon: GearIcon,
      placement: "bottom",
      order: 100,
      command: "settings.toggle",
      active: shown,
      run: toggle,
    });
    ctx.registerSettingsSection({
      id: "keyboard",
      title: "Keyboard shortcuts",
      description: "Click a shortcut to change it. Every command, with its keys, is also in the palette (Ctrl+K).",
      icon: KeyboardIcon,
      order: 30,
      keywords: ["keybinding", "keybind", "hotkey", "keys", "shortcut", "ctrl", "alt"],
      component: KeyboardSection,
    });
    ctx.registerSettingsSection({
      id: "appearance",
      title: "Appearance",
      description: "Changes apply instantly.",
      icon: PaletteIcon,
      order: 20,
      keywords: ["theme", "dark", "light", "zoom", "scale", "text size", "motion", "animation", "font", "accent"],
      component: AppearanceSection,
    });
  },
};
