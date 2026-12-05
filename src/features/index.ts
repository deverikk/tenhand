import type { Feature } from "../core";
import { sessionFeature } from "./session";
import { welcomeFeature } from "./welcome";

export const builtinFeatures: Feature[] = [welcomeFeature, sessionFeature];
