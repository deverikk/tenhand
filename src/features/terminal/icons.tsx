const icon = (d: string) => () => (
  <svg viewBox="0 0 16 16" aria-hidden="true">
    <path d={d} />
  </svg>
);

export const TerminalIcon = icon("m3.5 5 3 3-3 3M8.5 11.5h4");
export const ShellIcon = icon("M2.5 3.5h11v9h-11zM5 7l2 1.5L5 10M8.5 10.5h2.5");
export const EyeIcon = icon(
  "M1.5 8s2.4-4 6.5-4 6.5 4 6.5 4-2.4 4-6.5 4-6.5-4-6.5-4zM8 9.7a1.7 1.7 0 1 0 0-3.4 1.7 1.7 0 0 0 0 3.4z",
);
export const PlusIcon = icon("M8 3.5v9M3.5 8h9");
export const ChevronIcon = icon("M4 6l4 4 4-4");
export const CloseIcon = icon("M4.5 4.5l7 7m0-7l-7 7");
export const RenameIcon = icon("M3 13l.6-2.6L10.8 3.2a1.2 1.2 0 0 1 1.7 0l.3.3a1.2 1.2 0 0 1 0 1.7L5.6 12.4z");
export const ClearIcon = icon("M12.5 8a4.5 4.5 0 1 1-1.3-3.2M12.5 2.5v3h-3");
export const SettingsIcon = icon(
  "M8 10a2 2 0 1 0 0-4 2 2 0 0 0 0 4zM8 2v1.5M8 12.5V14M2 8h1.5M12.5 8H14M3.8 3.8l1 1M11.2 11.2l1 1M12.2 3.8l-1 1M4.8 11.2l-1 1",
);
export const SendIcon = icon("M8 13V3M3.5 7.5 8 3l4.5 4.5");
