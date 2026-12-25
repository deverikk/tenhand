import { Show } from "solid-js";
import { Spinner } from "../../ui/Spinner";
import { createTicking } from "../../ui/ticking";
import { timeAgo } from "./history";
import type { Recap } from "./sinceLeft";
import "../../ui/Strip.css";
import "./SinceLeftCard.css";

/** The line where you stopped reading, with what happened since under it. */
export function SinceLeft(props: { at: number; recap: Recap | null; onReview(): void; onEnd(): void }) {
  const now = createTicking(60_000);
  return (
    <div class="since-left">
      <div class="since-line" role="separator" aria-label={`Since you left, ${timeAgo(props.at, now())}`}>
        Since you left, {timeAgo(props.at, now())}
      </div>
      <Show when={props.recap}>
        {(recap) => (
          <Show when={recap().look !== "needs"} fallback={<p class="since-short">{recap().title}</p>}>
            <section class="since-card" aria-label="What happened since you left">
              <b>
                <Show
                  when={recap().look === "running"}
                  fallback={
                    <Show when={recap().look === "stopped"}>
                      <span class="since-mark" aria-hidden="true" />
                    </Show>
                  }
                >
                  <Spinner />
                </Show>
                <Show when={recap().look === "done"}>
                  <svg viewBox="0 0 16 16" aria-hidden="true">
                    <path d="M3.5 8.5l3 3 6-7" />
                  </svg>
                </Show>
                {recap().title}
              </b>
              <Show when={recap().body}>
                <p>{recap().body}</p>
              </Show>
              <div class="since-acts">
                <Show when={recap().review}>
                  <button type="button" class="strip-button primary" onClick={() => props.onReview()}>
                    Review changes
                  </button>
                </Show>
                <button type="button" class="strip-button" onClick={() => props.onEnd()}>
                  Go to the end
                </button>
              </div>
            </section>
          </Show>
        )}
      </Show>
    </div>
  );
}
