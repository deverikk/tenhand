const MOST = 10_000;

/** Where a text says something, whatever its case. */
export function findMatches(text: string, query: string): number[] {
  if (!query) return [];
  const starts: number[] = [];
  for (const match of text.matchAll(new RegExp(query.replace(/[\\^$.*+?()[\]{}|]/g, "\\$&"), "gi"))) {
    starts.push(match.index);
    if (starts.length === MOST) break;
  }
  return starts;
}
