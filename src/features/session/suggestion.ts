import { storedSettings } from "../../core";

export const parseSuggesting = (raw: string | null): { on: boolean } => {
  try {
    return { on: JSON.parse(raw ?? "null")?.on === true };
  } catch {
    return { on: false };
  }
};

export const suggesting = storedSettings("tenhand.suggest", parseSuggesting);
