import { invoke } from "@tauri-apps/api/core";
import { createSignal } from "solid-js";
import { repoAccounts } from "../session/repoAccounts";

export type Source = "tenhand" | "gh";

export interface Account {
  login: string;
  name: string | null;
  source: Source;
  trouble: string | null;
  newProjects: boolean;
  repos: string[];
}

export interface Status {
  account: string | null;
  deviceFlow: boolean;
  reason: string | null;
}

export interface DeviceCode {
  userCode: string;
  verificationUri: string;
  expiresIn: number;
}

const NAMED_REPOS = 2;

export function describe(account: Account): string {
  if (account.trouble) return account.trouble;
  const { repos } = account;
  const used =
    repos.length > NAMED_REPOS ? `${repos.length} projects` : repos.length ? repos.join(", ") : "No projects yet";
  return `Signed in ${account.source === "gh" ? "through gh" : "with a code"} · ${used}`;
}

export function signOutWarning(account: Account): string {
  const { repos } = account;
  const lost = repos.length ? `Tenhand can't use it for ${repos.join(", ")} anymore. ` : "";
  const gh = account.source === "gh" ? "It's signed out of gh too, so your terminal can't use it either. " : "";
  return `${lost}${gh}Nothing on this computer is changed.`;
}

const [accounts, setAccounts] = createSignal<Account[]>();
const [status, setStatus] = createSignal<Status>();
const [code, setCode] = createSignal<DeviceCode | null>(null);
const [error, setError] = createSignal<string | null>(null);
const [busy, setBusy] = createSignal(false);

const fail = (reason: unknown) => setError(String(reason));

async function read() {
  const [found, state] = await Promise.all([invoke<Account[]>("github_accounts"), invoke<Status>("github_status")]);
  const before = accounts();
  setAccounts(found);
  setStatus(state);
  const names = (list: Account[]) => list.map((account) => account.login).join();
  if (before && names(before) !== names(found)) await repoAccounts.changed();
}

async function run(work: () => Promise<unknown>) {
  setBusy(true);
  setError(null);
  try {
    await work();
    await read();
  } catch (reason) {
    fail(reason);
  } finally {
    setBusy(false);
  }
}

export const github = {
  accounts,
  status,
  code,
  error,
  busy,
  refresh: () => run(async () => {}),
  async signIn() {
    setError(null);
    try {
      setCode(await invoke<DeviceCode>("github_device_start"));
    } catch (reason) {
      fail(reason);
      return;
    }
    try {
      await invoke<Status>("github_device_wait");
      await read();
    } catch (reason) {
      if (reason !== "cancelled") fail(reason);
    } finally {
      setCode(null);
    }
  },
  cancel: () => void invoke("github_device_cancel"),
  useForNew: (login: string) => run(() => repoAccounts.use(null, login)),
  signOut: (login: string) => run(() => invoke("github_sign_out", { login })),
};
