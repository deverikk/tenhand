import type { Feature } from "../core";
import { notificationsFeature } from "./notifications";
import { paletteFeature } from "./palette";
import { sessionFeature } from "./session";
import { settingsFeature } from "./settings";
import { terminalFeature } from "./terminal";
import { usageFeature } from "./usage";

export const builtinFeatures: Feature[] = [
  settingsFeature,
  sessionFeature,
  terminalFeature,
  notificationsFeature,
  usageFeature,
  paletteFeature,
];
