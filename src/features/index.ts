import type { Feature } from "../core";
import { notificationsFeature } from "./notifications";
import { paletteFeature } from "./palette";
import { sessionFeature } from "./session";
import { settingsFeature } from "./settings";
import { artifactsFeature } from "./artifacts";
import { awakeFeature } from "./awake";
import { boardFeature } from "./board";
import { closingFeature } from "./closing";
import { configFeature } from "./config";
import { githubFeature } from "./github";
import { previewFeature } from "./preview";
import { terminalFeature } from "./terminal";
import { usageFeature } from "./usage";

export const builtinFeatures: Feature[] = [
  settingsFeature,
  sessionFeature,
  boardFeature,
  terminalFeature,
  previewFeature,
  artifactsFeature,
  githubFeature,
  configFeature,
  notificationsFeature,
  usageFeature,
  closingFeature,
  awakeFeature,
  paletteFeature,
];
