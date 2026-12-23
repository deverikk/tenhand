const icon = (d: string) => () => (
  <svg viewBox="0 0 16 16" aria-hidden="true">
    <path d={d} />
  </svg>
);

export const PlayIcon = icon("M5 3.5v9l7-4.5z");
export const StopIcon = icon("M5 5h6v6H5z");
export const CheckIcon = icon("M3.5 8.5l3 3 6-7");
export const IdleIcon = icon("M13 8A5 5 0 1 1 3 8a5 5 0 0 1 10 0");
export const ShieldIcon = icon("M8 2l5 2v4c0 3-2.2 5-5 6-2.8-1-5-3-5-6V4z");
export const MoveIcon = icon("M6 4h.01M10 4h.01M6 8h.01M10 8h.01M6 12h.01M10 12h.01");
