export type Colours = "windows" | "light" | "dark";
export type Speed = "full" | "slow" | "verySlow" | "offline";

/** How a preview shows its page, apart from its size. */
export interface Look {
  colours: Colours;
  speed: Speed;
  lessMotion: boolean;
}

export const USUAL: Look = { colours: "windows", speed: "full", lessMotion: false };

export const COLOURS: { value: Colours; label: string }[] = [
  { value: "windows", label: "As Windows" },
  { value: "light", label: "Light" },
  { value: "dark", label: "Dark" },
];

export const SPEEDS: { value: Speed; label: string }[] = [
  { value: "full", label: "Full speed" },
  { value: "slow", label: "Slow" },
  { value: "verySlow", label: "Very slow" },
  { value: "offline", label: "Offline" },
];

/** What isn't as usual, such as "Dark · Slow", or null. */
export function unusual({ colours, speed, lessMotion }: Look): string | null {
  const parts = [
    colours !== USUAL.colours && COLOURS.find(({ value }) => value === colours)?.label,
    speed !== USUAL.speed && SPEEDS.find(({ value }) => value === speed)?.label,
    lessMotion && "Less motion",
  ].filter(Boolean);
  return parts.length ? parts.join(" · ") : null;
}
