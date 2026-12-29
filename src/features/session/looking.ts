import type { TurnItem } from "./messages";
import { kindOf } from "./toolFacts";

const times = (count: number) => (count === 1 ? "once" : count === 2 ? "twice" : `${count} times`);
const several = (count: number, one: string) => `${count} ${one}${count === 1 ? "" : "s"}`;

/** "Read 12 files, searched twice, ran 3 commands" */
export function lookingLabel(items: readonly TurnItem[]): string {
  const files = new Set<string>();
  const counts = { search: 0, web: 0, page: 0, command: 0 };
  for (const item of items) {
    if (item.kind !== "tool") continue;
    const kind = kindOf(item.name);
    if (kind === "read") files.add(String(item.input?.file_path ?? item.id));
    else if (kind in counts) counts[kind as keyof typeof counts]++;
  }
  const label = [
    files.size && `read ${several(files.size, "file")}`,
    counts.search && `searched ${times(counts.search)}`,
    counts.web && `searched the web ${times(counts.web)}`,
    counts.page && `read ${several(counts.page, "web page")}`,
    counts.command && `ran ${several(counts.command, "command")}`,
  ]
    .filter(Boolean)
    .join(", ");
  return label.charAt(0).toUpperCase() + label.slice(1);
}
