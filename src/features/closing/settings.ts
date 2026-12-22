import { storedSettings } from "../../core";
import { parseClosing } from "./closing";

export const closingSettings = storedSettings("tenhand.closing", parseClosing);
