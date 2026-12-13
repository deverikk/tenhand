import type { Feature, PickRequest } from "../../core";
import { CommandPalette, palette } from "./CommandPalette";
import { PaletteSearch } from "./PaletteSearch";

export const paletteFeature: Feature = {
  id: "palette",
  activate(ctx) {
    ctx.registerCommand({
      id: "palette.toggle",
      title: "Show the command palette",
      category: "General",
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
  },
};
