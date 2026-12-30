import type { Feature } from "../core";
import { notificationsFeature } from "./notifications";
import { paletteFeature } from "./palette";
import { runCommandsFeature } from "./runCommands";
import { sessionFeature } from "./session";
import { settingsFeature } from "./settings";
import { accountsFeature } from "./accounts";
import { artifactsFeature } from "./artifacts";
import { awakeFeature } from "./awake";
import { boardFeature } from "./board";
import { closingFeature } from "./closing";
import { configFeature } from "./config";
import { extensionsFeature } from "./extensions";
import { githubFeature } from "./github";
import { loopsFeature } from "./loops";
import { previewFeature } from "./preview";
import { setupFeature } from "./setup";
import { terminalFeature } from "./terminal";
import { updatesFeature } from "./updates";
import { usageFeature } from "./usage";

export const builtinFeatures: Feature[] = [
  settingsFeature,
  sessionFeature,
  boardFeature,
  loopsFeature,
  terminalFeature,
  runCommandsFeature,
  previewFeature,
  artifactsFeature,
  githubFeature,
  configFeature,
  extensionsFeature,
  notificationsFeature,
  accountsFeature,
  usageFeature,
  closingFeature,
  setupFeature,
  awakeFeature,
  updatesFeature,
  paletteFeature,
];
