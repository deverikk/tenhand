import { storedSettings } from "../../core";
import { parseShowingHooks } from "./hookRuns";

export const showingHooks = storedSettings("tenhand.showHooks", parseShowingHooks);
