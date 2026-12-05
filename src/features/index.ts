import type { Feature } from "../core";
import { sessionFeature } from "./session";

export const builtinFeatures: Feature[] = [sessionFeature];
