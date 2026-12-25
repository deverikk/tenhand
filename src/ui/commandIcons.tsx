const icon = (d: string) => () => (
  <svg viewBox="0 0 16 16" aria-hidden="true">
    <path d={d} />
  </svg>
);

export const PlusIcon = icon("M8 3v10M3 8h10");
export const SlidersIcon = icon("M2.5 4.5h6M11.5 4.5h2M2.5 11.5h2M7.5 11.5h6M10 3v3M6 10v3");
export const StopIcon = icon("M4.5 4.5h7v7h-7z");
export const RestartIcon = icon("M13 8a5 5 0 1 1-1.5-3.6M13 2.5v2.5h-2.5");
export const FolderIcon = icon("M2.5 4.5h4l1.5 1.5h5.5v6.5h-11z");
export const ShieldIcon = icon("M8 2.5 3 4.5v3.5c0 3 2.2 4.8 5 5.5 2.8-.7 5-2.5 5-5.5V4.5z");
export const ModelIcon = icon("M8 2.5v2M8 11.5v2M2.5 8h2M11.5 8h2M5 5l6 6M11 5l-6 6");
export const EffortIcon = icon("M3 12.5a5.5 5.5 0 1 1 10 0M8 9.5l2.5-3");
export const ThemeIcon = icon("M8 2.5a5.5 5.5 0 1 0 0 11zM8 2.5a5.5 5.5 0 0 1 0 11");
export const ZoomInIcon = icon("M7 11.5a4.5 4.5 0 1 0 0-9 4.5 4.5 0 0 0 0 9zM10.5 10.5 13.5 13.5M5 7h4M7 5v4");
export const ZoomOutIcon = icon("M7 11.5a4.5 4.5 0 1 0 0-9 4.5 4.5 0 0 0 0 9zM10.5 10.5 13.5 13.5M5 7h4");
export const ResetIcon = icon("M3 8a5 5 0 1 0 1.5-3.6M3 2.5v2.5h2.5");
export const ProjectIcon = icon("M2.5 3.5h4.5v4.5H2.5zM9 3.5h4.5v4.5H9zM2.5 10h4.5v2.5H2.5zM9 10h4.5v2.5H9z");
export const SwitchIcon = icon("M3 5.5h9.5L10 3M13 10.5H3.5L6 13");
export const WindowIcon = icon("M6.5 4H3v9h9V9.5M8.5 3H13v4.5M13 3 7.5 8.5");
export const SplitIcon = icon("M2.5 3.5h11v9h-11zM8 3.5v9");
export const AllowIcon = icon("M3.5 8.5l3 3 6-7");
export const DenyIcon = icon("M4.5 4.5l7 7M11.5 4.5l-7 7");
export const FileIcon = icon("M4 2.5h5l3 3v8H4zM9 2.5v3h3");
export const SlashIcon = icon("M10 3 6 13");
export const AtIcon = icon(
  "M10.5 8a2.5 2.5 0 1 1-5 0 2.5 2.5 0 0 1 5 0zm0-2.5V9a1.5 1.5 0 0 0 3 0V8A5.5 5.5 0 1 0 11 12.6",
);
export const BackIcon = icon("M10 3.5 5.5 8l4.5 4.5");
export const SearchIcon = icon("M7 11.5a4.5 4.5 0 1 0 0-9 4.5 4.5 0 0 0 0 9zM10.3 10.3l3.2 3.2");
