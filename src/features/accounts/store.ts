import { Channel, invoke } from "@tauri-apps/api/core";
import { createRoot, createSignal } from "solid-js";
import { events } from "../../core";
import { MAIN, type ClaudeAccount } from "./accounts";

const IN_USE_KEY = "tenhand.claudeAccount";

const report = (error: unknown) => console.error("[accounts] could not read the Claude accounts", error);

export const claudeAccounts = createRoot(() => {
  const [all, setAll] = createSignal<ClaudeAccount[]>([]);
  const [silent, setSilent] = createSignal<ReadonlySet<string>>(new Set());
  const [checking, setChecking] = createSignal(false);
  const [inUse, setInUse] = createSignal(localStorage.getItem(IN_USE_KEY) ?? MAIN);
  const [sessions, setSessions] = createSignal<Record<string, string>>({});

  async function load() {
    const found = await invoke<ClaudeAccount[]>("claude_accounts");
    const current = found.find((account) => account.inUse)?.id ?? MAIN;
    localStorage.setItem(IN_USE_KEY, current);
    setAll(found);
    setInUse(current);
  }
  const loadSessions = async () => void setSessions(await invoke<Record<string, string>>("claude_session_accounts"));

  /** Asks Claude Code who is signed in. The list follows by itself when something changed. */
  async function check(ids?: string[]) {
    setChecking(true);
    try {
      const quiet = await invoke<string[]>("check_claude_accounts", { ids: ids ?? null });
      setSilent((before) => new Set([...(ids ? [...before].filter((id) => !ids.includes(id)) : []), ...quiet]));
    } finally {
      setChecking(false);
    }
  }

  return {
    all,
    inUse,
    checking,
    silent: (id: string) => silent().has(id),
    several: () => all().length > 1,
    find: (id: string) => all().find((account) => account.id === id),
    /** A session that never ran gets the account in use. */
    ofSession: (sessionId: string) => sessions()[sessionId] ?? inUse(),
    check,
    /** Keeps the list current for as long as the window is open. */
    follow() {
      void Promise.all([load(), loadSessions()]).catch(report);
      return events.on("sidecar.event", ({ payload: { type } }) => {
        if (type === "accounts.changed") void Promise.all([load(), loadSessions()]).catch(report);
        else if (type === "sessions.changed") void loadSessions().catch(report);
      });
    },
    use: (id: string) => invoke<void>("use_claude_account", { id }),
    signOut: (id: string) => invoke<void>("sign_out_claude", { id }),
    remove: (id: string) => invoke<void>("remove_claude_account", { id }),
    async moveSession(sessionId: string, account: string) {
      await invoke("set_session_account", { sessionId, account });
      await loadSessions();
    },
  };
});

export interface SignInRequest {
  id: string;
  account: string | null;
  console: boolean;
}

export function startSignIn(request: SignInRequest, onLink: (link: string) => void) {
  const link = new Channel<string>();
  link.onmessage = onLink;
  return invoke<{ account: string; known: boolean }>("sign_in_claude", { request, onLink: link });
}

export const sendCode = (id: string, code: string) => invoke<void>("send_sign_in_code", { id, code });
export const cancelSignIn = (id: string) => invoke<void>("stop_command", { id });
