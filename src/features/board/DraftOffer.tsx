import { Markdown } from "../session/Markdown";
import "./DraftOffer.css";

/** Claude's draft beside the text you wrote, which it only replaces when you say so. */
export function DraftOffer(props: { text: string; onUse(): void; onKeep(): void }) {
  return (
    <section
      class="draft-offer"
      aria-label="Claude's draft"
      ref={(offer) => queueMicrotask(() => offer.scrollIntoView({ block: "nearest" }))}
    >
      <header>
        <b>Claude's draft</b>
        <span>Yours stays until you choose</span>
        <button type="button" class="strip-button quiet" onClick={() => props.onKeep()}>
          Keep mine
        </button>
        <button type="button" class="strip-button" onClick={() => props.onUse()}>
          Use this draft
        </button>
      </header>
      <div class="draft-offer-text">
        <Markdown text={props.text} />
      </div>
    </section>
  );
}
