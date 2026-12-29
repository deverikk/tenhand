import { storedSettings } from "../../core";
import { WARN_AT } from "./limits";

export const WARN_LEVELS = [50, 60, 70, 80, 90, 95];

export const limitWarning = storedSettings("tenhand.limitWarning", (raw) => {
  try {
    const { percent } = JSON.parse(raw ?? "{}") as { percent?: number };
    return { percent: WARN_LEVELS.includes(percent ?? 0) ? percent! : WARN_AT };
  } catch {
    return { percent: WARN_AT };
  }
});
