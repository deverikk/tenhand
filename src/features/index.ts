import type { Feature } from "../core";
import { notificationsFeature } from "./notifications";
import { paletteFeature } from "./palette";
import { sessionFeature } from "./session";
import { settingsFeature } from "./settings";
import { artifactsFeature } from "./artifacts";
import { previewFeature } from "./preview";
import { terminalFeature } from "./terminal";
import { usageFeature } from "./usage";

export const builtinFeatures: Feature[] = [
  settingsFeature,
  sessionFeature,
  terminalFeature,
  previewFeature,
  artifactsFeature,
  notificationsFeature,
  usageFeature,
  paletteFeature,
];
