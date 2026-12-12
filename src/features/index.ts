import type { Feature } from "../core";
import { notificationsFeature } from "./notifications";
import { paletteFeature } from "./palette";
import { sessionFeature } from "./session";
import { settingsFeature } from "./settings";
import { usageFeature } from "./usage";

export const builtinFeatures: Feature[] = [
  settingsFeature,
  sessionFeature,
  notificationsFeature,
  usageFeature,
  paletteFeature,
];
