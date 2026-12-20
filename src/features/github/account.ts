import { invoke } from "@tauri-apps/api/core";
import { createSignal } from "solid-js";

export type Source = "tenhand" | "gh";

export interface Account {
  login: string;
  name: string | null;
  source: Source;
}

export interface Status {
  account: Account | null;
  deviceFlow: boolean;
  reason: string | null;
}

export interface DeviceCode {
  userCode: string;
  verificationUri: string;
  expiresIn: number;
}

export function describe(status: Status | undefined): string {
  if (!status) return "Checking…";
  const { account } = status;
  if (account) {
    const via = account.source === "gh" ? "through the gh command" : "from Tenhand";
    return `Signed in as ${account.login} ${via}, for pull requests and checks`;
  }
  if (status.reason) return status.reason;
  return status.deviceFlow
    ? "Not connected. Sign in to see pull requests and checks"
    : "Not connected. Run gh auth login in a terminal, then check again";
}

const [status, setStatus] = createSignal<Status>();
const [code, setCode] = createSignal<DeviceCode | null>(null);
const [error, setError] = createSignal<string | null>(null);
const [busy, setBusy] = createSignal(false);

const fail = (reason: unknown) => setError(String(reason));

async function run(work: () => Promise<Status>) {
  setBusy(true);
  setError(null);
  try {
    setStatus(await work());
  } catch (reason) {
    fail(reason);
  } finally {
    setBusy(false);
  }
}

export const github = {
  status,
  code,
  error,
  busy,
  refresh: () => run(() => invoke<Status>("github_status")),
  async signIn() {
    setError(null);
    try {
      setCode(await invoke<DeviceCode>("github_device_start"));
    } catch (reason) {
      fail(reason);
      return;
    }
    try {
      setStatus(await invoke<Status>("github_device_wait"));
    } catch (reason) {
      if (reason !== "cancelled") fail(reason);
    } finally {
      setCode(null);
    }
  },
  cancel: () => void invoke("github_device_cancel"),
  signOut: () => run(() => invoke<Status>("github_sign_out")),
};
