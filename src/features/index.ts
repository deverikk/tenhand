import type { Feature } from "../core";
import { notificationsFeature } from "./notifications";
import { sessionFeature } from "./session";

export const builtinFeatures: Feature[] = [sessionFeature, notificationsFeature];
