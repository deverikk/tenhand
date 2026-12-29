import { createEffect, Show } from "solid-js";
import { blockingOf, readUsage, usageNow, usageOf } from "../usage";
import { resetText } from "../usage/limits";
import { firstBack, labelOf, withRoom } from "./accounts";
import { claudeAccounts } from "./store";

/** Offers an account that has room, for something the limit of this one holds up. */
export function OtherAccount(props: { except: string; onUse(id: string): void }) {
  createEffect(() => {
    for (const { id, signedIn } of claudeAccounts.all()) if (id !== props.except && signedIn) readUsage(id);
  });
  const free = () => withRoom(claudeAccounts.all(), props.except, usageOf, usageNow());
  const first = () => firstBack(claudeAccounts.all(), usageOf, usageNow());
  return (
    <Show
      when={free()[0]}
      fallback={
        <Show when={blockingOf(props.except) && first()}>
          {(back) => (
            <span class="strip-note">
              All accounts are at a limit. {labelOf(back().account)} is first, at {resetText(back().until, usageNow())}.
            </span>
          )}
        </Show>
      }
    >
      {(account) => (
        <button type="button" class="strip-button" onClick={() => props.onUse(account().id)}>
          {free().length > 1 ? `Use ${labelOf(account())}` : "Use other account"}
        </button>
      )}
    </Show>
  );
}
