const icon =
  (d: string, width = 1.5) =>
  () => (
    <svg viewBox="0 0 16 16" aria-hidden="true">
      <path
        d={d}
        fill="none"
        stroke="currentColor"
        stroke-width={width}
        stroke-linecap="round"
        stroke-linejoin="round"
      />
    </svg>
  );

export const LoopIcon = icon(
  "M13.5 8a5.5 5.5 0 0 1-9.7 3.5M2.5 8a5.5 5.5 0 0 1 9.7-3.5M12.6 1.9v2.8H9.8M3.4 14.1v-2.8h2.8",
);
export const LookIcon = icon("M11 7a4 4 0 1 1-8 0 4 4 0 0 1 8 0M10 10l3.5 3.5");
export const NightIcon = icon("M13.3 9.7A5.8 5.8 0 0 1 6.3 2.7a5.8 5.8 0 1 0 7 7z");
export const BudgetIcon = icon(
  "M13.75 8a5.75 5.75 0 1 1-11.5 0 5.75 5.75 0 0 1 11.5 0M9.8 6.2C9.5 5.6 8.8 5.3 8 5.3c-1 0-1.8.5-1.8 1.3 0 1.9 3.6.9 3.6 2.8 0 .8-.8 1.3-1.8 1.3-.8 0-1.5-.3-1.8-.9M8 4.2v7.6",
);
export const PlanIcon = icon("M3.3 12a6 6 0 1 1 9.4 0M8 8.8l2.6-2.6");
export const OffIcon = icon("M13.75 8a5.75 5.75 0 1 1-11.5 0 5.75 5.75 0 0 1 11.5 0M5.5 8h5");
export const AllowIcon = icon("M8 2l5 2v4c0 3-2.2 5-5 6-2.8-1-5-3-5-6V4z");
export const KeyIcon = icon("M7.5 10.5a2.75 2.75 0 1 1-5.5 0 2.75 2.75 0 0 1 5.5 0M6.7 8.5L13 2.5M10.6 4.8l1.9 1.9");
export const OutsideIcon = icon(
  "M6.5 3.5H4A1.5 1.5 0 0 0 2.5 5v7A1.5 1.5 0 0 0 4 13.5h7a1.5 1.5 0 0 0 1.5-1.5V9.5M9 2.5h4.5V7M13.2 2.8L7.5 8.5",
);
export const ClockIcon = icon("M13.75 8a5.75 5.75 0 1 1-11.5 0 5.75 5.75 0 0 1 11.5 0M8 4.75V8l2.25 1.5");
export const PlusIcon = icon("M8 3.5v9M3.5 8h9");
export const CrossIcon = icon("M4.5 4.5l7 7M11.5 4.5l-7 7");
export const DoneIcon = icon("M3.5 8.5l3 3 6-7");
export const StoppedIcon = icon("M5 5h6v6H5z");
export const FoldIcon = icon("M6 4l4 4-4 4");
export const MoreIcon = icon("M3.5 8h.01M8 8h.01M12.5 8h.01", 2.2);

export const AsksIcon = () => (
  <svg viewBox="0 0 16 16" aria-hidden="true">
    <circle cx="8" cy="8" r="7" fill="var(--focus)" />
    <path d="M8 4.6v4M8 11.3h.01" fill="none" stroke="var(--surface)" stroke-width="1.8" stroke-linecap="round" />
  </svg>
);
