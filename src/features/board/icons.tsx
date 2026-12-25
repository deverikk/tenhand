import type { JSX } from "solid-js";

function Icon(props: { children: JSX.Element }) {
  return (
    <svg viewBox="0 0 16 16" aria-hidden="true">
      <g fill="none" stroke="currentColor" stroke-width="1.5" stroke-linecap="round" stroke-linejoin="round">
        {props.children}
      </g>
    </svg>
  );
}

export function BoardIcon() {
  return (
    <Icon>
      <path d="M2.5 2.5h4v11h-4zM9.5 2.5h4v7h-4z" />
    </Icon>
  );
}

export function PlusIcon() {
  return (
    <Icon>
      <path d="M8 3v10M3 8h10" />
    </Icon>
  );
}

export function MinusIcon() {
  return (
    <Icon>
      <path d="M4 8h8" />
    </Icon>
  );
}

export function PauseIcon() {
  return (
    <Icon>
      <path d="M5.5 3.5v9M10.5 3.5v9" />
    </Icon>
  );
}

export function LineIcon() {
  return (
    <Icon>
      <path d="M3 4h10M3 8h10M3 12h5" />
    </Icon>
  );
}

export function ChevronLeftIcon() {
  return (
    <Icon>
      <path d="M10 3.5 5.5 8l4.5 4.5" />
    </Icon>
  );
}

export function ChevronDownIcon() {
  return (
    <Icon>
      <path d="M4 6l4 4 4-4" />
    </Icon>
  );
}

export function BranchIcon() {
  return (
    <Icon>
      <path d="M4 2.5v7M4 9.5a2 2 0 1 0 0 4 2 2 0 0 0 0-4zM12 6.5a2 2 0 1 0 0-4 2 2 0 0 0 0 4zM12 6.5v1a3 3 0 0 1-3 3H4" />
    </Icon>
  );
}

export function PullIcon() {
  return (
    <Icon>
      <path d="M4.5 5.1v5.8M11.5 10.9V6.5a2 2 0 0 0-2-2H7.6M9.2 2.9L7.6 4.5l1.6 1.6M4.5 1.9a1.6 1.6 0 1 0 0 3.2 1.6 1.6 0 0 0 0-3.2zM4.5 10.9a1.6 1.6 0 1 0 0 3.2 1.6 1.6 0 0 0 0-3.2zM11.5 10.9a1.6 1.6 0 1 0 0 3.2 1.6 1.6 0 0 0 0-3.2z" />
    </Icon>
  );
}

export function TemplateIcon() {
  return (
    <Icon>
      <path d="M3 3h10v3H3zM3 9h4.5v4H3zM10.5 9H13M10.5 11h2.5M10.5 13H13" />
    </Icon>
  );
}

export function CrossIcon() {
  return (
    <Icon>
      <path d="M4.5 4.5l7 7m0-7l-7 7" />
    </Icon>
  );
}

export function ClipIcon() {
  return (
    <Icon>
      <path d="M11.5 7.5l-4 4a2.3 2.3 0 0 1-3.3-3.3l5-5a1.6 1.6 0 0 1 2.3 2.3l-4.8 4.8" />
    </Icon>
  );
}

export function LinkIcon() {
  return (
    <svg viewBox="0 0 16 16" aria-hidden="true">
      <path
        d="M6.5 9.5l3-3M7 4.5l1-1a2.8 2.8 0 0 1 4 4l-1 1M9 11.5l-1 1a2.8 2.8 0 0 1-4-4l1-1"
        fill="none"
        stroke="currentColor"
        stroke-width="1.5"
        stroke-linecap="round"
      />
    </svg>
  );
}

export function StoppedIcon() {
  return (
    <svg viewBox="0 0 16 16" aria-hidden="true" class="muted">
      <rect x="4" y="4" width="8" height="8" rx="1.5" fill="currentColor" />
    </svg>
  );
}

export function CheckIcon(props: { class?: string }) {
  return (
    <svg viewBox="0 0 16 16" aria-hidden="true" class={props.class}>
      <path
        d="m3.5 8.5 3 3 6-7"
        fill="none"
        stroke="currentColor"
        stroke-width="2"
        stroke-linecap="round"
        stroke-linejoin="round"
      />
    </svg>
  );
}

export function PlanIcon() {
  return (
    <Icon>
      <path d="M6 4.5h7M6 8h7M6 11.5h7M3 4.5h.5M3 8h.5M3 11.5h.5" />
    </Icon>
  );
}

export function ClockIcon() {
  return (
    <Icon>
      <circle cx="8" cy="8" r="5.5" />
      <path d="M8 5v3l2 1.5" />
    </Icon>
  );
}

export function FileIcon() {
  return (
    <Icon>
      <path d="M4 2.5h5l3 3v8H4z" />
    </Icon>
  );
}

export function AgentsIcon() {
  return (
    <Icon>
      <path d="M4 2.5v3a3 3 0 0 0 3 3h2a3 3 0 0 1 3 3v2M12 2.5v3a3 3 0 0 1-3 3" />
    </Icon>
  );
}

export function PlayIcon() {
  return (
    <Icon>
      <path d="M5 3.5v9l7-4.5z" />
    </Icon>
  );
}

export function OpenIcon() {
  return (
    <Icon>
      <path d="M3 3h10v10H3zM3 6h10" />
    </Icon>
  );
}

export function EditIcon() {
  return (
    <Icon>
      <path d="M3 13l1-3.5L10.5 3 13 5.5 6.5 12zM9 4.5 11.5 7" />
    </Icon>
  );
}

export function MoveIcon() {
  return (
    <Icon>
      <path d="M2.5 8h10M9.5 5l3 3-3 3" />
    </Icon>
  );
}

export function DeleteIcon() {
  return (
    <Icon>
      <path d="M3 4.5h10M6.5 4.5V3h3v1.5M4.5 4.5l.7 8.5h5.6l.7-8.5" />
    </Icon>
  );
}

export function MoreIcon() {
  return (
    <svg viewBox="0 0 16 16" aria-hidden="true">
      <g fill="currentColor">
        <circle cx="3.5" cy="8" r="1.2" />
        <circle cx="8" cy="8" r="1.2" />
        <circle cx="12.5" cy="8" r="1.2" />
      </g>
    </svg>
  );
}

export function SendBackIcon() {
  return (
    <Icon>
      <path d="M5 3.5 2.5 6 5 8.5M2.5 6H10a3.5 3.5 0 0 1 0 7H6" />
    </Icon>
  );
}

export function StartOverIcon() {
  return (
    <Icon>
      <path d="M3.5 8a4.5 4.5 0 1 0 1.3-3.2M3.5 2.8v2.7h2.7" />
    </Icon>
  );
}
