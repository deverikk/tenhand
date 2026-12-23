import { invoke } from "@tauri-apps/api/core";
import { createSignal } from "solid-js";
import { storedSettings } from "../../core";
import { checksOf, parseSetup, type Check, type Readiness } from "./checks";

export const setupSettings = storedSettings("tenhand.setup", parseSetup);

const [checks, setChecks] = createSignal<Check[]>();
const [checking, setChecking] = createSignal(false);
const [failed, setFailed] = createSignal(false);

async function check() {
  if (checking()) return;
  setChecking(true);
  setFailed(false);
  try {
    setChecks(checksOf(await invoke<Readiness>("check_readiness")));
  } catch (error) {
    console.error("[setup] could not check this PC", error);
    setFailed(true);
  } finally {
    setChecking(false);
  }
}

export const readiness = { checks, checking, failed, check };
