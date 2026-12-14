import type { JSX } from "solid-js";
import "./Loading.css";

export { createLoadPhase, type LoadPhase } from "./loadPhase";

export function Skeleton(props: { width?: string; height?: string; round?: boolean; style?: JSX.CSSProperties }) {
  return (
    <span
      class="skeleton"
      classList={{ round: props.round }}
      style={{ width: props.width, height: props.height ?? "9px", ...props.style }}
    />
  );
}

export function Busy(props: { label: string; still?: boolean; class?: string; children: JSX.Element }) {
  return (
    <div class={`busy ${props.class ?? ""}`} classList={{ still: props.still }} aria-busy="true">
      <span class="visually-hidden" role="status">
        {props.label}
      </span>
      {props.children}
    </div>
  );
}

export function LoadNote(props: { title: string; body: string; onRetry: () => void; failed?: boolean }) {
  return (
    <div class="load-note" role={props.failed ? "alert" : "status"}>
      <span class="load-note-text">
        <b>{props.title}</b>
        <span>{props.body}</span>
      </span>
      <button type="button" class="load-note-retry" onClick={() => props.onRetry()}>
        Retry
      </button>
    </div>
  );
}
