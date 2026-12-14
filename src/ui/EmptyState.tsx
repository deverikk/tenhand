import { Show, type JSX } from "solid-js";
import "./EmptyState.css";

export function EmptyState(props: {
  icon: JSX.Element;
  title: string;
  body: string;
  action?: JSX.Element;
  class?: string;
}) {
  return (
    <div class={`empty-state ${props.class ?? ""}`} role="status">
      <span class="empty-state-icon" aria-hidden="true">
        {props.icon}
      </span>
      <h3 class="empty-state-title">{props.title}</h3>
      <p class="empty-state-body">{props.body}</p>
      <Show when={props.action}>
        <div class="empty-state-action">{props.action}</div>
      </Show>
    </div>
  );
}

export function CheckIcon() {
  return (
    <svg viewBox="0 0 16 16">
      <path d="m3.5 8.5 3 3 6-7" />
    </svg>
  );
}

export function FolderOpenIcon() {
  return (
    <svg viewBox="0 0 16 16">
      <path d="M2 4.5A1.5 1.5 0 0 1 3.5 3h3L8 4.5h4.5A1.5 1.5 0 0 1 14 6v5.5a1.5 1.5 0 0 1-1.5 1.5h-9A1.5 1.5 0 0 1 2 11.5z" />
    </svg>
  );
}
