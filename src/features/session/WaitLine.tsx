import { Match, Show, Switch } from "solid-js";
import { Spinner } from "../../ui/Spinner";
import { createTicking } from "../../ui/ticking";
import { CopyButton } from "./CopyButton";
import { LiveLabel } from "./LiveLabel";
import { Markdown } from "./Markdown";
import type { Compacted, TookOver } from "./messages";
import { loadSavedModels } from "./models";
import { formatTokens, modelName } from "./usage";
import { duration, stopwatch, type Wait } from "./waits";
import "./WaitLine.css";

/** Takes the place of "Working…" while the session waits. The countdown is left out of what's read aloud. */
export function WaitLine(props: { wait: Wait | null }) {
  const now = createTicking();
  return (
    <Switch
      fallback={
        <p class="wait-line" role="status">
          <LiveLabel text="Working…" />
        </p>
      }
    >
      <Match when={props.wait?.kind === "retry" && props.wait}>
        {(wait) => (
          <p class="wait-line" role="status" data-tip={wait().code}>
            <Spinner />
            <span>
              {wait().reason} Trying again
              <Show when={wait().until > now()}>
                <span aria-hidden="true"> in {duration(wait().until - now())}</span>
              </Show>
            </span>
            <span class="wait-muted" aria-hidden="true">
              Try {wait().attempt} of {wait().max}
            </span>
          </p>
        )}
      </Match>
      <Match when={props.wait?.kind === "compacting" && props.wait}>
        {(wait) => (
          <p class="wait-line" role="status">
            <Spinner />
            <span>Shortening the conversation to make room</span>
            <span class="wait-muted wait-end" aria-hidden="true">
              {stopwatch(now() - wait().since)}
            </span>
          </p>
        )}
      </Match>
      <Match when={props.wait?.kind === "limit"}>{null}</Match>
    </Switch>
  );
}

export function CompactedLine(props: { made: Compacted; open: boolean; onToggle(): void }) {
  const tip = () => {
    const { before, after, ms } = props.made;
    const sizes = after === null ? "" : `${formatTokens(before)} tokens became ${formatTokens(after)}`;
    const took = sizes && ms !== null && ms >= 1000 ? ` in ${duration(ms)}` : "";
    return `${sizes ? `${sizes}${took}. ` : ""}You can still read everything above. Claude now works from a summary of it.`;
  };
  return (
    <Show
      when={props.made.summary}
      fallback={
        <div class="compacted" role="separator" aria-label={`Conversation shortened. ${tip()}`}>
          <span data-tip={tip()}>Conversation shortened</span>
        </div>
      }
    >
      {(summary) => (
        <div class="shortened">
          <div class="compacted">
            <button
              type="button"
              class="compacted-line"
              aria-expanded={props.open}
              data-tip={tip()}
              onClick={() => props.onToggle()}
            >
              <svg viewBox="0 0 16 16" aria-hidden="true">
                <path d="M6 4l4 4-4 4" />
              </svg>
              Conversation shortened
            </button>
          </div>
          <Show when={props.open}>
            <section class="summary" aria-label="What Claude carries on with">
              <header>
                What Claude carries on with
                <CopyButton copy={() => navigator.clipboard.writeText(summary())} />
              </header>
              <div class="summary-text" tabIndex={0}>
                <Markdown text={summary()} />
              </div>
            </section>
          </Show>
        </div>
      )}
    </Show>
  );
}

export function TookOverLine(props: { took: TookOver }) {
  const names = loadSavedModels();
  const from = modelName(names, props.took.from).split(" ")[0];
  const text = `${from} is busy, so ${modelName(names, props.took.by)} took over`;
  return (
    <div class="compacted" role="separator" aria-label={text}>
      <span>{text}</span>
    </div>
  );
}
