import { Match, Show, Switch } from "solid-js";
import { ClockIcon } from "../../ui/ClockIcon";
import { AllowIcon } from "../../ui/commandIcons";
import { Strip } from "../../ui/Strip";
import { duration } from "../session/waits";
import { OtherAccount } from "../accounts/OtherAccount";
import { claudeAccounts } from "../accounts/store";
import { resetText } from "../usage";
import { PauseIcon } from "./icons";
import { goingOnText, type Hold } from "./line";
import { queue } from "./queue";

/** Above the columns while cards don't start by themselves, so a quiet board is never a mystery. */
export function QueueStrip() {
  const { value, update } = queue.settings;
  const hold = () =>
    queue
      .holds()
      .find(
        ({ family, id }) =>
          !family ||
          queue.waits().some((wait) => wait.limit === id) ||
          queue.line().some(({ card, project }) => queue.holdOn(card, project)?.id === id),
      );
  const when = ({ until }: Hold) =>
    until === null
      ? "Cards go on by themselves once it resets"
      : `Cards go on by themselves at ${resetText(until, queue.now())}`;

  return (
    <div class="board-strips">
      <Switch>
        <Match when={!value().starting}>
          <Strip
            icon={<PauseIcon />}
            title="Waiting cards are paused"
            body={`${queue.line().length || "None"} in line. Cards that run go on`}
          >
            <button type="button" class="strip-button primary" onClick={() => update({ starting: true })}>
              Go on
            </button>
          </Strip>
        </Match>
        <Match when={hold()}>
          {(limit) => (
            <Strip
              icon={<ClockIcon />}
              title={`${limit().name} reached`}
              body={
                <>
                  {when(limit())}
                  <Show when={limit().until}>
                    {(until) => <span aria-hidden="true">, in {duration(until() - queue.now())}</span>}
                  </Show>
                </>
              }
            >
              <OtherAccount
                except={claudeAccounts.inUse()}
                onUse={(id) =>
                  void claudeAccounts
                    .use(id)
                    .catch((error) => console.error("[board] could not switch the Claude account", error))
                }
              />
              <button type="button" class="strip-button quiet" onClick={() => update({ starting: false })}>
                Pause
              </button>
            </Strip>
          )}
        </Match>
        <Match when={queue.goingOn()}>
          {(going) => (
            <Strip
              icon={<AllowIcon />}
              title="Going on again"
              body={goingOnText(going().carryOn, going().inLine)}
              onDismiss={queue.dismissGoingOn}
            />
          )}
        </Match>
      </Switch>
    </div>
  );
}
