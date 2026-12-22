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

export function PersonIcon() {
  return (
    <svg viewBox="0 0 16 16" aria-hidden="true">
      <path d="M8 8a2.75 2.75 0 1 0 0-5.5A2.75 2.75 0 0 0 8 8zM3 13.5c.6-2.3 2.6-3.5 5-3.5s4.4 1.2 5 3.5" />
    </svg>
  );
}

export function PullIcon() {
  return (
    <Icon>
      <circle cx="4.5" cy="3.5" r="1.6" />
      <circle cx="4.5" cy="12.5" r="1.6" />
      <circle cx="11.5" cy="12.5" r="1.6" />
      <path d="M4.5 5.1v5.8M11.5 10.9V6.5a2 2 0 0 0-2-2H7.6M9.2 2.9L7.6 4.5l1.6 1.6" />
    </Icon>
  );
}

export function DraftIcon() {
  return (
    <Icon>
      <circle cx="4.5" cy="3.5" r="1.6" />
      <circle cx="4.5" cy="12.5" r="1.6" />
      <circle cx="11.5" cy="12.5" r="1.6" />
      <path d="M4.5 5.1v5.8M11.5 4v1.2M11.5 7.4v1.2" />
    </Icon>
  );
}

export function MergedIcon() {
  return (
    <Icon>
      <circle cx="4.5" cy="3.5" r="1.6" />
      <circle cx="4.5" cy="12.5" r="1.6" />
      <circle cx="11.5" cy="8" r="1.6" />
      <path d="M4.5 5.1v5.8M4.5 5.1c.4 2.2 2.6 2.9 5.4 2.9" />
    </Icon>
  );
}

export function FailedIcon() {
  return (
    <Icon>
      <path d="M4.5 4.5l7 7M11.5 4.5l-7 7" stroke-width="1.8" />
    </Icon>
  );
}

export function PassedIcon() {
  return (
    <Icon>
      <path d="M3.5 8.5l3 3 6-7" stroke-width="1.8" />
    </Icon>
  );
}

export function RefreshIcon() {
  return (
    <Icon>
      <path d="M2.8 7A5.2 5.2 0 0 1 12.4 5M13.2 9a5.2 5.2 0 0 1-9.6 2M12.6 2.4V5H10M3.4 13.6V11H6" />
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

export function SearchIcon() {
  return (
    <Icon>
      <path d="M7 11.5a4.5 4.5 0 1 0 0-9 4.5 4.5 0 0 0 0 9zM10.5 10.5 13.5 13.5" />
    </Icon>
  );
}

export function ExternalIcon() {
  return (
    <Icon>
      <path d="M9.5 2.5h4v4M13.5 2.5 8 8M11.5 9.5v4h-9v-9h4" />
    </Icon>
  );
}

export function SkippedIcon() {
  return (
    <Icon>
      <circle cx="8" cy="8" r="5" />
      <path d="M4.6 11.4l6.8-6.8" />
    </Icon>
  );
}

export function QueuedIcon() {
  return (
    <Icon>
      <circle cx="8" cy="8" r="5" stroke-dasharray="2.2 2.2" />
    </Icon>
  );
}

export function ChevronIcon() {
  return (
    <Icon>
      <path d="m4.5 6.5 3.5 3.5 3.5-3.5" stroke-width="1.8" />
    </Icon>
  );
}

export function AttentionIcon() {
  return (
    <Icon>
      <circle cx="8" cy="8" r="5.5" />
      <path d="M8 5v3.4" />
      <path d="M8 10.9v.1" stroke-width="1.9" />
    </Icon>
  );
}

export function CheckMarkIcon() {
  return (
    <Icon>
      <path d="m3.8 8.3 2.7 2.7 5.7-5.9" stroke-width="1.7" />
    </Icon>
  );
}

export function IssueIcon() {
  return (
    <Icon>
      <circle cx="8" cy="8" r="6" />
      <circle cx="8" cy="8" r="1" fill="currentColor" />
    </Icon>
  );
}

export function ClosedIssueIcon() {
  return (
    <Icon>
      <circle cx="8" cy="8" r="6" />
      <path d="M5.5 8.2l1.7 1.7 3.3-3.6" />
    </Icon>
  );
}

export function NotPlannedIcon() {
  return (
    <Icon>
      <circle cx="8" cy="8" r="6" />
      <path d="M3.8 12.2l8.4-8.4" />
    </Icon>
  );
}
