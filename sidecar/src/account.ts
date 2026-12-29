import { AsyncLocalStorage } from "node:async_hooks";
import type { Account } from "./protocol.ts";
import { withVariables } from "./options.ts";

/** The account Claude Code uses by itself. */
export const MAIN_ACCOUNT = "main";

const using = new AsyncLocalStorage<Account | undefined>();

/** Every Claude Code that `work` starts, however much later, is signed in as this account. */
export const asAccount = <T>(account: Account | undefined, work: () => T): T => using.run(account, work);

export const accountId = () => using.getStore()?.id ?? MAIN_ACCOUNT;

/** Goes around everything else in the environment, so a project's own variables can't pick another account. */
export function accountEnv(env: NodeJS.ProcessEnv): NodeJS.ProcessEnv {
  const account = using.getStore();
  if (!account?.folder) return env;
  return withVariables(env, {
    CLAUDE_CONFIG_DIR: account.folder,
    ...(account.plugins && { CLAUDE_CODE_PLUGIN_CACHE_DIR: account.plugins }),
  });
}
