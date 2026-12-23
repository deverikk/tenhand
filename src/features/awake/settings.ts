import { storedSettings } from "../../core";
import { parseAwake } from "./awake";

export const awakeSettings = storedSettings("tenhand.awake", parseAwake);
