import { storedSettings } from "../../core";
import { parseArchiveSettings } from "./archive";

export const archiveSettings = storedSettings("tenhand.archive", parseArchiveSettings);
