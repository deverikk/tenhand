import { toDisposable, type Feature, type PickRequest } from "../../core";
import { CommandPalette, palette } from "./CommandPalette";
import { PaletteSearch } from "./PaletteSearch";

const isOpenKey = (e: KeyboardEvent) =>
  e.ctrlKey && !e.altKey && !e.shiftKey && !e.metaKey && (e.key === "k" || e.key === "K");

export const paletteFeature: Feature = {
  id: "palette",
  activate(ctx) {
    ctx.registerCommand({
      id: "palette.toggle",
      title: "Show the command palette",
      category: "Palette",
      keybinding: "Ctrl+K",
      run: palette.toggle,
    });
    ctx.registerCommand({
      id: "palette.pick",
      title: "Show a command's options in the palette",
      category: "Palette",
      run: (request: PickRequest) => palette.pick(request),
    });
    ctx.registerOverlay({ id: "palette", component: CommandPalette });
    ctx.registerTitleBarItem({ id: "palette.search", placement: "center", component: PaletteSearch });

    const onKey = (e: KeyboardEvent) => {
      if (!isOpenKey(e) || e.repeat) return;
      e.preventDefault();
      palette.toggle();
    };
    addEventListener("keydown", onKey, true);
    ctx.track(toDisposable(() => removeEventListener("keydown", onKey, true)));
  },
};
