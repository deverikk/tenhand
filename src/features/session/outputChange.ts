const HEAD = 200;

const breaks = (text: string) => text.split("\n").length - 1;

/** Turns the output shown into the output now, touching only what differs, so the lines being read stay in place. */
export function outputChange(before: string, next: string) {
  const found = before.indexOf(next.slice(0, HEAD));
  const dropped = found < 0 || !next ? 0 : found;
  let same = 0;
  while (dropped + same < before.length && same < next.length && before[dropped + same] === next[same]) same++;
  const kept = dropped + same;
  const insert = next.slice(same);
  return { dropped, kept, insert, added: Math.max(0, breaks(insert) - breaks(before.slice(kept))) };
}
