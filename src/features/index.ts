import type { Feature } from "../core";
import { notificationsFeature } from "./notifications";
import { sessionFeature } from "./session";
import { settingsFeature } from "./settings";

export const builtinFeatures: Feature[] = [settingsFeature, sessionFeature, notificationsFeature];
