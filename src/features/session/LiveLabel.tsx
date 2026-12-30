import { createUniqueId } from "solid-js";
import "./LiveLabel.css";

function DrawingMark() {
  const clip = createUniqueId();
  return (
    <svg class="drawing-mark" viewBox="70 81 170 151" aria-hidden="true">
      <circle class="drawing-dot" cx="154.5" cy="110" r="25" />
      <path class="drawing-bar" d="M154.5 110H99.5" pathLength="1" />
      <path class="drawing-bar" d="M154.5 110H210.5" pathLength="1" />
      <clipPath id={clip}>
        <rect class="drawing-reveal" x="120" y="80" width="70" height="152" />
      </clipPath>
      <path class="drawing-stem" clip-path={`url(#${clip})`} d="M130 85L179 134V204a24.5 24.5 0 0 1-49 0Z" />
    </svg>
  );
}

/** What Claude is doing right now, beside the Tenhand mark drawing itself. */
export const LiveLabel = (props: { text: string }) => (
  <span class="live-label">
    <DrawingMark />
    <span class="live-label-text">{props.text}</span>
  </span>
);
